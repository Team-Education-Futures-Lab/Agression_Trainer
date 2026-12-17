"""Decodes a complete audio file (mp3, m4a, wav, …) to the PCM the pool expects."""

from __future__ import annotations

import io

import numpy as np

SAMPLE_RATE = 16_000   # required by Whisper


def decode_to_pcm(data: bytes) -> bytes:
    """Return mono s16le PCM at SAMPLE_RATE. Raises if the data has no readable audio."""
    # Imported here so the stub setup starts without loading faster-whisper.
    from faster_whisper.audio import decode_audio

    samples = decode_audio(io.BytesIO(data), sampling_rate=SAMPLE_RATE)
    if samples.size == 0:
        raise ValueError("file contains no audio")
    return (np.clip(samples, -1.0, 1.0) * 32767).astype(np.int16).tobytes()
