# =============================================================================
# AR Training — Transcription Container Interfaces
# Abstract base classes and dataclasses for all Transcription DTOs.
#
# TypeScript equivalent: shared/types.ts (AudioChunk, Transcript fields)
# Wire format reference: docs/admin_and_tooling_api.md
# =============================================================================

from __future__ import annotations

from abc import ABC, abstractmethod
from dataclasses import dataclass, field


# ─── Dataclasses ──────────────────────────────────────────────────────────────

@dataclass
class AudioChunk:
    """
    One chunk of audio data received from the App container over WebSocket.
    Mirrors the TypeScript AudioChunk DTO in shared/types.ts.
    """
    session_id:  str
    chunk_id:    int
    timestamp:   float
    pcm:         bytes          # Raw s16le PCM, decoded from base64 before use
    sample_rate: int            # Always 16000 Hz
    mfccs:       list[list[float]] = field(default_factory=list)


@dataclass
class WordTiming:
    """
    A single recognised word with its start and end time.

    In TranscriptSegment (internal), times are relative to the start of the
    audio buffer passed to transcribe() — one utterance. The
    TranscriptionService converts these to session-level times (seconds from
    clip start) by adding the utterance's start time before emission.

    In TranscriptMessage (wire format), times are session-level (seconds from
    the start of the clip, i.e. from the last reset). These session-level
    times are forwarded by the App container in the AnalysisWindow sent to
    the Evaluation container, where they are used to compute silence_ratio
    and speech_pace accurately.
    """
    word:  str
    start: float    # seconds (context-dependent — see docstring above)
    end:   float    # seconds (context-dependent — see docstring above)


@dataclass
class TranscriptSegment:
    """
    The result of transcribing a single window of audio.
    Produced by TranscriptionPoolInterface.transcribe() and consumed by
    TranscriptionService before emission.

    `words` carries per-word timings relative to the start of the buffer
    passed to transcribe() (one utterance). The service layer converts them to
    session-level times by adding the utterance start time. Empty for
    partial hypotheses.

    `text` is the space-joined string of all returned words.
    """
    text:       str
    confidence: float               # 0.0–1.0; stub always returns 1.0
    words:      list[WordTiming] = field(default_factory=list)


@dataclass
class TranscriptMessage:
    """
    Wire format for Transcript messages sent back to the App container.
    Serialised to JSON and sent over the session WebSocket.

    Three kinds:
      - is_partial=True  — provisional hypothesis for the utterance still in
        progress (`text` is the whole utterance so far, replacing any earlier
        partial). For live UI feedback only; never committed.
      - is_partial=False, is_final=False — the definitive text of one finished
        utterance. Committed by the App container.
      - is_final=True — sent once after finalise; carries the last utterance
        (if any) and tells the App container the clip transcript is complete.

    `words` carries session-level word timings (seconds from clip start) on
    committed messages. The App container accumulates these and includes them
    in the AnalysisWindow dispatched to the Evaluation container.
    """
    session_id:   str
    text:         str
    window_seq:   int           # Monotonically increasing per session
    is_final:     bool
    confidence:   float
    words:        list[WordTiming] = field(default_factory=list)
    is_partial:   bool = False
    utterance_id: int  = 0      # 0 = no utterance (empty final)
    type:         str  = "transcript"


@dataclass
class SpeechEventMessage:
    """
    Voice-activity event sent to the App container.

      speech_start   — an utterance began
      utterance_end  — an utterance ended; its committed transcript was sent
                       just before this event
      end_of_turn    — TURN_SILENCE_MS of silence after speech (once per
                       silence). The client decides whether to act on it.

    `t` is the clip-level time in seconds.
    """
    session_id: str
    event:      str
    t:          float
    type:       str = "speech_event"


@dataclass
class HealthStatus:
    """
    Response body for GET /transcription/health.
    """
    status:          str        # "ok"
    whisper_workers: WorkerStatus = field(default_factory=lambda: WorkerStatus(0, 0))
    device:          str = "cpu"


@dataclass
class WorkerStatus:
    total:     int
    available: int


# ─── Interfaces ───────────────────────────────────────────────────────────────

class TranscriptionPoolInterface(ABC):
    """
    Abstracts the Whisper worker pool.

    The pool has a single responsibility: given one utterance of raw s16le PCM
    bytes, transcribe it and return the recognised words with their
    timestamps. Voice-activity detection and utterance segmentation are
    handled by the service layer.

    Implementations:
      - StubTranscriptionPool  (stubs/stub_transcription_pool.py)
      - WhisperPool            (whisper_pool.py)
    """

    @abstractmethod
    async def transcribe(
        self,
        pcm:             bytes,
        sample_rate:     int,
        session_id:      str,
        language:        str = "",
        *,
        partial:     bool = False,
    ) -> TranscriptSegment:
        """
        Transcribe one utterance of s16le PCM audio.

        Returns a TranscriptSegment with text and word timings relative to
        the start of the given PCM buffer (t=0).

        partial=True requests a fast provisional hypothesis of an utterance
        still in progress: latency matters more than accuracy, and no word
        timings are needed.
        """
        ...

    @property
    @abstractmethod
    def worker_count(self) -> int:
        """Total number of Whisper workers in the pool."""
        ...

    @property
    @abstractmethod
    def available_workers(self) -> int:
        """Number of workers not currently processing a request."""
        ...

    @property
    @abstractmethod
    def device(self) -> str:
        """Inference device: 'cpu' or 'cuda'."""
        ...