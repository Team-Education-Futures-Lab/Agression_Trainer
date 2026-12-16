"""
Tests for UtteranceSegmenter — frame-level state machine, no I/O.

Frames are 32 ms. Helpers push N frames with a fixed speech probability and
collect the emitted events.
"""

import os
import sys

import pytest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "../src"))

from segmenter import (
    EndOfTurn, SegmenterParams, SpeechStart, UtteranceReady, UtteranceSegmenter,
)
from streaming_vad import FRAME_BYTES, FRAME_SECONDS

SPEECH  = 0.9
SILENCE = 0.05


def frame(tag: int = 0) -> bytes:
    return bytes([tag % 256]) * FRAME_BYTES


def push(seg: UtteranceSegmenter, n: int, prob: float) -> list:
    events = []
    for _ in range(n):
        events += seg.push(frame(), prob)
    return events


def frames_for(seconds: float) -> int:
    return round(seconds / FRAME_SECONDS)


def of_type(events, cls):
    return [e for e in events if isinstance(e, cls)]


PAD_FRAMES = round(0.3 / FRAME_SECONDS)   # default pad_ms = 300


class TestSpeechStart:
    def test_silence_emits_nothing(self):
        seg = UtteranceSegmenter()
        assert push(seg, 100, SILENCE) == []

    def test_short_burst_is_ignored(self):
        seg = UtteranceSegmenter()
        events = push(seg, 3, SPEECH) + push(seg, 40, SILENCE)
        assert events == []

    def test_speech_start_after_min_speech(self):
        seg = UtteranceSegmenter()
        push(seg, 10, SILENCE)
        events = push(seg, frames_for(0.25), SPEECH)
        starts = of_type(events, SpeechStart)
        assert len(starts) == 1
        assert starts[0].t == pytest.approx(10 * FRAME_SECONDS)

    def test_hysteresis_keeps_speech_between_thresholds(self):
        seg = UtteranceSegmenter()
        push(seg, 10, SPEECH)
        # 0.4 is below the 0.5 start threshold but above the 0.35 stop threshold.
        events = push(seg, 60, 0.4)
        assert of_type(events, UtteranceReady) == []
        assert seg.in_speech


class TestUtteranceEnd:
    def test_utterance_closed_after_silence(self):
        seg = UtteranceSegmenter()
        push(seg, 20, SILENCE)
        push(seg, 30, SPEECH)
        events = push(seg, frames_for(0.6), SILENCE)
        ready = of_type(events, UtteranceReady)
        assert len(ready) == 1
        assert ready[0].utterance_id == 1
        assert not ready[0].forced

    def test_not_closed_before_utterance_silence(self):
        seg = UtteranceSegmenter()
        push(seg, 30, SPEECH)
        events = push(seg, frames_for(0.6) - 2, SILENCE)
        assert of_type(events, UtteranceReady) == []

    def test_preroll_and_trailing_pad_included(self):
        seg = UtteranceSegmenter()
        push(seg, 20, SILENCE)
        push(seg, 30, SPEECH)
        events = push(seg, frames_for(0.6), SILENCE)
        utt = of_type(events, UtteranceReady)[0]
        assert utt.start == pytest.approx((20 - PAD_FRAMES) * FRAME_SECONDS)
        assert len(utt.pcm) == (PAD_FRAMES + 30 + PAD_FRAMES) * FRAME_BYTES

    def test_preroll_limited_by_clip_start(self):
        seg = UtteranceSegmenter()
        push(seg, 2, SILENCE)
        push(seg, 30, SPEECH)
        utt = of_type(push(seg, frames_for(0.6), SILENCE), UtteranceReady)[0]
        assert utt.start == 0.0

    def test_ids_increase(self):
        seg = UtteranceSegmenter()
        ids = []
        for _ in range(3):
            push(seg, 20, SPEECH)
            ids += [e.utterance_id for e in of_type(push(seg, 25, SILENCE), UtteranceReady)]
        assert ids == [1, 2, 3]

    def test_current_utterance_exposes_audio_so_far(self):
        seg = UtteranceSegmenter()
        assert seg.current_utterance() is None
        push(seg, 20, SPEECH)
        uid, pcm, start = seg.current_utterance()
        assert uid == 1
        assert len(pcm) == 20 * FRAME_BYTES
        assert start == 0.0


class TestForcedCut:
    def test_long_utterance_is_cut(self):
        seg = UtteranceSegmenter(SegmenterParams(max_utterance_s=3.0))
        events = push(seg, frames_for(3.0) + 5, SPEECH)
        ready = of_type(events, UtteranceReady)
        assert len(ready) == 1
        assert ready[0].forced
        assert seg.in_speech   # still speaking; a new utterance continues

    def test_cut_at_quietest_frame(self):
        seg = UtteranceSegmenter(SegmenterParams(max_utterance_s=3.0))
        push(seg, frames_for(2.0), SPEECH)
        push(seg, 1, 0.36)    # a dip that does not end the utterance
        events = push(seg, frames_for(1.5), SPEECH)
        utt = of_type(events, UtteranceReady)[0]
        assert len(utt.pcm) == (frames_for(2.0) + 1) * FRAME_BYTES
        nxt = seg.current_utterance()
        assert nxt[0] == utt.utterance_id + 1
        assert nxt[2] == pytest.approx(utt.start + (frames_for(2.0) + 1) * FRAME_SECONDS)


class TestEndOfTurn:
    def test_end_of_turn_after_turn_silence(self):
        seg = UtteranceSegmenter()
        push(seg, 30, SPEECH)
        events = push(seg, frames_for(3.0) + 1, SILENCE)
        eot = of_type(events, EndOfTurn)
        assert len(eot) == 1
        assert eot[0].t == pytest.approx(30 * FRAME_SECONDS + 3.0, abs=FRAME_SECONDS * 1.5)

    def test_never_before_turn_silence(self):
        seg = UtteranceSegmenter()
        push(seg, 30, SPEECH)
        events = push(seg, frames_for(2.9), SILENCE)
        assert of_type(events, EndOfTurn) == []

    def test_emitted_once_per_silence(self):
        seg = UtteranceSegmenter()
        push(seg, 30, SPEECH)
        events = push(seg, frames_for(10.0), SILENCE)
        assert len(of_type(events, EndOfTurn)) == 1

    def test_resumed_speech_cancels_turn_end(self):
        seg = UtteranceSegmenter()
        push(seg, 30, SPEECH)
        events  = push(seg, frames_for(2.0), SILENCE)
        events += push(seg, 30, SPEECH)
        events += push(seg, frames_for(2.0), SILENCE)
        assert of_type(events, EndOfTurn) == []
        events = push(seg, frames_for(1.2), SILENCE)
        assert len(of_type(events, EndOfTurn)) == 1

    def test_short_burst_does_not_cancel_turn_end(self):
        seg = UtteranceSegmenter()
        push(seg, 30, SPEECH)
        events  = push(seg, frames_for(1.5), SILENCE)
        events += push(seg, 2, SPEECH)          # click / cough
        events += push(seg, frames_for(1.6), SILENCE)
        assert len(of_type(events, EndOfTurn)) == 1

    def test_no_end_of_turn_without_speech(self):
        seg = UtteranceSegmenter()
        assert of_type(push(seg, frames_for(10.0), SILENCE), EndOfTurn) == []


class TestFlushAndReset:
    def test_flush_returns_utterance_in_progress(self):
        seg = UtteranceSegmenter()
        push(seg, 30, SPEECH)
        utt = seg.flush()
        assert isinstance(utt, UtteranceReady)
        assert len(utt.pcm) == 30 * FRAME_BYTES
        assert not seg.in_speech

    def test_flush_when_idle_returns_none(self):
        seg = UtteranceSegmenter()
        push(seg, 10, SILENCE)
        assert seg.flush() is None

    def test_flush_drops_candidate(self):
        seg = UtteranceSegmenter()
        push(seg, 3, SPEECH)
        assert seg.flush() is None

    def test_reset_restarts_clock_and_keeps_ids_increasing(self):
        seg = UtteranceSegmenter()
        push(seg, 30, SPEECH)
        first = seg.flush()
        seg.reset()
        assert seg.now == 0.0
        push(seg, 30, SPEECH)
        second = seg.flush()
        assert second.start == 0.0
        assert second.utterance_id > first.utterance_id

    def test_reset_cancels_pending_turn_end(self):
        seg = UtteranceSegmenter()
        push(seg, 30, SPEECH)
        push(seg, 25, SILENCE)
        seg.reset()
        assert of_type(push(seg, frames_for(5.0), SILENCE), EndOfTurn) == []
