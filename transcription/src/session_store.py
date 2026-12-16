"""
In-memory store for per-session transcription state.

Each session entry holds:
  - The live WebSocket connection (so finalise can push a final Transcript)
  - The per-session language code (ISO 639-1) passed by the App container
    when the WebSocket is opened. Overrides the container-level
    WHISPER_LANGUAGE default.
  - A monotonically increasing window_seq counter for outgoing transcripts
  - The streaming VAD and UtteranceSegmenter (both stateful per stream)
  - Bookkeeping for the asynchronous Whisper work:
      final_chain       — the tail of the per-session chain of committed-
                          utterance jobs. Jobs run strictly in order so
                          transcripts and speech events reach the App
                          container in audio order.
      partial_task      — the provisional transcription in flight, if any
                          (at most one per session).
      last_committed_id — highest utterance_id handed to the final chain;
                          partial results for ids <= this are stale.
      partial_utt_id /
      partial_mark_s    — utterance (id, length in seconds) at the last
                          partial dispatch, used to pace partials on audio time.

No shared state between container instances — session pinning is handled by
the App container's ServiceRouter, so each instance only ever sees one
connection per session_id.
"""

from __future__ import annotations

import asyncio
import logging
from dataclasses import dataclass

from fastapi import WebSocket

from segmenter import UtteranceSegmenter
from streaming_vad import StreamingVad

logger = logging.getLogger(__name__)

# Bytes per second of s16le PCM at 16 kHz.
BYTES_PER_SECOND = 16_000 * 2


# ─── Per-session state ────────────────────────────────────────────────────────

@dataclass
class SessionEntry:
    websocket:         WebSocket
    language:          str                    # ISO 639-1, e.g. "nl".
    vad:               StreamingVad
    segmenter:         UtteranceSegmenter
    window_seq:        int = 0
    final_chain:       asyncio.Future | None = None
    partial_task:      asyncio.Task | None   = None
    last_committed_id: int   = 0
    partial_utt_id:    int   = 0
    partial_mark_s:    float = 0.0
    # Incremented on reset so in-flight jobs from a previous clip can tell
    # they are stale and must not send.
    generation:        int   = 0

    def clear_clip_state(self) -> None:
        self.vad.reset()
        self.segmenter.reset()
        self.window_seq     = 0
        self.partial_utt_id = 0
        self.partial_mark_s = 0.0
        self.generation    += 1
        if self.partial_task is not None and not self.partial_task.done():
            self.partial_task.cancel()
        self.partial_task = None
        # last_committed_id is NOT reset: utterance ids keep increasing within
        # a connection, so stale partials stay recognisable.


# ─── Store ────────────────────────────────────────────────────────────────────

class SessionStore:
    """
    In-memory registry of active transcription sessions.
    All access is from the asyncio event loop, so a plain dict is sufficient.
    """

    def __init__(self) -> None:
        self._sessions: dict[str, SessionEntry] = {}

    def open(
        self,
        session_id: str,
        websocket:  WebSocket,
        language:   str,
        vad:        StreamingVad,
        segmenter:  UtteranceSegmenter,
    ) -> SessionEntry:
        """Register a new WebSocket connection. A stale entry is replaced."""
        old = self._sessions.get(session_id)
        if old is not None and old.partial_task is not None:
            old.partial_task.cancel()
        entry = SessionEntry(
            websocket = websocket,
            language  = language,
            vad       = vad,
            segmenter = segmenter,
        )
        self._sessions[session_id] = entry
        return entry

    def get(self, session_id: str) -> SessionEntry | None:
        return self._sessions.get(session_id)

    def close(self, session_id: str) -> None:
        """Remove the session entry on WebSocket disconnect."""
        entry = self._sessions.pop(session_id, None)
        if entry is not None and entry.partial_task is not None:
            entry.partial_task.cancel()

    def reset(self, session_id: str) -> None:
        """
        Reset all per-clip state (VAD, segmenter clock, window_seq).
        Called by POST /transcription/reset/{session_id} between clips.
        The WebSocket connection and language are preserved.
        """
        entry = self._sessions.get(session_id)
        if entry is not None:
            entry.clear_clip_state()

    def next_seq(self, session_id: str) -> int:
        """Increment and return the next window_seq for this session."""
        entry = self._sessions.get(session_id)
        if entry is None:
            return 0
        entry.window_seq += 1
        return entry.window_seq

    def __contains__(self, session_id: str) -> bool:
        return session_id in self._sessions
