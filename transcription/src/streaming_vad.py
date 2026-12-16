"""
Streaming voice-activity detection.

Converts a continuous stream of 16 kHz s16le PCM into per-frame speech
probabilities (one value per 512-sample / 32 ms frame). Two implementations:

  - SileroVad  — the Silero VAD v6 ONNX model that ships with faster-whisper
                 (faster_whisper/assets/silero_vad_v6.onnx). Accurate; used in
                 production.
  - EnergyVad  — RMS threshold. No model needed; used by tests and as a
                 lightweight fallback.

Both are stateful per stream: create one instance per session (via a
VadFactory) and call reset() between clips. The Silero ONNX session itself is
loaded once and shared between all streams (onnxruntime sessions are safe for
concurrent run() calls).

Silero v6 streaming contract (verified against faster-whisper 1.2.1):
  input  "input"  float32 [seq_len, 576]  — 64 samples of context (the tail of
                                            the previous frame) + 512 new samples
  input  "h","c"  float32 [1, 1, 128]     — recurrent state, carried over
  output "speech_probs" [seq_len, ...], "hn", "cn"
"""

from __future__ import annotations

import logging
import math
import os
from typing import Callable, Protocol

import numpy as np

logger = logging.getLogger(__name__)

SAMPLE_RATE   = 16_000
FRAME_SAMPLES = 512                       # 32 ms at 16 kHz
FRAME_BYTES   = FRAME_SAMPLES * 2         # s16le
FRAME_SECONDS = FRAME_SAMPLES / SAMPLE_RATE
_CONTEXT_SAMPLES = 64


class StreamingVad(Protocol):
    def process(self, pcm: bytes) -> list[tuple[bytes, float]]:
        """
        Feed raw s16le PCM. Returns one (frame_pcm, speech_probability) pair per
        complete 512-sample frame; any remainder is buffered for the next call.
        """
        ...

    def reset(self) -> None:
        """Drop buffered samples and recurrent state (new clip)."""
        ...


VadFactory = Callable[[], StreamingVad]


class _FrameBuffer:
    """Splits an arbitrary byte stream into whole FRAME_BYTES frames."""

    def __init__(self) -> None:
        self._pending = bytearray()

    def frames(self, pcm: bytes) -> list[bytes]:
        self._pending.extend(pcm)
        n = len(self._pending) // FRAME_BYTES
        out = [bytes(self._pending[i * FRAME_BYTES:(i + 1) * FRAME_BYTES]) for i in range(n)]
        del self._pending[:n * FRAME_BYTES]
        return out

    def reset(self) -> None:
        self._pending.clear()


# ─── Energy VAD ───────────────────────────────────────────────────────────────

class EnergyVad:
    """Speech probability 1.0 when frame RMS >= rms_threshold, else 0.0."""

    def __init__(self, rms_threshold: float = 200.0) -> None:
        self._threshold = rms_threshold
        self._buf = _FrameBuffer()

    def process(self, pcm: bytes) -> list[tuple[bytes, float]]:
        out: list[tuple[bytes, float]] = []
        for frame in self._buf.frames(pcm):
            samples = np.frombuffer(frame, dtype=np.int16).astype(np.float32)
            rms = math.sqrt(float(np.mean(samples * samples)))
            out.append((frame, 1.0 if rms >= self._threshold else 0.0))
        return out

    def reset(self) -> None:
        self._buf.reset()


# ─── Silero VAD ───────────────────────────────────────────────────────────────

class SileroModel:
    """Shared ONNX session for the Silero VAD v6 model."""

    def __init__(self, path: str) -> None:
        import onnxruntime

        opts = onnxruntime.SessionOptions()
        opts.inter_op_num_threads = 1
        opts.intra_op_num_threads = 1
        opts.log_severity_level   = 4
        self.session = onnxruntime.InferenceSession(
            path, providers=["CPUExecutionProvider"], sess_options=opts,
        )
        logger.info("Silero VAD loaded from %s", path)

    def run(
        self, batch: np.ndarray, h: np.ndarray, c: np.ndarray,
    ) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
        probs, hn, cn = self.session.run(None, {"input": batch, "h": h, "c": c})
        return np.asarray(probs).reshape(batch.shape[0], -1)[:, 0], hn, cn


def default_silero_path() -> str:
    """Locate silero_vad_v6.onnx: VAD_MODEL_PATH env, else faster-whisper assets."""
    env = os.environ.get("VAD_MODEL_PATH")
    if env:
        return env
    import faster_whisper
    assets = os.path.join(os.path.dirname(faster_whisper.__file__), "assets")
    for name in sorted(os.listdir(assets), reverse=True):
        if name.startswith("silero_vad") and name.endswith(".onnx"):
            return os.path.join(assets, name)
    raise RuntimeError(f"No silero_vad*.onnx found in {assets}")


class SileroVad:
    """Per-stream Silero VAD state on top of a shared SileroModel."""

    def __init__(self, model: SileroModel) -> None:
        self._model = model
        self._buf   = _FrameBuffer()
        self.reset()

    def reset(self) -> None:
        self._buf.reset()
        self._h       = np.zeros((1, 1, 128), dtype=np.float32)
        self._c       = np.zeros((1, 1, 128), dtype=np.float32)
        self._context = np.zeros(_CONTEXT_SAMPLES, dtype=np.float32)

    def process(self, pcm: bytes) -> list[tuple[bytes, float]]:
        frames = self._buf.frames(pcm)
        if not frames:
            return []

        audio = np.frombuffer(b"".join(frames), dtype=np.int16).astype(np.float32) / 32768.0
        audio = audio.reshape(len(frames), FRAME_SAMPLES)

        # Context for frame i is the last 64 samples of frame i-1 (or of the
        # last frame of the previous call for i == 0).
        context = np.empty((len(frames), _CONTEXT_SAMPLES), dtype=np.float32)
        context[0]  = self._context
        context[1:] = audio[:-1, -_CONTEXT_SAMPLES:]
        batch = np.concatenate([context, audio], axis=1)

        probs, self._h, self._c = self._model.run(batch, self._h, self._c)
        self._context = audio[-1, -_CONTEXT_SAMPLES:].copy()

        return [(f, float(p)) for f, p in zip(frames, probs)]


def make_vad_factory(impl: str) -> VadFactory:
    """Return a factory producing one StreamingVad per session."""
    match impl:
        case "silero":
            model = SileroModel(default_silero_path())
            return lambda: SileroVad(model)
        case "energy":
            return EnergyVad
        case other:
            raise ValueError(f"Unknown VAD_IMPL: {other!r}")
