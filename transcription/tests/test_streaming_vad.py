"""
Tests for the streaming VAD implementations.

SileroVad is tested against a fake model (state/context plumbing) and, when
the real ONNX file is available (VAD_MODEL_PATH or a local faster-whisper
install), against the real model for streaming == batch equivalence.
"""

import os
import struct
import sys

import numpy as np
import pytest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "../src"))

from streaming_vad import (
    FRAME_BYTES, FRAME_SAMPLES, EnergyVad, SileroVad, default_silero_path, make_vad_factory,
)


def loud(n_samples: int) -> bytes:
    return struct.pack(f"<{n_samples}h", *([8000, -8000] * (n_samples // 2)))


def quiet(n_samples: int) -> bytes:
    return b"\x00" * (n_samples * 2)


class TestEnergyVad:
    def test_returns_one_result_per_whole_frame(self):
        vad = EnergyVad()
        out = vad.process(quiet(FRAME_SAMPLES * 3 + 100))
        assert len(out) == 3
        assert all(len(f) == FRAME_BYTES for f, _ in out)

    def test_buffers_remainder_across_calls(self):
        vad = EnergyVad()
        assert vad.process(quiet(FRAME_SAMPLES - 10)) == []
        assert len(vad.process(quiet(10))) == 1

    def test_classifies_loud_and_quiet(self):
        vad = EnergyVad()
        out = vad.process(quiet(FRAME_SAMPLES) + loud(FRAME_SAMPLES))
        assert [p for _, p in out] == [0.0, 1.0]

    def test_reset_drops_remainder(self):
        vad = EnergyVad()
        vad.process(quiet(100))
        vad.reset()
        assert vad.process(quiet(FRAME_SAMPLES - 100)) == []


class FakeSileroModel:
    """Records inputs; returns a constant probability and increments h per call."""

    def __init__(self):
        self.calls = []

    def run(self, batch, h, c):
        self.calls.append((batch.copy(), h.copy()))
        probs = np.full(batch.shape[0], 0.25, dtype=np.float32)
        return probs, h + 1, c


class TestSileroVadPlumbing:
    def test_batch_has_context_plus_frame(self):
        model = FakeSileroModel()
        vad = SileroVad(model)
        out = vad.process(loud(FRAME_SAMPLES * 2))
        assert len(out) == 2
        batch, _ = model.calls[0]
        assert batch.shape == (2, 64 + FRAME_SAMPLES)

    def test_first_context_is_zero_then_carried(self):
        model = FakeSileroModel()
        vad = SileroVad(model)
        vad.process(loud(FRAME_SAMPLES))
        vad.process(loud(FRAME_SAMPLES))
        first, _  = model.calls[0]
        second, _ = model.calls[1]
        assert np.all(first[0, :64] == 0)
        assert np.allclose(second[0, :64], first[0, -64:])

    def test_state_is_carried_and_reset(self):
        model = FakeSileroModel()
        vad = SileroVad(model)
        vad.process(loud(FRAME_SAMPLES))
        vad.process(loud(FRAME_SAMPLES))
        assert model.calls[1][1].max() == 1.0
        vad.reset()
        vad.process(loud(FRAME_SAMPLES))
        assert model.calls[2][1].max() == 0.0


def _real_model_path() -> str | None:
    try:
        path = default_silero_path()
    except Exception:
        return None
    return path if os.path.exists(path) else None


@pytest.mark.skipif(_real_model_path() is None, reason="Silero ONNX model not available")
class TestSileroVadReal:
    def test_streaming_matches_single_batch(self):
        from streaming_vad import SileroModel
        model = SileroModel(_real_model_path())
        rng = np.random.default_rng(0)
        pcm = (rng.standard_normal(FRAME_SAMPLES * 40) * 3000).astype(np.int16).tobytes()

        streamed = []
        vad = SileroVad(model)
        for i in range(0, len(pcm), 7000):   # odd chunk size on purpose
            streamed += [p for _, p in vad.process(pcm[i:i + 7000])]

        whole = [p for _, p in SileroVad(model).process(pcm)]
        assert np.allclose(streamed, whole, atol=1e-5)

    def test_factory_builds_independent_streams(self):
        factory = make_vad_factory("silero")
        a, b = factory(), factory()
        assert a is not b
