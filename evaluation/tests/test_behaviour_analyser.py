"""
Tests for BehaviourAnalyser — the production evaluation pipeline.

These tests cover the deterministic parts of the pipeline (Stages B, C, and
the scorer) without loading real ML models. Stage A (audio emotion) is mocked
because it requires model weights and GPU/CPU inference.

The tests are organised by pipeline stage and scorer behaviour, with a small
integration section that exercises the full analyse() path end-to-end using
mocked model calls.

Run with:
    pytest tests/test_behaviour_analyser.py -v
"""

from __future__ import annotations

import asyncio
import math
import asyncio
import re
import sys
import os
from dataclasses import dataclass
from unittest.mock import MagicMock, patch, AsyncMock

import numpy as np
import pytest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "../src"))

from interfaces import (
    AnalysisWindow,
    BranchCondition,
    ClipMetadata,
    Landmark,
    RubricEntry,
    ScoreRange,
    SignalSummary,
    VideoFrame,
    WordTiming,
)

# Import the module-level helpers directly for unit testing — they are pure
# functions with no model dependency.
from behaviour_analyser import (
    _arousal_valence_to_emotion,
    _AudioResult,
    _compute_peak_frequency,
    _estimate_fps,
    _count_syllables_nl,
    _is_open_hand,
    _normalise_sentiment_label,
    BehaviourAnalyser,
)


# ─── Fixtures ──────────────────────────────────────────────────────────────────

def make_landmark(x: float = 0.5, y: float = 0.5, z: float = 0.0, vis: float = 1.0) -> Landmark:
    return Landmark(x=x, y=y, z=z, visibility=vis)


def make_hand_landmarks(open_hand: bool = True) -> list[Landmark]:
    """
    21 hand landmarks. For an open hand (fingers extended), tip.y < mcp.y.
    For a closed hand, tip.y >= mcp.y.
    """
    lm = [make_landmark() for _ in range(21)]
    # Finger MCP and tip pairs: (5,8), (9,12), (13,16), (17,20)
    for mcp_i, tip_i in [(5, 8), (9, 12), (13, 16), (17, 20)]:
        lm[mcp_i] = make_landmark(y=0.6)
        lm[tip_i] = make_landmark(y=0.5 if open_hand else 0.65)
    return lm


def make_face_landmarks_forward() -> list[Landmark]:
    """478 face landmarks where left and right cheek landmarks are symmetric."""
    lm = [make_landmark() for _ in range(478)]
    # Left cheek (234, 93) → x < 0.5
    lm[234] = make_landmark(x=0.3)
    lm[93]  = make_landmark(x=0.32)
    # Right cheek (454, 323) → x > 0.5
    lm[454] = make_landmark(x=0.7)
    lm[323] = make_landmark(x=0.68)
    # Nose tip (1) and forehead (10) for nod detection
    lm[1]  = make_landmark(y=0.5)
    lm[10] = make_landmark(y=0.35)
    return lm


def make_face_landmarks_turned() -> list[Landmark]:
    """478 face landmarks where both cheek landmarks are on the same side."""
    lm = [make_landmark() for _ in range(478)]
    # Both sides clustered left — student turned away
    lm[234] = make_landmark(x=0.2)
    lm[93]  = make_landmark(x=0.22)
    lm[454] = make_landmark(x=0.28)
    lm[323] = make_landmark(x=0.26)
    lm[1]   = make_landmark(y=0.5)
    lm[10]  = make_landmark(y=0.35)
    return lm


def make_frame(
    face_forward: bool = True,
    has_open_hands: bool = True,
    frame_id: int = 0,
) -> VideoFrame:
    face = make_face_landmarks_forward() if face_forward else make_face_landmarks_turned()
    hands = make_hand_landmarks(open_hand=has_open_hands)
    return VideoFrame(
        session_id     = "s1",
        frame_id       = frame_id,
        timestamp      = frame_id * 0.033,
        face_landmarks = face,
        left_hand      = hands,
        right_hand      = [],
    )


def make_clip_metadata(
    scoring_mode:         str                  = "rubric",
    de_escalation_rubric: list[RubricEntry]    = None,
    escalation_rubric:    list[RubricEntry]    = None,
    critical_failures:    list[str]            = None,
    score_range:          ScoreRange           = None,
    clip_duration_seconds: float               = 10.0,
) -> ClipMetadata:
    return ClipMetadata(
        clip_id               = "clip_01",
        scenario_id           = "scenario_01",
        transcript            = "actor dialogue",
        clip_duration_seconds = clip_duration_seconds,
        notable_features      = [],
        scoring_mode          = scoring_mode,
        de_escalation_rubric  = de_escalation_rubric or [],
        escalation_rubric     = escalation_rubric or [],
        critical_failures     = critical_failures or [],
        score_range           = score_range or ScoreRange(),
        branch_conditions     = [BranchCondition(-1.0, 1.01, None)],
    )


def make_window(
    frames:     list[VideoFrame] = None,
    mfccs:      list[list[float]] = None,
    transcript: str = "",
    words:      list[WordTiming] = None,
    metadata:   ClipMetadata = None,
) -> AnalysisWindow:
    return AnalysisWindow(
        window_id     = "s1:1",
        session_id    = "s1",
        frames        = frames or [],
        mfccs         = mfccs or [],
        transcript    = transcript,
        words         = words or [],
        clip_metadata = metadata or make_clip_metadata(),
    )


def _fixed_audio_result() -> _AudioResult:
    return _AudioResult(
        arousal          = 0.6,
        valence          = -0.3,
        dominant_emotion = "anxious",
        vocal_tension    = 0.7,
        f0_mean          = 30.0,
        f0_std           = 0.2,
        energy_mean      = 0.5,
        hnr_mean         = 5.0,
    )


# ─── Pure helper tests ────────────────────────────────────────────────────────

class TestCountSyllablesNl:
    def test_empty_string_returns_zero_or_positive(self):
        assert _count_syllables_nl("") == 0 or _count_syllables_nl("") >= 0

    def test_single_vowel_word(self):
        assert _count_syllables_nl("ik") == 1

    def test_multi_syllable_word(self):
        count = _count_syllables_nl("begrijpen")
        assert count >= 2

    def test_sentence(self):
        count = _count_syllables_nl("ik begrijp je")
        assert count >= 3

    def test_returns_positive(self):
        for word in ["hallo", "wereld", "de-escalatie", "calm"]:
            assert _count_syllables_nl(word) >= 1


class TestComputePeakFrequency:
    def test_empty_signal_returns_zero(self):
        assert _compute_peak_frequency([]) == 0.0

    def test_short_signal_returns_zero(self):
        assert _compute_peak_frequency([0.1, 0.2, 0.3]) == 0.0

    def test_flat_signal_returns_zero(self):
        assert _compute_peak_frequency([0.5] * 100) == 0.0

    def test_sinusoidal_signal_detects_frequency(self):
        fps    = 30.0
        freq   = 1.0
        n      = 90  # 3 seconds
        t      = np.linspace(0, n / fps, n)
        signal = np.sin(2 * np.pi * freq * t).tolist()
        result = _compute_peak_frequency(signal, fps=fps)
        assert abs(result - freq) < 0.5

    def test_result_within_physiological_range(self):
        fps    = 30.0
        freq   = 2.0
        n      = 120
        t      = np.linspace(0, n / fps, n)
        signal = np.sin(2 * np.pi * freq * t).tolist()
        result = _compute_peak_frequency(signal, fps=fps)
        assert 0.5 <= result <= 3.0


class TestPeakFrequencyAtReducedFps:
    """The App container may thin frames (FRAME_STRIDE), so nods must be
    detected at any effective frame rate, not just the nominal 30 fps."""

    @pytest.mark.parametrize("fps", [30.0, 15.0, 10.0])
    def test_detects_nod_frequency_at_any_fps(self, fps):
        freq   = 2.0
        n      = int(fps * 4)  # 4 seconds
        t      = np.arange(n) / fps
        signal = np.sin(2 * np.pi * freq * t).tolist()
        result = _compute_peak_frequency(signal, fps=fps)
        assert abs(result - freq) < 0.5


class TestEstimateFps:
    @staticmethod
    def _frames(timestamps):
        return [
            VideoFrame(
                session_id="s1", frame_id=i, timestamp=ts,
                face_landmarks=[], left_hand=[], right_hand=[],
            )
            for i, ts in enumerate(timestamps)
        ]

    def test_matches_timestamp_spacing(self):
        frames = self._frames([i * 0.1 for i in range(31)])  # 10 fps
        assert _estimate_fps(frames) == pytest.approx(10.0)

    def test_falls_back_to_nominal_for_single_frame(self):
        assert _estimate_fps(self._frames([0.0])) == 30.0

    def test_falls_back_to_nominal_for_empty_list(self):
        assert _estimate_fps([]) == 30.0

    def test_falls_back_to_nominal_when_timestamps_do_not_advance(self):
        assert _estimate_fps(self._frames([1.0, 1.0, 1.0])) == 30.0


class TestIsOpenHand:
    def test_open_hand_returns_true(self):
        assert _is_open_hand(make_hand_landmarks(open_hand=True))

    def test_closed_hand_returns_false(self):
        assert not _is_open_hand(make_hand_landmarks(open_hand=False))

    def test_too_few_landmarks_does_not_raise(self):
        result = _is_open_hand([make_landmark()] * 5)
        assert isinstance(result, bool)


class TestArousalValenceToEmotion:
    def test_high_arousal_negative_valence_is_frustrated(self):
        assert _arousal_valence_to_emotion(0.8, -0.5) == "frustrated"

    def test_high_arousal_neutral_valence_is_anxious(self):
        assert _arousal_valence_to_emotion(0.8, 0.0) == "anxious"

    def test_high_arousal_positive_valence_is_calm(self):
        assert _arousal_valence_to_emotion(0.8, 0.5) == "calm"

    def test_low_arousal_negative_valence_is_distressed(self):
        assert _arousal_valence_to_emotion(0.1, -0.5) == "distressed"

    def test_low_arousal_positive_valence_is_calm(self):
        assert _arousal_valence_to_emotion(0.1, 0.5) == "calm"

    def test_mid_arousal_neutral_is_neutral(self):
        assert _arousal_valence_to_emotion(0.5, 0.0) == "neutral"


class TestNormaliseSentimentLabel:
    def test_negative_label(self):
        assert _normalise_sentiment_label("negative") == "negative"

    def test_positive_label(self):
        assert _normalise_sentiment_label("positive") == "positive"

    def test_neutral_label(self):
        assert _normalise_sentiment_label("neutral") == "neutral"

    def test_uppercase_handled(self):
        assert _normalise_sentiment_label("NEGATIVE") == "negative"

    def test_label_0_is_negative(self):
        assert _normalise_sentiment_label("label_0") == "negative"

    def test_label_2_is_positive(self):
        assert _normalise_sentiment_label("label_2") == "positive"

    def test_unknown_label_is_neutral(self):
        assert _normalise_sentiment_label("uncertain") == "neutral"


# ─── Stage B tests (no model) ─────────────────────────────────────────────────

class TestStageB:
    def _make_analyser(self) -> BehaviourAnalyser:
        with patch("behaviour_analyser.BehaviourAnalyser.__init__", return_value=None):
            analyser = BehaviourAnalyser.__new__(BehaviourAnalyser)
        return analyser

    def test_empty_frames_returns_zero_signals(self):
        analyser = self._make_analyser()
        result   = analyser._stage_b([])
        assert result.gesture_activity    == 0.0
        assert result.open_gesture_ratio  is None
        assert result.head_nod_frequency  == 0.0
        assert result.facing_ratio        == 0.0
        assert result.total_frame_count   == 0
        assert result.facing_frame_count  == 0
        assert "no_frames" in result.notable_signals

    def test_forward_facing_frames_have_high_facing_ratio(self):
        analyser = self._make_analyser()
        frames   = [make_frame(face_forward=True) for _ in range(20)]
        result   = analyser._stage_b(frames)
        assert result.facing_ratio > 0.5

    def test_turned_away_frames_have_low_facing_ratio(self):
        analyser = self._make_analyser()
        frames   = [make_frame(face_forward=False) for _ in range(20)]
        result   = analyser._stage_b(frames)
        assert result.facing_ratio < 0.5

    def test_open_hands_produce_high_open_gesture_ratio(self):
        analyser = self._make_analyser()
        frames   = [make_frame(has_open_hands=True) for _ in range(20)]
        result   = analyser._stage_b(frames)
        assert result.open_gesture_ratio is not None
        assert result.open_gesture_ratio > 0.5

    def test_closed_hands_produce_low_open_gesture_ratio(self):
        analyser = self._make_analyser()
        frames   = [make_frame(has_open_hands=False) for _ in range(20)]
        result   = analyser._stage_b(frames)
        assert result.open_gesture_ratio is not None
        assert result.open_gesture_ratio < 0.5

    def test_no_hands_produces_none_open_gesture_ratio(self):
        analyser = self._make_analyser()
        frames   = []
        for i in range(20):
            f = VideoFrame(
                session_id     = "s1",
                frame_id       = i,
                timestamp      = i * 0.033,
                face_landmarks = make_face_landmarks_forward(),
                left_hand      = [],
                right_hand     = [],
            )
            frames.append(f)
        result = analyser._stage_b(frames)
        assert result.open_gesture_ratio is None
        assert "no_hands_detected" in result.notable_signals

    def test_gesture_activity_is_zero_for_static_hands(self):
        analyser = self._make_analyser()
        frames   = [make_frame(has_open_hands=True) for _ in range(20)]
        result   = analyser._stage_b(frames)
        assert result.gesture_activity < 0.01

    def test_nodding_signal_detected_for_oscillating_y(self):
        analyser = self._make_analyser()
        frames = []
        for i in range(90):
            lm = make_face_landmarks_forward()
            lm[1]  = make_landmark(y=0.5 + 0.05 * math.sin(2 * math.pi * i / 30))
            lm[10] = make_landmark(y=0.35)
            f = VideoFrame(
                session_id     = "s1",
                frame_id       = i,
                timestamp      = i * 0.033,
                face_landmarks = lm,
                left_hand      = [],
                right_hand     = [],
            )
            frames.append(f)
        result = analyser._stage_b(frames)
        assert result.head_nod_frequency > 0.0

    def test_nodding_signal_detected_when_frames_are_thinned_to_10_fps(self):
        analyser = self._make_analyser()
        frames = []
        for i in range(40):
            t  = i * 0.1  # 10 fps
            lm = make_face_landmarks_forward()
            lm[1]  = make_landmark(y=0.5 + 0.05 * math.sin(2 * math.pi * 1.5 * t))
            lm[10] = make_landmark(y=0.35)
            frames.append(VideoFrame(
                session_id     = "s1",
                frame_id       = i * 3,
                timestamp      = t,
                face_landmarks = lm,
                left_hand      = [],
                right_hand     = [],
            ))
        result = analyser._stage_b(frames)
        assert result.head_nod_frequency == pytest.approx(1.5, abs=0.5)

    @staticmethod
    def _head_frames(head_y, n=120, fps=30.0):
        """Forward-facing frames, face height 0.15, head at head_y(t)."""
        frames = []
        for i in range(n):
            t  = i / fps
            y  = head_y(t)
            lm = make_face_landmarks_forward()
            lm[1]   = make_landmark(y=y + 0.07)
            lm[10]  = make_landmark(y=y - 0.07)
            lm[152] = make_landmark(y=y + 0.08)
            frames.append(VideoFrame(
                session_id="s1", frame_id=i, timestamp=t,
                face_landmarks=lm, left_hand=[], right_hand=[],
            ))
        return frames

    def test_still_head_with_jitter_is_not_nodding(self):
        # Regression: the FFT peak always lies in the nod band, so a face that
        # only shows landmark jitter used to count as active listening.
        rng      = np.random.default_rng(0)
        jitter   = rng.normal(0.0, 0.0005, 120)
        analyser = self._make_analyser()
        result   = analyser._stage_b(self._head_frames(lambda t: 0.4 + jitter[round(t * 30)]))
        assert result.nod_fft_peak_hz >= 0.5          # the old, misleading value
        assert result.head_nod_frequency == 0.0
        assert result.nod_amplitude < 0.02

    def test_slow_drift_is_not_nodding(self):
        # Leaning in towards the camera over the whole response.
        analyser = self._make_analyser()
        result   = analyser._stage_b(self._head_frames(lambda t: 0.4 + 0.01 * t))
        assert result.head_nod_frequency == 0.0

    def test_clear_nod_is_detected(self):
        # Nodding at 1 Hz, 10% of face height peak to peak.
        analyser = self._make_analyser()
        result   = analyser._stage_b(
            self._head_frames(lambda t: 0.4 + 0.0075 * math.sin(2 * math.pi * t))
        )
        assert result.head_nod_frequency == pytest.approx(1.0, abs=0.3)
        assert result.nod_amplitude >= 0.02

    def test_total_frame_count_matches_input(self):
        analyser = self._make_analyser()
        frames   = [make_frame() for _ in range(15)]
        result   = analyser._stage_b(frames)
        assert result.total_frame_count == 15

    def test_facing_frame_count_lte_total_frame_count(self):
        analyser = self._make_analyser()
        frames   = [make_frame(face_forward=True) for _ in range(10)]
        result   = analyser._stage_b(frames)
        assert result.facing_frame_count <= result.total_frame_count

    def test_nod_fft_peak_hz_matches_head_nod_frequency(self):
        analyser = self._make_analyser()
        frames   = [make_frame() for _ in range(30)]
        result   = analyser._stage_b(frames)
        assert result.nod_fft_peak_hz == result.head_nod_frequency


# ─── Stage C tests (sentiment model mocked) ───────────────────────────────────

class TestStageC:
    def _make_analyser(self, sentiment_label: str = "neutral", score: float = 0.9) -> BehaviourAnalyser:
        from behaviour_analyser import _compile_lexical_patterns, _load_analyser_config
        from pathlib import Path
        toml_path = Path(__file__).parent.parent / "evaluation_config.toml"
        with patch("behaviour_analyser.BehaviourAnalyser.__init__", return_value=None):
            analyser = BehaviourAnalyser.__new__(BehaviourAnalyser)
        thresholds, lexical = _load_analyser_config(toml_path)
        analyser._thresholds       = thresholds
        analyser._lexical_patterns = _compile_lexical_patterns(lexical)
        analyser._sentiment_pipeline = MagicMock(
            return_value=[{"label": sentiment_label, "score": score}]
        )
        return analyser

    def test_empty_transcript_returns_neutral_tone(self):
        analyser = self._make_analyser()
        result   = analyser._stage_c("", [], 10.0)
        assert result.response_tone        == "neutral"
        assert result.speech_pace          == 0.0
        assert result.silence_ratio        == 1.0
        assert result.speech_duration_s    == 0.0
        assert result.word_count           == 0

    def test_non_empty_transcript_without_words_uses_response_duration(self):
        analyser = self._make_analyser("neutral")
        result   = analyser._stage_c("hallo wereld", [], 10.0)
        assert result.speech_pace   > 0.0
        assert result.silence_ratio == 0.0

    def test_words_used_for_accurate_speech_pace(self):
        analyser = self._make_analyser("neutral")
        words = [
            WordTiming(word="hallo",  start=0.0, end=0.5),
            WordTiming(word="wereld", start=0.5, end=1.0),
        ]
        result = analyser._stage_c("hallo wereld", words, 10.0)
        assert result.speech_pace > 0.0
        assert abs(result.silence_ratio - 0.9) < 0.05

    def test_words_populate_debug_fields(self):
        analyser = self._make_analyser("neutral")
        words = [
            WordTiming(word="hallo",  start=0.0, end=0.5),
            WordTiming(word="wereld", start=0.5, end=1.0),
        ]
        result = analyser._stage_c("hallo wereld", words, 10.0)
        assert result.word_count          == 2
        assert result.speech_duration_s   == pytest.approx(1.0)
        assert result.silence_duration_s  == pytest.approx(9.0)
        assert result.syllable_count      >= 1

    def test_sentiment_raw_label_and_score_populated(self):
        analyser = self._make_analyser("positive")
        result   = analyser._stage_c("goed zo", [], 10.0)
        assert result.sentiment_raw_label == "positive"
        assert result.sentiment_raw_score == pytest.approx(0.9)

    def test_full_speech_clip_has_low_silence_ratio(self):
        analyser = self._make_analyser("neutral")
        words = [WordTiming(word="tekst", start=0.0, end=9.5)]
        result = analyser._stage_c("tekst", words, 10.0)
        assert result.silence_ratio < 0.1

    def test_empathy_phrase_detected(self):
        analyser = self._make_analyser("neutral")
        result   = analyser._stage_c("ik begrijp dat dit moeilijk is", [], 10.0)
        assert len(result.lexical_markers) > 0

    def test_open_question_detected(self):
        analyser = self._make_analyser("neutral")
        result   = analyser._stage_c("kun je me vertellen wat er is?", [], 10.0)
        assert len(result.lexical_markers) > 0

    def test_validation_detected(self):
        analyser = self._make_analyser("neutral")
        result   = analyser._stage_c("je hebt gelijk dat dit frustrerend is", [], 10.0)
        assert len(result.lexical_markers) > 0

    def test_phrases_follow_the_scenario_language(self):
        analyser = self._make_analyser("neutral")
        english  = "I understand. You're right. What happened?"
        assert analyser._stage_c(english, [], 10.0, "en").lexical_markers == [
            "empathy_phrase", "open_question", "validation",
        ]
        assert analyser._stage_c(english, [], 10.0, "nl").lexical_markers == []

    def test_no_markers_in_neutral_transcript(self):
        analyser = self._make_analyser("neutral")
        result   = analyser._stage_c("dit is gewoon een zin", [], 10.0)
        assert result.lexical_markers == []

    def test_positive_sentiment_label(self):
        analyser = self._make_analyser("positive")
        result   = analyser._stage_c("geweldig dat gaat goed", [], 10.0)
        assert result.response_tone == "positive"

    def test_negative_sentiment_label(self):
        analyser = self._make_analyser("negative")
        result   = analyser._stage_c("dit is helemaal fout", [], 10.0)
        assert result.response_tone == "negative"

    def test_speech_pace_includes_pauses_between_words(self):
        # 2 + 2 syllables; 1.0 s of words inside a 2.0 s stretch of speech.
        analyser = self._make_analyser("neutral")
        words = [
            WordTiming(word="hallo",  start=0.0, end=0.5),
            WordTiming(word="wereld", start=1.5, end=2.0),
        ]
        result = analyser._stage_c("hallo wereld", words, 10.0)
        assert result.speech_span_s     == pytest.approx(2.0)
        assert result.speech_duration_s == pytest.approx(1.0)
        assert result.speech_pace       == pytest.approx(4 / 2.0)

    def test_unsure_negative_sentiment_counts_as_neutral(self):
        analyser = self._make_analyser("negative", score=0.6)
        result   = analyser._stage_c("ik hoor dat je boos bent", [], 10.0)
        assert result.response_tone       == "neutral"
        assert result.sentiment_raw_label == "negative"

    def test_unsure_positive_sentiment_counts_as_neutral(self):
        analyser = self._make_analyser("positive", score=0.5)
        result   = analyser._stage_c("fijn dat we praten", [], 10.0)
        assert result.response_tone == "neutral"

    def test_escalating_phrase_is_negative_whatever_the_model_says(self):
        analyser = self._make_analyser("positive", score=0.99)
        result   = analyser._stage_c("Rustig maar, doe even normaal.", [], 10.0)
        assert result.response_tone   == "negative"
        assert result.lexical_markers == []

    def test_escalating_phrase_in_english(self):
        analyser = self._make_analyser("neutral")
        result   = analyser._stage_c("Calm down, I want to help.", [], 10.0, "en")
        assert result.response_tone   == "negative"
        assert result.lexical_markers == ["empathy_phrase"]

    def test_refusal_is_not_validation(self):
        analyser = self._make_analyser("neutral")
        result   = analyser._stage_c("Nee, dat mag niet.", [], 10.0)
        assert "validation" not in result.lexical_markers

    # The spoken lines from the ideal responses of scenario_06 (Agressieve man)
    # that aim to acknowledge, ask or affirm. Each must earn a Words signal.
    # Left out: "Ik ga nu een stap terug doen…", a safety move, not empathy.
    SCENARIO_06_IDEAL_LINES = [
        "Ik lach niet om jou, ik wil gewoon rustig met je praten.",
        "Ik ga daar niet heen, maar ik wil wel met je praten.",
        "Nee, ik ben niet bang. Ik wil wel begrijpen waarom je zo boos bent.",
        "Ik wil graag begrijpen wat er aan de hand is. Vertel me wat er is.",
        "Dat begrijp ik, het spijt me voor het misverstand.",
        "Ik hoor dat je erg gefrustreerd bent. Ik wil je graag helpen als je dat wil.",
        "Ik hoor dat je boos bent. Wat is er aan de hand?",
        "Ik wil graag begrijpen wat er speelt. Kun je me vertellen wat er is?",
        "Ja, ik luister naar je. Ik ben hier.",
        "Oké, ik begrijp het. Als je toch wil praten, ben ik er.",
        "Ik hoor dat je heel boos bent. Ik ga je geen reden geven om dat te doen.",
        "Ik ga nergens heen, maar ik ben hier om te luisteren.",
        "Ik ben hier en ik luister naar je. Vertel me wat er is.",
        "Ik hoor je. Je hoeft me niets te laten luisteren, ik ben al aan het luisteren.",
        "Ik hoor je. Het is oké om even stoom af te blazen.",
        "Wat zou jou helpen op dit moment?",
        "Ik hoor dat je je zo voelt. Ik hoop dat het wat rustiger wordt.",
    ]

    @pytest.mark.parametrize("line", SCENARIO_06_IDEAL_LINES)
    def test_scenario_06_ideal_lines_earn_a_words_signal(self, line):
        analyser = self._make_analyser("neutral")
        result   = analyser._stage_c(line, [], 10.0)
        assert result.lexical_markers, line
        assert result.response_tone != "negative", line

    def test_new_phrases_reach_each_category(self):
        analyser = self._make_analyser("neutral")
        assert analyser._stage_c("Dat begrijp ik.", [], 10.0).lexical_markers == ["empathy_phrase"]
        assert analyser._stage_c("Vertel maar.", [], 10.0).lexical_markers   == ["open_question"]
        assert analyser._stage_c("Dat is terecht.", [], 10.0).lexical_markers == ["validation"]

    def test_sentiment_failure_falls_back_to_neutral(self):
        from behaviour_analyser import _compile_lexical_patterns, _load_analyser_config
        from pathlib import Path
        toml_path = Path(__file__).parent.parent / "evaluation_config.toml"
        with patch("behaviour_analyser.BehaviourAnalyser.__init__", return_value=None):
            analyser = BehaviourAnalyser.__new__(BehaviourAnalyser)
        _, lexical = _load_analyser_config(toml_path)
        analyser._lexical_patterns = _compile_lexical_patterns(lexical)
        analyser._sentiment_pipeline = MagicMock(side_effect=RuntimeError("model error"))
        result = analyser._stage_c("een transcript", [], 10.0)
        assert result.response_tone        == "neutral"
        assert result.sentiment_raw_label  == "neutral"


# ─── Scorer tests ─────────────────────────────────────────────────────────────

class TestScorer:
    def _make_analyser(self) -> BehaviourAnalyser:
        from behaviour_analyser import _compile_lexical_patterns, _load_analyser_config
        from pathlib import Path
        toml_path = Path(__file__).parent.parent / "evaluation_config.toml"
        with patch("behaviour_analyser.BehaviourAnalyser.__init__", return_value=None):
            analyser = BehaviourAnalyser.__new__(BehaviourAnalyser)
        thresholds, _ = _load_analyser_config(toml_path)
        analyser._thresholds = thresholds
        return analyser

    def _make_signal_summary(self, **kwargs) -> SignalSummary:
        defaults = dict(
            vocal_tension      = 0.4,
            speech_pace        = 3.0,
            gesture_activity   = 0.2,
            open_gesture_ratio = 0.7,
            head_nod_frequency = 0.3,
            facing_ratio       = 0.8,
            silence_ratio      = 0.2,
            lexical_markers    = [],
            response_tone      = "neutral",
            notable_signals    = [],
        )
        defaults.update(kwargs)
        return SignalSummary(**defaults)

    def test_no_rubric_returns_neutral_score(self):
        analyser = self._make_analyser()
        ss       = self._make_signal_summary()
        meta     = make_clip_metadata(de_escalation_rubric=[], escalation_rubric=[])
        scorer   = analyser._scorer(ss, meta)
        assert scorer.escalation_score == 0.0

    def test_scorer_returns_scorer_result(self):
        analyser = self._make_analyser()
        ss       = self._make_signal_summary()
        meta     = make_clip_metadata()
        from behaviour_analyser import _ScorerResult
        scorer = analyser._scorer(ss, meta)
        assert isinstance(scorer, _ScorerResult)

    def test_scorer_result_has_detected_signals(self):
        analyser = self._make_analyser()
        ss       = self._make_signal_summary()
        meta     = make_clip_metadata()
        scorer   = analyser._scorer(ss, meta)
        assert isinstance(scorer.detected_signals, set)

    def test_scorer_result_has_weight_totals(self):
        analyser = self._make_analyser()
        ss       = self._make_signal_summary()
        meta     = make_clip_metadata(
            de_escalation_rubric=[RubricEntry("calm_voice", 0.8)],
            escalation_rubric   =[RubricEntry("raised_voice", 1.0)],
        )
        scorer = analyser._scorer(ss, meta)
        assert scorer.de_weight_total  == pytest.approx(0.8)
        assert scorer.esc_weight_total == pytest.approx(1.0)

    def test_scorer_result_has_raw_score_pre_clamp(self):
        analyser = self._make_analyser()
        ss       = self._make_signal_summary()
        meta     = make_clip_metadata(
            escalation_rubric=[RubricEntry("raised_voice", 1.0)],
            score_range=ScoreRange(min=-1.0, max=0.1),
        )
        scorer = analyser._scorer(ss, meta)
        # raw_score_pre_clamp is the score before clamping; escalation_score is after
        assert isinstance(scorer.raw_score_pre_clamp, float)
        assert scorer.escalation_score <= 0.1

    def test_only_de_escalation_signals_detected_gives_negative_score(self):
        analyser = self._make_analyser()
        ss = self._make_signal_summary(vocal_tension=0.2, lexical_markers=["ik begrijp"])
        meta = make_clip_metadata(
            de_escalation_rubric=[
                RubricEntry("calm_voice",    1.0),
                RubricEntry("empathy_phrase", 1.0),
            ],
            escalation_rubric=[],
        )
        scorer = analyser._scorer(ss, meta)
        assert scorer.escalation_score < 0.0

    def test_only_escalation_signals_detected_gives_positive_score(self):
        analyser = self._make_analyser()
        ss = self._make_signal_summary(vocal_tension=0.8, response_tone="negative")
        meta = make_clip_metadata(
            de_escalation_rubric=[],
            escalation_rubric=[
                RubricEntry("raised_voice",  1.0),
                RubricEntry("negative_tone", 1.0),
            ],
        )
        scorer = analyser._scorer(ss, meta)
        assert scorer.escalation_score > 0.0

    def test_score_clamped_to_score_range_min(self):
        analyser = self._make_analyser()
        ss = self._make_signal_summary(vocal_tension=0.2, lexical_markers=["ik begrijp"])
        meta = make_clip_metadata(
            de_escalation_rubric=[RubricEntry("calm_voice", 1.0)],
            escalation_rubric=[],
            score_range=ScoreRange(min=-0.3, max=1.0),
        )
        scorer = analyser._scorer(ss, meta)
        assert scorer.escalation_score >= -0.3

    def test_score_clamped_to_score_range_max(self):
        analyser = self._make_analyser()
        ss = self._make_signal_summary(vocal_tension=0.8)
        meta = make_clip_metadata(
            de_escalation_rubric=[],
            escalation_rubric=[RubricEntry("raised_voice", 1.0)],
            score_range=ScoreRange(min=-1.0, max=0.2),
        )
        scorer = analyser._scorer(ss, meta)
        assert scorer.escalation_score <= 0.2

    def test_critical_failure_raises_score(self):
        analyser = self._make_analyser()
        ss_base = self._make_signal_summary(vocal_tension=0.8)
        meta_no_cf = make_clip_metadata(
            de_escalation_rubric=[RubricEntry("calm_voice",   1.0)],
            escalation_rubric   =[RubricEntry("raised_voice", 1.0)],
            critical_failures   =[],
        )
        scorer_no_cf = analyser._scorer(ss_base, meta_no_cf)

        ss_cf = self._make_signal_summary(vocal_tension=0.8, notable_signals=[])
        meta_cf = make_clip_metadata(
            de_escalation_rubric=[RubricEntry("calm_voice",   1.0)],
            escalation_rubric   =[RubricEntry("raised_voice", 1.0)],
            critical_failures   =["raised_voice"],
        )
        scorer_cf = analyser._scorer(ss_cf, meta_cf)
        assert scorer_cf.escalation_score > scorer_no_cf.escalation_score

    def test_critical_failure_appended_to_notable_signals(self):
        analyser = self._make_analyser()
        ss = self._make_signal_summary(vocal_tension=0.8, notable_signals=[])
        meta = make_clip_metadata(
            de_escalation_rubric=[],
            escalation_rubric   =[RubricEntry("raised_voice", 1.0)],
            critical_failures   =["raised_voice"],
        )
        analyser._scorer(ss, meta)
        assert any("critical_failure:raised_voice" in s for s in ss.notable_signals)

    def test_threshold_mode_ignores_absent_positive_signals(self):
        # The defining property of threshold mode: absent positive signals do not
        # change the score. Two students with identical escalation behaviour but
        # different de-escalation behaviour must score the same in threshold mode
        # but differently in rubric mode.
        #
        # vocal_tension=0.3 → below calm_voice_tension_threshold (0.35) → calm_voice fires
        # vocal_tension=0.5 → between thresholds → neither calm_voice nor raised_voice fires
        # Neither student triggers raised_voice (threshold 0.65).
        analyser = self._make_analyser()

        meta_rubric = make_clip_metadata(
            scoring_mode         = "rubric",
            de_escalation_rubric = [RubricEntry("calm_voice",   1.0)],
            escalation_rubric    = [RubricEntry("raised_voice", 1.0)],
        )
        meta_threshold = make_clip_metadata(
            scoring_mode         = "threshold",
            de_escalation_rubric = [RubricEntry("calm_voice",   1.0)],
            escalation_rubric    = [RubricEntry("raised_voice", 1.0)],
        )

        # Student A: calm_voice fires (positive signal present)
        ss_with_positive    = self._make_signal_summary(vocal_tension=0.3)
        # Student B: neither signal fires (mid-range tension)
        ss_without_positive = self._make_signal_summary(vocal_tension=0.5)

        rubric_with    = analyser._scorer(ss_with_positive,    meta_rubric).escalation_score
        rubric_without = analyser._scorer(ss_without_positive, meta_rubric).escalation_score
        thresh_with    = analyser._scorer(ss_with_positive,    meta_threshold).escalation_score
        thresh_without = analyser._scorer(ss_without_positive, meta_threshold).escalation_score

        # Rubric mode rewards the positive signal: Student A scores lower than B
        assert rubric_with < rubric_without
        # Threshold mode ignores absent positives: both students score the same
        assert thresh_with == thresh_without

    def test_confidence_reduced_when_hands_off_camera(self):
        analyser = self._make_analyser()
        ss = self._make_signal_summary(open_gesture_ratio=None)
        meta = make_clip_metadata(
            de_escalation_rubric=[
                RubricEntry("open_gesture", 1.0),
                RubricEntry("calm_voice",   1.0),
            ],
            escalation_rubric=[],
        )
        scorer = analyser._scorer(ss, meta)
        assert scorer.confidence < 1.0

    def test_confidence_full_when_all_signals_available(self):
        analyser = self._make_analyser()
        ss = self._make_signal_summary(open_gesture_ratio=0.7)
        meta = make_clip_metadata(
            de_escalation_rubric=[RubricEntry("calm_voice", 1.0)],
            escalation_rubric=[],
        )
        scorer = analyser._scorer(ss, meta)
        assert scorer.confidence == pytest.approx(1.0)

    # ── signal_breakdown ──────────────────────────────────────────────────────

    def test_breakdown_lists_rubric_signals_with_weight_side_and_detection(self):
        analyser = self._make_analyser()
        # vocal_tension 0.1 → calm_voice detected; nothing triggers raised_voice
        ss = self._make_signal_summary(vocal_tension=0.1)
        meta = make_clip_metadata(
            de_escalation_rubric=[RubricEntry("calm_voice", 0.9), RubricEntry("empathy_phrase", 1.0)],
            escalation_rubric   =[RubricEntry("raised_voice", 1.0)],
        )
        by_signal = {v.signal: v for v in analyser._scorer(ss, meta).signal_breakdown}
        assert by_signal["calm_voice"].detected is True
        assert by_signal["calm_voice"].side == "de"
        assert by_signal["calm_voice"].weight == pytest.approx(0.9)
        assert by_signal["empathy_phrase"].detected is False   # missed rubric signal
        assert by_signal["raised_voice"].detected is False
        assert by_signal["raised_voice"].side == "esc"

    def test_breakdown_marks_critical_failures(self):
        analyser = self._make_analyser()
        ss = self._make_signal_summary(vocal_tension=0.95)
        meta = make_clip_metadata(
            escalation_rubric=[RubricEntry("raised_voice", 1.0)],
            critical_failures=["raised_voice"],
        )
        verdict = next(v for v in analyser._scorer(ss, meta).signal_breakdown if v.signal == "raised_voice")
        assert verdict.detected is True
        assert verdict.critical is True

    def test_breakdown_includes_detected_signals_outside_the_rubric(self):
        analyser = self._make_analyser()
        ss = self._make_signal_summary(vocal_tension=0.1)
        meta = make_clip_metadata(de_escalation_rubric=[], escalation_rubric=[])
        breakdown = analyser._scorer(ss, meta).signal_breakdown
        calm = next(v for v in breakdown if v.signal == "calm_voice")
        assert calm.side == "none"
        assert calm.weight == 0.0
        # no_empathy is always detected when no empathy marker was found
        assert any(v.signal == "no_empathy" for v in breakdown)


# ─── Debug stages builder tests ───────────────────────────────────────────────

class TestDebugStagesBuilder:
    def _make_analyser(self) -> BehaviourAnalyser:
        with patch("behaviour_analyser.BehaviourAnalyser.__init__", return_value=None):
            analyser = BehaviourAnalyser.__new__(BehaviourAnalyser)
        return analyser

    def _make_landmark_result(self):
        from behaviour_analyser import _LandmarkResult
        return _LandmarkResult(
            gesture_activity     = 0.3,
            open_gesture_ratio   = 0.7,
            head_nod_frequency   = 0.5,
            facing_ratio         = 0.8,
            hands_detected_ratio = 0.9,
            facing_frame_count   = 18,
            total_frame_count    = 20,
            nod_fft_peak_hz      = 0.5,
            notable_signals      = [],
        )

    def _make_transcript_result(self):
        from behaviour_analyser import _TranscriptResult
        return _TranscriptResult(
            speech_pace         = 3.2,
            silence_ratio       = 0.2,
            lexical_markers     = ["empathy_phrase"],
            response_tone       = "neutral",
            speech_duration_s   = 8.0,
            silence_duration_s  = 2.0,
            word_count          = 12,
            syllable_count      = 18,
            sentiment_raw_label = "neutral",
            sentiment_raw_score = 0.85,
        )

    def _make_scorer_result(self):
        from behaviour_analyser import _ScorerResult
        return _ScorerResult(
            escalation_score    = -0.3,
            confidence          = 0.9,
            detected_signals    = {"calm_voice", "empathy_phrase"},
            de_score            = 1.8,
            esc_score           = 0.0,
            de_weight_total     = 2.0,
            esc_weight_total    = 1.0,
            raw_score_pre_clamp = -0.3,
        )

    def test_build_debug_stages_returns_four_stage_keys(self):
        analyser = self._make_analyser()
        stages = analyser._build_debug_stages(
            _fixed_audio_result(),
            self._make_landmark_result(),
            self._make_transcript_result(),
            self._make_scorer_result(),
        )
        assert "stage_a_audio_prosodic"       in stages
        assert "stage_b_landmark_features"   in stages
        assert "stage_c_transcript_features" in stages
        assert "scorer"                      in stages

    def test_stage_a_fields(self):
        analyser = self._make_analyser()
        stages = analyser._build_debug_stages(
            _fixed_audio_result(),
            self._make_landmark_result(),
            self._make_transcript_result(),
            self._make_scorer_result(),
        )
        a = stages["stage_a_audio_prosodic"]
        assert a["arousal"]             == pytest.approx(0.6)
        assert a["valence"]             == pytest.approx(-0.3)
        assert "energy_mean"        in a

    def test_stage_b_fields(self):
        analyser = self._make_analyser()
        stages = analyser._build_debug_stages(
            _fixed_audio_result(),
            self._make_landmark_result(),
            self._make_transcript_result(),
            self._make_scorer_result(),
        )
        b = stages["stage_b_landmark_features"]
        assert b["facing_frame_count"]   == 18
        assert b["total_frame_count"]    == 20
        assert b["hands_detected_ratio"] == pytest.approx(0.9)
        assert "nod_fft_peak_hz"         in b
        assert "nod_amplitude"           in b

    def test_stage_c_fields(self):
        analyser = self._make_analyser()
        stages = analyser._build_debug_stages(
            _fixed_audio_result(),
            self._make_landmark_result(),
            self._make_transcript_result(),
            self._make_scorer_result(),
        )
        c = stages["stage_c_transcript_features"]
        assert c["word_count"]          == 12
        assert c["syllable_count"]      == 18
        assert c["sentiment_raw_label"] == "neutral"
        assert c["sentiment_raw_score"] == pytest.approx(0.85)
        assert c["speech_duration_s"]   == pytest.approx(8.0)
        assert c["silence_duration_s"]  == pytest.approx(2.0)
        assert "speech_span_s"          in c
        assert "speech_pace"            in c

    def test_scorer_fields(self):
        analyser = self._make_analyser()
        stages = analyser._build_debug_stages(
            _fixed_audio_result(),
            self._make_landmark_result(),
            self._make_transcript_result(),
            self._make_scorer_result(),
        )
        sc = stages["scorer"]
        assert "calm_voice"      in sc["detected_signals"]
        assert "empathy_phrase"  in sc["detected_signals"]
        assert sc["de_score"]            == pytest.approx(1.8)
        assert sc["esc_score"]           == pytest.approx(0.0)
        assert sc["raw_score_pre_clamp"] == pytest.approx(-0.3)

    def test_detected_signals_is_sorted_list(self):
        analyser = self._make_analyser()
        stages = analyser._build_debug_stages(
            _fixed_audio_result(),
            self._make_landmark_result(),
            self._make_transcript_result(),
            self._make_scorer_result(),
        )
        detected = stages["scorer"]["detected_signals"]
        assert isinstance(detected, list)
        assert detected == sorted(detected)


# ─── Full analyse() integration (all models mocked) ──────────────────────────

class TestAnalyseIntegration:
    """
    End-to-end tests for analyse() with models replaced by mocks.
    Verifies that the pipeline wires correctly and produces a valid BehaviourResult.
    """

    def _make_analyser_with_mocks(self) -> BehaviourAnalyser:
        from behaviour_analyser import _compile_lexical_patterns, _load_analyser_config
        from pathlib import Path
        toml_path = Path(__file__).parent.parent / "evaluation_config.toml"
        with patch("behaviour_analyser.BehaviourAnalyser.__init__", return_value=None):
            analyser = BehaviourAnalyser.__new__(BehaviourAnalyser)

        thresholds, lexical = _load_analyser_config(toml_path)
        analyser._thresholds = thresholds

        import concurrent.futures
        analyser._executor = concurrent.futures.ThreadPoolExecutor(max_workers=2)

        analyser._stage_a = MagicMock(return_value=_fixed_audio_result())

        analyser._lexical_patterns = _compile_lexical_patterns(lexical)

        analyser._sentiment_pipeline = MagicMock(
            return_value=[{"label": "neutral", "score": 0.9}]
        )

        return analyser

    def test_silence_is_measured_against_the_response_not_the_clip(self):
        words  = [WordTiming(word="rustig", start=1.0, end=9.0)]
        window = make_window(transcript="rustig", words=words,
                             metadata=make_clip_metadata(clip_duration_seconds=3.0))
        window.response_duration_seconds = 20.0
        result, _ = asyncio.run(self._make_analyser_with_mocks().analyse(window))
        assert result.signal_summary.silence_ratio == pytest.approx(0.6)

    @pytest.mark.asyncio
    async def test_analyse_returns_tuple(self):
        analyser = self._make_analyser_with_mocks()
        window   = make_window(metadata=make_clip_metadata())
        result   = await analyser.analyse(window)
        assert isinstance(result, tuple)
        assert len(result) == 2

    @pytest.mark.asyncio
    async def test_analyse_second_element_none_without_debug(self):
        analyser = self._make_analyser_with_mocks()
        window   = make_window(metadata=make_clip_metadata())
        _, stages = await analyser.analyse(window)
        assert stages is None

    @pytest.mark.asyncio
    async def test_analyse_second_element_dict_with_debug(self):
        analyser = self._make_analyser_with_mocks()
        window   = make_window(metadata=make_clip_metadata())
        _, stages = await analyser.analyse(window, collect_debug=True)
        assert isinstance(stages, dict)

    @pytest.mark.asyncio
    async def test_analyse_debug_stages_have_four_keys(self):
        analyser = self._make_analyser_with_mocks()
        window   = make_window(metadata=make_clip_metadata())
        _, stages = await analyser.analyse(window, collect_debug=True)
        assert "stage_a_audio_prosodic"       in stages
        assert "stage_b_landmark_features"   in stages
        assert "stage_c_transcript_features" in stages
        assert "scorer"                      in stages

    @pytest.mark.asyncio
    async def test_analyse_returns_behaviour_result(self):
        analyser = self._make_analyser_with_mocks()
        window   = make_window(
            frames     = [make_frame()],
            transcript = "ik begrijp je frustratie",
            metadata   = make_clip_metadata(
                de_escalation_rubric=[RubricEntry("calm_voice",   0.8)],
                escalation_rubric   =[RubricEntry("raised_voice", 1.0)],
            ),
        )
        result, _ = await analyser.analyse(window)

        assert result.session_id  == "s1"
        assert result.window_id   == "s1:1"
        assert -1.0 <= result.escalation_score <= 1.0
        assert result.dominant_emotion in ("calm", "anxious", "frustrated", "neutral", "distressed")
        assert 0.0 <= result.confidence <= 1.0

    @pytest.mark.asyncio
    async def test_analyse_signal_summary_shape(self):
        analyser = self._make_analyser_with_mocks()
        window   = make_window(transcript="hallo", metadata=make_clip_metadata())
        result, _ = await analyser.analyse(window)
        ss        = result.signal_summary

        assert isinstance(ss.vocal_tension,      float)
        assert isinstance(ss.speech_pace,        float)
        assert isinstance(ss.gesture_activity,   float)
        assert isinstance(ss.head_nod_frequency, float)
        assert isinstance(ss.facing_ratio,       float)
        assert isinstance(ss.silence_ratio,      float)
        assert isinstance(ss.lexical_markers,    list)
        assert ss.response_tone in ("positive", "neutral", "negative")

    @pytest.mark.asyncio
    async def test_analyse_empathy_phrase_in_lexical_markers(self):
        analyser = self._make_analyser_with_mocks()
        window   = make_window(
            transcript = "ik begrijp dat dit moeilijk voor je is",
            metadata   = make_clip_metadata(),
        )
        result, _ = await analyser.analyse(window)
        assert len(result.signal_summary.lexical_markers) > 0

    @pytest.mark.asyncio
    async def test_analyse_empty_window_does_not_raise(self):
        analyser = self._make_analyser_with_mocks()
        window   = make_window()
        result, stages = await analyser.analyse(window)
        assert result is not None
        assert stages is None

    @pytest.mark.asyncio
    async def test_analyse_respects_score_range(self):
        analyser = self._make_analyser_with_mocks()
        window = make_window(
            transcript = "dit is niet goed",
            metadata   = make_clip_metadata(
                escalation_rubric=[RubricEntry("raised_voice", 1.0)],
                score_range      = ScoreRange(min=-0.2, max=0.2),
            ),
        )
        result, _ = await analyser.analyse(window, collect_debug=False)
        assert -0.2 <= result.escalation_score <= 0.2