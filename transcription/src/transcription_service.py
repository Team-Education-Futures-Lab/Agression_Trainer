"""
TranscriptionService — per-utterance streaming transcription.

Sits between the WebSocket handlers and the TranscriptionPoolInterface and
owns, per session:

  audio chunk ─► StreamingVad (32 ms frames, speech probability)
              ─► UtteranceSegmenter (speech start / utterance / end of turn)
              ─► Whisper: provisional hypotheses while speaking,
                          a definitive transcript per finished utterance
              ─► Transcript and speech_event messages to the App container

Message flow for one utterance (see interfaces.TranscriptMessage):

  speech_event speech_start
  transcript   is_partial=true   (every PARTIAL_INTERVAL_MS of speech; optional)
  transcript   is_partial=false  (definitive text + clip-level word timings)
  speech_event utterance_end
  ...
  speech_event end_of_turn       (TURN_SILENCE_MS after the last speech)

and on POST /transcription/finalise a closing transcript with is_final=true.

Ordering guarantees
───────────────────
Definitive transcripts, utterance_end and end_of_turn go through one
per-session job chain, so they are sent in audio order even though Whisper
calls are asynchronous. finalise() waits for that chain before sending
is_final=true, so the App container has every committed utterance by then.

Partials run beside the chain (at most one per session) and are dropped when
their utterance has been committed in the meantime, when the clip was reset,
or when the connection was replaced. They are skipped altogether while a
definitive transcription is pending or no Whisper worker is free, so they
never delay committed text.

Word timings
────────────
The pool returns timings relative to the utterance buffer. The service adds
the utterance's clip-level start time (from the segmenter's sample clock), so
the App container receives clip-relative timings for silence_ratio and
speech_pace in the Evaluation container.
"""

from __future__ import annotations

import asyncio
import base64
import json
import logging
from typing import Awaitable, Callable

from fastapi import WebSocket

from interfaces import (
    SpeechEventMessage, TranscriptionPoolInterface, TranscriptMessage, WordTiming,
)
from segmenter import (
    EndOfTurn, SegmenterParams, SpeechStart, UtteranceReady, UtteranceSegmenter,
)
from session_store import BYTES_PER_SECOND, SessionEntry, SessionStore
from streaming_vad import EnergyVad, VadFactory

logger = logging.getLogger(__name__)

_SAMPLE_RATE = 16_000


class TranscriptionService:
    """
    Coordinates audio receipt → VAD → Whisper dispatch → message emission.
    One shared instance per container process.
    """

    def __init__(
        self,
        pool:                TranscriptionPoolInterface,
        store:               SessionStore,
        vad_factory:         VadFactory      = EnergyVad,
        segmenter_params:    SegmenterParams = SegmenterParams(),
        partial_interval_ms: int             = 1000,
    ) -> None:
        self._pool             = pool
        self._store            = store
        self._vad_factory      = vad_factory
        self._segmenter_params = segmenter_params
        self._partial_interval = partial_interval_ms / 1000

    # ── Session lifecycle ─────────────────────────────────────────────────────

    def open_session(self, session_id: str, websocket: WebSocket, language: str = "") -> None:
        """Register a new WebSocket connection for this session."""
        self._store.open(
            session_id, websocket, language,
            vad       = self._vad_factory(),
            segmenter = UtteranceSegmenter(self._segmenter_params),
        )
        logger.info("session opened: %s (language=%s)", session_id, language)

    def close_session(self, session_id: str, websocket: WebSocket | None = None) -> None:
        """
        Remove session state on WebSocket disconnect.

        When `websocket` is given, the entry is only removed if it still belongs
        to that connection: the App container opens a new connection per clip,
        and a late disconnect of the old one must not drop the new entry.
        """
        entry = self._store.get(session_id)
        if entry is None:
            return
        if websocket is not None and entry.websocket is not websocket:
            logger.debug("close for superseded connection of %s — ignored", session_id)
            return
        self._store.close(session_id)
        logger.info("session closed: %s", session_id)

    def reset_session(self, session_id: str) -> None:
        """Reset VAD, segmenter clock and counters between clips."""
        self._store.reset(session_id)
        logger.debug("session reset: %s", session_id)

    # ── Audio ingestion ───────────────────────────────────────────────────────

    async def on_audio_chunk(self, session_id: str, raw_msg: dict) -> None:
        """Run VAD + segmentation on a chunk and act on the resulting events."""
        pcm_b64 = raw_msg.get("pcm", "")
        if not pcm_b64:
            return

        try:
            pcm = base64.b64decode(pcm_b64)
        except Exception:
            logger.warning("invalid base64 PCM in session %s", session_id)
            return

        entry = self._store.get(session_id)
        if entry is None:
            return

        for frame, prob in entry.vad.process(pcm):
            for event in entry.segmenter.push(frame, prob):
                await self._handle_event(session_id, entry, event)

        self._maybe_start_partial(session_id, entry)

    # ── Finalise ──────────────────────────────────────────────────────────────

    async def finalise(self, session_id: str) -> bool:
        """
        Commit the utterance in progress (if any), wait for all pending
        definitive transcripts, then emit is_final=True.
        Returns True if the session was known, False otherwise.
        """
        entry = self._store.get(session_id)
        if entry is None:
            logger.warning("finalise called for unknown session: %s", session_id)
            return False

        if entry.partial_task is not None and not entry.partial_task.done():
            entry.partial_task.cancel()

        last = entry.segmenter.flush()
        if last is not None:
            entry.last_committed_id = last.utterance_id

        # Wait for every queued commit (they send their own messages).
        while entry.final_chain is not None and not entry.final_chain.done():
            await asyncio.shield(entry.final_chain)

        text, confidence, words, utterance_id = "", 1.0, [], 0
        if last is not None:
            text, confidence, words = await self._transcribe_utterance(session_id, entry, last)
            utterance_id = last.utterance_id

        if self._store.get(session_id) is not entry:
            logger.warning("session %s disappeared before final transcript could be sent", session_id)
            return False

        await self._send(entry.websocket, TranscriptMessage(
            session_id   = session_id,
            text         = text,
            window_seq   = self._store.next_seq(session_id),
            is_final     = True,
            confidence   = confidence,
            words        = words,
            utterance_id = utterance_id,
        ))
        logger.debug("finalised session %s (last utterance=%s)", session_id, utterance_id or "-")
        return True

    # ── Events ────────────────────────────────────────────────────────────────

    async def _handle_event(self, session_id: str, entry: SessionEntry, event: object) -> None:
        match event:
            case SpeechStart(t=t):
                await self._send_event(entry, session_id, "speech_start", t)

            case UtteranceReady() as utt:
                entry.last_committed_id = utt.utterance_id
                generation = entry.generation
                self._enqueue(entry, lambda: self._commit_utterance(
                    session_id, entry, utt, generation,
                ))

            case EndOfTurn(t=t):
                generation = entry.generation
                self._enqueue(entry, lambda: self._send_event_if_current(
                    entry, session_id, "end_of_turn", t, generation,
                ))

    def _enqueue(self, entry: SessionEntry, job: Callable[[], Awaitable[None]]) -> None:
        """Append a job to the session's ordered chain."""
        prev = entry.final_chain

        async def run() -> None:
            if prev is not None:
                try:
                    await prev
                except Exception:
                    pass   # previous job already logged its failure
            try:
                await job()
            except Exception as exc:
                logger.warning("transcription job failed: %s", exc)

        entry.final_chain = asyncio.ensure_future(run())

    async def _commit_utterance(
        self, session_id: str, entry: SessionEntry, utt: UtteranceReady, generation: int,
    ) -> None:
        text, confidence, words = await self._transcribe_utterance(session_id, entry, utt)
        if not self._is_current(session_id, entry, generation):
            return

        if text:
            await self._send(entry.websocket, TranscriptMessage(
                session_id   = session_id,
                text         = text,
                window_seq   = self._store.next_seq(session_id),
                is_final     = False,
                confidence   = confidence,
                words        = words,
                utterance_id = utt.utterance_id,
            ))
        if not utt.forced:
            end_t = utt.start + len(utt.pcm) / BYTES_PER_SECOND
            await self._send_event(entry, session_id, "utterance_end", end_t)

    async def _transcribe_utterance(
        self, session_id: str, entry: SessionEntry, utt: UtteranceReady,
    ) -> tuple[str, float, list[WordTiming]]:
        """Definitive transcription with clip-level word timings."""
        try:
            segment = await self._pool.transcribe(
                pcm         = utt.pcm,
                sample_rate = _SAMPLE_RATE,
                session_id  = session_id,
                language    = entry.language,
            )
        except Exception as exc:
            logger.warning("Whisper error for session %s — dropping utterance %d: %s",
                           session_id, utt.utterance_id, exc)
            return "", 0.0, []

        words = [
            WordTiming(word=w.word, start=utt.start + w.start, end=utt.start + w.end)
            for w in segment.words
        ]
        if words:
            text = " ".join(w.word.strip() for w in words if w.word.strip())
        else:
            text = segment.text.strip()
        return text, segment.confidence, words

    # ── Partials ──────────────────────────────────────────────────────────────

    def _maybe_start_partial(self, session_id: str, entry: SessionEntry) -> None:
        if self._partial_interval <= 0:
            return
        current = entry.segmenter.current_utterance()
        if current is None:
            return
        if entry.partial_task is not None and not entry.partial_task.done():
            return
        if entry.final_chain is not None and not entry.final_chain.done():
            return   # committed text has priority
        if self._pool.available_workers <= 0:
            return

        utterance_id, pcm, _start = current
        if utterance_id != entry.partial_utt_id:
            entry.partial_utt_id = utterance_id
            entry.partial_mark_s = 0.0
        seconds = len(pcm) / BYTES_PER_SECOND
        if seconds - entry.partial_mark_s < self._partial_interval:
            return

        entry.partial_mark_s = seconds
        entry.partial_task = asyncio.ensure_future(self._run_partial(
            session_id, entry, utterance_id, pcm, entry.generation,
        ))

    async def _run_partial(
        self, session_id: str, entry: SessionEntry, utterance_id: int, pcm: bytes, generation: int,
    ) -> None:
        try:
            segment = await self._pool.transcribe(
                pcm             = pcm,
                sample_rate     = _SAMPLE_RATE,
                session_id      = session_id,
                language        = entry.language,
                partial         = True,
            )
        except asyncio.CancelledError:
            raise
        except Exception as exc:
            logger.debug("partial transcription failed for %s: %s", session_id, exc)
            return

        text = segment.text.strip()
        if (
            not text
            or utterance_id <= entry.last_committed_id
            or not self._is_current(session_id, entry, generation)
        ):
            return

        await self._send(entry.websocket, TranscriptMessage(
            session_id   = session_id,
            text         = text,
            window_seq   = self._store.next_seq(session_id),
            is_final     = False,
            confidence   = segment.confidence,
            is_partial   = True,
            utterance_id = utterance_id,
        ))

    # ── Sending ───────────────────────────────────────────────────────────────

    def _is_current(self, session_id: str, entry: SessionEntry, generation: int) -> bool:
        return self._store.get(session_id) is entry and entry.generation == generation

    async def _send_event_if_current(
        self, entry: SessionEntry, session_id: str, event: str, t: float, generation: int,
    ) -> None:
        if self._is_current(session_id, entry, generation):
            await self._send_event(entry, session_id, event, t)

    async def _send_event(self, entry: SessionEntry, session_id: str, event: str, t: float) -> None:
        msg = SpeechEventMessage(session_id=session_id, event=event, t=round(t, 3))
        try:
            await entry.websocket.send_text(json.dumps({
                "type": msg.type, "session_id": msg.session_id, "event": msg.event, "t": msg.t,
            }))
        except Exception as exc:
            logger.warning("failed to send %s for %s: %s", event, session_id, exc)

    @staticmethod
    async def _send(websocket: WebSocket, msg: TranscriptMessage) -> None:
        """Serialise msg to JSON and send over the WebSocket. Non-fatal on error."""
        try:
            payload = {
                "type":         msg.type,
                "session_id":   msg.session_id,
                "text":         msg.text,
                "window_seq":   msg.window_seq,
                "is_final":     msg.is_final,
                "is_partial":   msg.is_partial,
                "utterance_id": msg.utterance_id,
                "confidence":   msg.confidence,
                "words":        [
                    {"word": w.word, "start": w.start, "end": w.end}
                    for w in msg.words
                ],
            }
            await websocket.send_text(json.dumps(payload))
        except Exception as exc:
            logger.warning("failed to send transcript for %s: %s", msg.session_id, exc)
