"""
Tests for TranscriptionService — per-utterance orchestration.

The pool and WebSocket are mocked. The default EnergyVad is used so "speech"
is simply loud PCM and "silence" is zeros. Audio is fed in 256 ms chunks
(8 VAD frames) so clip-level times are exact multiples of 32 ms.
"""

import asyncio
import base64
import json
import os
import struct
import sys
from unittest.mock import AsyncMock, MagicMock

import pytest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "../src"))

from interfaces import TranscriptSegment, WordTiming
from segmenter import SegmenterParams
from session_store import SessionStore
from streaming_vad import FRAME_SECONDS, FRAME_SAMPLES
from transcription_service import TranscriptionService

CHUNK_FRAMES  = 8
CHUNK_SAMPLES = FRAME_SAMPLES * CHUNK_FRAMES        # 256 ms
CHUNK_SECONDS = CHUNK_FRAMES * FRAME_SECONDS
PAD_FRAMES    = round(0.3 / FRAME_SECONDS)


# ─── Helpers ──────────────────────────────────────────────────────────────────

def make_pool(text: str = "hallo wereld", words=None, confidence: float = 0.9) -> MagicMock:
    pool = MagicMock()
    pool.available_workers = 1
    pool.transcribe = AsyncMock(return_value=TranscriptSegment(
        text=text, confidence=confidence, words=words or [],
    ))
    return pool


def make_ws() -> MagicMock:
    ws = MagicMock()
    ws.send_text = AsyncMock()
    return ws


def make_service(pool=None, partial_interval_ms: int = 0, **params):
    pool  = pool or make_pool()
    store = SessionStore()
    svc   = TranscriptionService(
        pool, store,
        segmenter_params    = SegmenterParams(**params),
        partial_interval_ms = partial_interval_ms,
    )
    ws = make_ws()
    svc.open_session("s1", ws, "nl")
    return svc, store, pool, ws


def audio_msg(pcm: bytes) -> dict:
    return {"type": "audio_chunk", "pcm": base64.b64encode(pcm).decode()}


def speech_chunk() -> bytes:
    return struct.pack(f"<{CHUNK_SAMPLES}h", *([8000, -8000] * (CHUNK_SAMPLES // 2)))


def silence_chunk() -> bytes:
    return b"\x00" * (CHUNK_SAMPLES * 2)


async def feed(svc, seconds: float, speech: bool, sid: str = "s1") -> None:
    chunk = speech_chunk() if speech else silence_chunk()
    for _ in range(round(seconds / CHUNK_SECONDS)):
        await svc.on_audio_chunk(sid, audio_msg(chunk))


async def settle(store: SessionStore, sid: str = "s1") -> None:
    """Wait until the job chain and any partial have finished."""
    for _ in range(50):
        entry = store.get(sid)
        if entry is None:
            return
        pending = [t for t in (entry.final_chain, entry.partial_task) if t is not None and not t.done()]
        if not pending:
            await asyncio.sleep(0)
            return
        await asyncio.gather(*pending, return_exceptions=True)


def sent(ws: MagicMock) -> list[dict]:
    return [json.loads(c.args[0]) for c in ws.send_text.call_args_list]


def transcripts(ws, **match) -> list[dict]:
    return [m for m in sent(ws) if m["type"] == "transcript"
            and all(m.get(k) == v for k, v in match.items())]


def events(ws) -> list[str]:
    return [m["event"] for m in sent(ws) if m["type"] == "speech_event"]


# ─── Lifecycle ────────────────────────────────────────────────────────────────

class TestSessionLifecycle:
    def test_open_registers_session(self):
        _, store, _, _ = make_service()
        assert "s1" in store

    def test_close_removes_session(self):
        svc, store, _, _ = make_service()
        svc.close_session("s1")
        assert "s1" not in store

    def test_close_for_superseded_connection_is_ignored(self):
        svc, store, _, old_ws = make_service()
        new_ws = make_ws()
        svc.open_session("s1", new_ws, "nl")
        svc.close_session("s1", old_ws)
        assert store.get("s1").websocket is new_ws

    def test_close_for_own_connection_removes(self):
        svc, store, _, ws = make_service()
        svc.close_session("s1", ws)
        assert "s1" not in store

    def test_close_unknown_session_does_not_raise(self):
        svc, _, _, _ = make_service()
        svc.close_session("nope")

    async def test_reset_restarts_clock(self):
        svc, store, _, _ = make_service()
        await feed(svc, 1.024, speech=False)
        svc.reset_session("s1")
        assert store.get("s1").segmenter.now == 0.0


# ─── Audio ingestion ──────────────────────────────────────────────────────────

class TestOnAudioChunk:
    async def test_missing_pcm_does_not_raise(self):
        svc, _, _, _ = make_service()
        await svc.on_audio_chunk("s1", {"type": "audio_chunk"})

    async def test_invalid_base64_does_not_raise(self):
        svc, _, _, _ = make_service()
        await svc.on_audio_chunk("s1", {"type": "audio_chunk", "pcm": "!!!"})

    async def test_unknown_session_is_ignored(self):
        svc, _, pool, _ = make_service()
        await svc.on_audio_chunk("other", audio_msg(speech_chunk()))
        pool.transcribe.assert_not_called()

    async def test_silence_never_calls_pool_or_sends(self):
        svc, store, pool, ws = make_service()
        await feed(svc, 5.12, speech=False)
        await settle(store)
        pool.transcribe.assert_not_called()
        ws.send_text.assert_not_called()

    async def test_speech_start_sent_immediately(self):
        svc, _, pool, ws = make_service()
        await feed(svc, 0.512, speech=True)
        assert events(ws) == ["speech_start"]
        pool.transcribe.assert_not_called()

    async def test_short_burst_is_ignored(self):
        svc, store, pool, ws = make_service(min_speech_ms=500)
        await feed(svc, 0.256, speech=True)
        await feed(svc, 1.024, speech=False)
        await settle(store)
        pool.transcribe.assert_not_called()
        assert events(ws) == []


# ─── Committed utterances ─────────────────────────────────────────────────────

class TestUtterance:
    async def test_utterance_committed_after_pause(self):
        svc, store, pool, ws = make_service()
        await feed(svc, 1.024, speech=True)
        await feed(svc, 0.768, speech=False)
        await settle(store)

        pool.transcribe.assert_awaited_once()
        committed = transcripts(ws, is_partial=False)
        assert len(committed) == 1
        assert committed[0]["text"] == "hallo wereld"
        assert committed[0]["is_final"] is False
        assert committed[0]["utterance_id"] == 1

    async def test_final_call_is_not_partial(self):
        svc, store, pool, _ = make_service()
        await feed(svc, 1.024, speech=True)
        await feed(svc, 0.768, speech=False)
        await settle(store)
        kwargs = pool.transcribe.call_args.kwargs
        assert kwargs.get("partial", False) is False
        assert kwargs["language"] == "nl"

    async def test_event_order(self):
        svc, store, _, ws = make_service()
        await feed(svc, 1.024, speech=True)
        await feed(svc, 0.768, speech=False)
        await settle(store)
        kinds = [m["type"] if m["type"] == "transcript" else m["event"] for m in sent(ws)]
        assert kinds == ["speech_start", "transcript", "utterance_end"]

    async def test_word_times_are_clip_level(self):
        pool = make_pool(words=[WordTiming("hallo", 0.1, 0.4)])
        svc, store, _, ws = make_service(pool)
        await feed(svc, 1.024, speech=False)          # 32 frames of silence
        await feed(svc, 1.024, speech=True)
        await feed(svc, 0.768, speech=False)
        await settle(store)
        start = (32 - PAD_FRAMES) * FRAME_SECONDS
        w = transcripts(ws, is_partial=False)[0]["words"][0]
        assert w["start"] == pytest.approx(start + 0.1)
        assert w["end"]   == pytest.approx(start + 0.4)

    async def test_pool_receives_only_the_utterance(self):
        svc, store, pool, _ = make_service()
        await feed(svc, 2.048, speech=False)
        await feed(svc, 1.024, speech=True)
        await feed(svc, 0.768, speech=False)
        await settle(store)
        pcm = pool.transcribe.call_args.kwargs["pcm"]
        n_frames = len(pcm) // (FRAME_SAMPLES * 2)
        assert n_frames == PAD_FRAMES + 32 + PAD_FRAMES

    async def test_two_utterances_two_commits(self):
        svc, store, pool, ws = make_service()
        for _ in range(2):
            await feed(svc, 1.024, speech=True)
            await feed(svc, 0.768, speech=False)
        await settle(store)
        assert [m["utterance_id"] for m in transcripts(ws, is_partial=False)] == [1, 2]

    async def test_empty_whisper_result_sends_no_transcript_but_utterance_end(self):
        svc, store, _, ws = make_service(make_pool(text=""))
        await feed(svc, 1.024, speech=True)
        await feed(svc, 0.768, speech=False)
        await settle(store)
        assert transcripts(ws) == []
        assert events(ws) == ["speech_start", "utterance_end"]

    async def test_whisper_error_does_not_propagate(self):
        pool = make_pool()
        pool.transcribe.side_effect = RuntimeError("boom")
        svc, store, _, ws = make_service(pool)
        await feed(svc, 1.024, speech=True)
        await feed(svc, 0.768, speech=False)
        await settle(store)
        assert transcripts(ws) == []
        assert "utterance_end" in events(ws)

    async def test_forced_cut_commits_without_utterance_end(self):
        svc, store, pool, ws = make_service(max_utterance_s=3.0)
        await feed(svc, 3.328, speech=True)
        await settle(store)
        assert len(transcripts(ws, is_partial=False)) == 1
        assert "utterance_end" not in events(ws)

    async def test_commit_after_reset_is_dropped(self):
        gate = asyncio.Event()
        pool = make_pool()

        async def slow(**_):
            await gate.wait()
            return TranscriptSegment(text="oud", confidence=1.0)
        pool.transcribe.side_effect = slow

        svc, store, _, ws = make_service(pool)
        await feed(svc, 1.024, speech=True)
        await feed(svc, 0.768, speech=False)
        svc.reset_session("s1")
        gate.set()
        await settle(store)
        assert transcripts(ws) == []


# ─── End of turn ──────────────────────────────────────────────────────────────

class TestEndOfTurn:
    async def test_end_of_turn_after_three_seconds(self):
        svc, store, _, ws = make_service()
        await feed(svc, 1.024, speech=True)
        await feed(svc, 3.328, speech=False)
        await settle(store)
        assert events(ws) == ["speech_start", "utterance_end", "end_of_turn"]
        eot = [m for m in sent(ws) if m.get("event") == "end_of_turn"][0]
        assert eot["t"] >= 1.024 + 3.0 - 1e-6

    async def test_no_end_of_turn_on_shorter_pause(self):
        svc, store, _, ws = make_service()
        await feed(svc, 1.024, speech=True)
        await feed(svc, 2.816, speech=False)
        await settle(store)
        assert "end_of_turn" not in events(ws)

    async def test_end_of_turn_after_pending_commit(self):
        gate = asyncio.Event()
        pool = make_pool()

        async def slow(**_):
            await gate.wait()
            return TranscriptSegment(text="klaar", confidence=1.0)
        pool.transcribe.side_effect = slow

        svc, store, _, ws = make_service(pool)
        await feed(svc, 1.024, speech=True)
        await feed(svc, 3.328, speech=False)
        await asyncio.sleep(0)
        assert "end_of_turn" not in events(ws)       # waits for the commit
        gate.set()
        await settle(store)
        kinds = [m["type"] if m["type"] == "transcript" else m["event"] for m in sent(ws)]
        assert kinds == ["speech_start", "transcript", "utterance_end", "end_of_turn"]

    async def test_configurable_turn_silence(self):
        svc, store, _, ws = make_service(turn_silence_ms=1500)
        await feed(svc, 1.024, speech=True)
        await feed(svc, 1.792, speech=False)
        await settle(store)
        assert "end_of_turn" in events(ws)


# ─── Partials ─────────────────────────────────────────────────────────────────

class TestPartials:
    async def test_partial_sent_while_speaking(self):
        svc, store, pool, ws = make_service(partial_interval_ms=1000)
        await feed(svc, 1.28, speech=True)
        await settle(store)
        partials = transcripts(ws, is_partial=True)
        assert len(partials) == 1
        assert partials[0]["utterance_id"] == 1
        assert partials[0]["words"] == []
        assert pool.transcribe.call_args.kwargs["partial"] is True

    async def test_partials_paced_on_audio_time(self):
        svc, store, pool, ws = make_service(partial_interval_ms=1000)
        for _ in range(12):                      # ~3 s of speech
            await feed(svc, 0.256, speech=True)
            await settle(store)
        assert len(transcripts(ws, is_partial=True)) == 3

    async def test_no_partials_when_disabled(self):
        svc, store, _, ws = make_service(partial_interval_ms=0)
        await feed(svc, 3.072, speech=True)
        await settle(store)
        assert transcripts(ws, is_partial=True) == []

    async def test_no_partial_without_free_worker(self):
        pool = make_pool()
        pool.available_workers = 0
        svc, store, _, ws = make_service(pool, partial_interval_ms=1000)
        await feed(svc, 2.048, speech=True)
        await settle(store)
        assert transcripts(ws, is_partial=True) == []

    async def test_stale_partial_is_dropped(self):
        gate = asyncio.Event()
        pool = make_pool()

        async def transcribe(**kwargs):
            if kwargs.get("partial"):
                await gate.wait()
                return TranscriptSegment(text="voorlopig", confidence=0.5)
            return TranscriptSegment(text="definitief", confidence=0.9)
        pool.transcribe.side_effect = transcribe

        svc, store, _, ws = make_service(pool, partial_interval_ms=1000)
        await feed(svc, 1.28, speech=True)       # partial in flight
        await feed(svc, 0.768, speech=False)     # utterance committed
        entry = store.get("s1")
        await entry.final_chain
        gate.set()
        await settle(store)
        assert [m["text"] for m in transcripts(ws)] == ["definitief"]


# ─── Finalise ─────────────────────────────────────────────────────────────────

class TestFinalise:
    async def test_unknown_session_returns_false(self):
        svc, _, _, _ = make_service()
        assert await svc.finalise("nope") is False

    async def test_empty_final_without_speech(self):
        svc, _, pool, ws = make_service()
        await feed(svc, 1.024, speech=False)
        assert await svc.finalise("s1") is True
        pool.transcribe.assert_not_called()
        final = transcripts(ws, is_final=True)
        assert len(final) == 1
        assert final[0]["text"] == ""
        assert final[0]["utterance_id"] == 0

    async def test_commits_utterance_in_progress(self):
        pool = make_pool(words=[WordTiming("ja", 0.0, 0.2)])
        svc, _, _, ws = make_service(pool)
        await feed(svc, 1.024, speech=True)
        await svc.finalise("s1")
        final = transcripts(ws, is_final=True)
        assert final[0]["text"] == "ja"          # text is rebuilt from the words
        assert final[0]["utterance_id"] == 1
        assert final[0]["words"][0]["word"] == "ja"

    async def test_waits_for_pending_commits(self):
        gate = asyncio.Event()
        pool = make_pool()

        async def slow(**_):
            await gate.wait()
            return TranscriptSegment(text="eerste", confidence=1.0)
        pool.transcribe.side_effect = slow

        svc, _, _, ws = make_service(pool)
        await feed(svc, 1.024, speech=True)
        await feed(svc, 0.768, speech=False)
        task = asyncio.ensure_future(svc.finalise("s1"))
        await asyncio.sleep(0)
        assert not task.done()
        gate.set()
        await task
        types = [(m["type"], m.get("is_final")) for m in sent(ws) if m["type"] == "transcript"]
        assert types == [("transcript", False), ("transcript", True)]

    async def test_window_seq_increments(self):
        svc, store, _, ws = make_service()
        await feed(svc, 1.024, speech=True)
        await feed(svc, 0.768, speech=False)
        await settle(store)
        await svc.finalise("s1")
        assert [m["window_seq"] for m in transcripts(ws)] == [1, 2]

    async def test_whisper_error_gives_empty_final(self):
        pool = make_pool()
        pool.transcribe.side_effect = RuntimeError("boom")
        svc, _, _, ws = make_service(pool)
        await feed(svc, 1.024, speech=True)
        assert await svc.finalise("s1") is True
        assert transcripts(ws, is_final=True)[0]["text"] == ""

    async def test_send_failure_does_not_propagate(self):
        svc, _, _, ws = make_service()
        ws.send_text.side_effect = RuntimeError("closed")
        await feed(svc, 1.024, speech=True)
        assert await svc.finalise("s1") is True

    async def test_second_finalise_does_not_call_pool_again(self):
        svc, _, pool, _ = make_service()
        await feed(svc, 1.024, speech=True)
        await svc.finalise("s1")
        await svc.finalise("s1")
        assert pool.transcribe.await_count == 1
