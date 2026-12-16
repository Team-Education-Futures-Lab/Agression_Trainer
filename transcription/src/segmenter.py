"""
UtteranceSegmenter — turns per-frame VAD probabilities into utterances.

Pure, synchronous and I/O-free so it can be unit-tested frame by frame. The
TranscriptionService feeds it (frame_pcm, probability) pairs from a
StreamingVad and acts on the events it returns.

States
──────
  IDLE      no speech. The last `pad_ms` of audio is kept as pre-roll so the
            first syllable of the next utterance is not lost.
  CANDIDATE speech-like frames seen, but fewer than `min_speech_ms` in a row
            (clicks, coughs). Falls back to IDLE when they stop.
  SPEECH    inside an utterance. Ends after `utterance_silence_ms` of
            non-speech, or is force-cut when longer than `max_utterance_s`.

Hysteresis: a frame counts as speech when p >= threshold, and as silence when
p < threshold - 0.15. In between, the current state is kept.

Events
──────
  SpeechStart(t)                      an utterance began (t = first speech frame)
  UtteranceReady(id, pcm, start, forced)
                                      a complete utterance to transcribe; `start`
                                      is the clip-level time of pcm[0]
  EndOfTurn(t)                        `turn_silence_ms` of silence after speech;
                                      emitted once per silence

All times are seconds since the last reset (clip start), derived from the
number of samples processed — never from the wall clock.
"""

from __future__ import annotations

from collections import deque
from dataclasses import dataclass
from enum import Enum

from streaming_vad import FRAME_SECONDS, FRAME_BYTES

_HYSTERESIS = 0.15
# A forced cut looks for the quietest frame within this many seconds before
# the max-length limit.
_FORCED_CUT_SEARCH_S = 2.0


@dataclass(frozen=True)
class SegmenterParams:
    threshold:            float = 0.5
    min_speech_ms:        int   = 250
    utterance_silence_ms: int   = 600
    turn_silence_ms:      int   = 3000
    pad_ms:               int   = 300
    max_utterance_s:      float = 15.0


@dataclass
class SpeechStart:
    t: float


@dataclass
class UtteranceReady:
    utterance_id: int
    pcm:          bytes
    start:        float
    forced:       bool = False


@dataclass
class EndOfTurn:
    t: float


Event = SpeechStart | UtteranceReady | EndOfTurn


class _State(Enum):
    IDLE      = "idle"
    CANDIDATE = "candidate"
    SPEECH    = "speech"


def _frames_for_ms(ms: float) -> int:
    return max(1, round(ms / 1000 / FRAME_SECONDS))


class UtteranceSegmenter:

    def __init__(self, params: SegmenterParams = SegmenterParams()) -> None:
        self._p = params
        self._neg_threshold      = max(0.0, params.threshold - _HYSTERESIS)
        self._min_speech_frames  = _frames_for_ms(params.min_speech_ms)
        self._end_silence_frames = _frames_for_ms(params.utterance_silence_ms)
        self._turn_silence_s     = params.turn_silence_ms / 1000
        self._pad_frames         = _frames_for_ms(params.pad_ms)
        self._max_frames         = max(1, round(params.max_utterance_s / FRAME_SECONDS))
        self._search_frames      = _frames_for_ms(_FORCED_CUT_SEARCH_S * 1000)
        self._next_id            = 1
        self.reset()

    # ── Public API ────────────────────────────────────────────────────────────

    def reset(self) -> None:
        """Start a new clip: clock back to 0, drop all audio."""
        self._frame_index = 0
        self._state       = _State.IDLE
        self._preroll: deque[bytes] = deque(maxlen=self._pad_frames)
        self._candidate:  list[tuple[bytes, float]] = []
        self._utt_frames: list[bytes] = []
        self._utt_probs:  list[float] = []
        self._utt_start_frame  = 0
        self._silence_frames   = 0
        self._last_speech_end: float | None = None   # clip time; None = no pending turn
        self._utterance_id     = 0

    @property
    def now(self) -> float:
        """Clip-level time of the end of the audio processed so far."""
        return self._frame_index * FRAME_SECONDS

    @property
    def in_speech(self) -> bool:
        return self._state == _State.SPEECH

    def current_utterance(self) -> tuple[int, bytes, float] | None:
        """(utterance_id, pcm so far, start) of the utterance in progress, if any."""
        if self._state != _State.SPEECH:
            return None
        return (
            self._utterance_id,
            b"".join(self._utt_frames),
            self._utt_start_frame * FRAME_SECONDS,
        )

    def current_utterance_seconds(self) -> float:
        return len(self._utt_frames) * FRAME_SECONDS if self._state == _State.SPEECH else 0.0

    def push(self, frame: bytes, prob: float) -> list[Event]:
        """Process one VAD frame and return the resulting events."""
        assert len(frame) == FRAME_BYTES, "frames must be exactly 512 samples"
        events: list[Event] = []
        idx = self._frame_index
        self._frame_index += 1

        is_speech  = prob >= self._p.threshold
        is_silence = prob < self._neg_threshold

        if self._state == _State.IDLE:
            if is_speech:
                self._state = _State.CANDIDATE
                self._candidate = [(frame, prob)]
                self._maybe_promote(idx, events)
            else:
                self._preroll.append(frame)

        elif self._state == _State.CANDIDATE:
            if is_silence:
                # Too short to be speech — demote to pre-roll.
                for f, _ in self._candidate:
                    self._preroll.append(f)
                self._preroll.append(frame)
                self._candidate = []
                self._state = _State.IDLE
            else:
                self._candidate.append((frame, prob))
                self._maybe_promote(idx, events)

        else:  # SPEECH
            self._utt_frames.append(frame)
            self._utt_probs.append(prob)
            self._silence_frames = self._silence_frames + 1 if is_silence else 0

            if self._silence_frames >= self._end_silence_frames:
                events.append(self._close_utterance(trailing_silence=self._silence_frames))
            elif len(self._utt_frames) >= self._max_frames:
                events.append(self._force_cut())

        # Turn end: measured from the end of the last speech, in clip time.
        if (
            self._state != _State.SPEECH
            and self._last_speech_end is not None
            and self.now - self._last_speech_end >= self._turn_silence_s
        ):
            events.append(EndOfTurn(t=self.now))
            self._last_speech_end = None

        return events

    def flush(self) -> UtteranceReady | None:
        """Close the utterance in progress (clip ended). Candidates are dropped."""
        self._candidate = []
        if self._state != _State.SPEECH:
            self._state = _State.IDLE
            return None
        return self._close_utterance(trailing_silence=self._silence_frames)

    # ── Internal ──────────────────────────────────────────────────────────────

    def _maybe_promote(self, idx: int, events: list[Event]) -> None:
        if len(self._candidate) < self._min_speech_frames:
            return
        first_speech_frame = idx - len(self._candidate) + 1
        pre = list(self._preroll)
        self._preroll.clear()

        self._utterance_id     = self._next_id
        self._next_id         += 1
        self._utt_frames       = pre + [f for f, _ in self._candidate]
        self._utt_probs        = [0.0] * len(pre) + [p for _, p in self._candidate]
        self._utt_start_frame  = first_speech_frame - len(pre)
        self._candidate        = []
        self._silence_frames   = 0
        self._state            = _State.SPEECH
        self._last_speech_end  = None   # speech resumed: cancel pending turn end
        events.append(SpeechStart(t=first_speech_frame * FRAME_SECONDS))

    def _close_utterance(self, trailing_silence: int) -> UtteranceReady:
        # Keep at most pad_frames of the trailing silence; the rest goes to pre-roll.
        drop = max(0, trailing_silence - self._pad_frames)
        keep = len(self._utt_frames) - drop
        tail = self._utt_frames[keep:]

        ready = UtteranceReady(
            utterance_id = self._utterance_id,
            pcm          = b"".join(self._utt_frames[:keep]),
            start        = self._utt_start_frame * FRAME_SECONDS,
        )
        speech_end_frame = self._utt_start_frame + len(self._utt_frames) - trailing_silence
        self._last_speech_end = speech_end_frame * FRAME_SECONDS

        self._preroll.clear()
        for f in tail:
            self._preroll.append(f)
        self._utt_frames, self._utt_probs = [], []
        self._silence_frames = 0
        self._state = _State.IDLE
        return ready

    def _force_cut(self) -> UtteranceReady:
        """Split an over-long utterance at its quietest recent frame; keep speaking."""
        n = len(self._utt_frames)
        lo = max(1, n - self._search_frames)
        window = self._utt_probs[lo:n]
        cut = lo + min(range(len(window)), key=window.__getitem__) + 1 if window else n

        ready = UtteranceReady(
            utterance_id = self._utterance_id,
            pcm          = b"".join(self._utt_frames[:cut]),
            start        = self._utt_start_frame * FRAME_SECONDS,
            forced       = True,
        )
        self._utterance_id     = self._next_id
        self._next_id         += 1
        self._utt_frames       = self._utt_frames[cut:]
        self._utt_probs        = self._utt_probs[cut:]
        self._utt_start_frame += cut
        return ready
