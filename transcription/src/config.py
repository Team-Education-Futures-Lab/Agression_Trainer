"""
Configuration loader for the Transcription container.
Reads environment variables and returns a typed TranscriptionConfig.
Mirrors the secretEnv / requireEnv pattern in app/src/config.ts.
"""

from __future__ import annotations

import os
import warnings
from dataclasses import dataclass
from pathlib import Path

from dotenv import load_dotenv

# Load .env from the transcription/ directory (one level up from src/).
# Has no effect when variables are already set in the environment (e.g. Docker),
# so this is safe to leave in for all environments.
load_dotenv(Path(__file__).parent.parent / ".env")

# ─── Helpers ──────────────────────────────────────────────────────────────────

def _require_env(key: str) -> str:
    val = os.environ.get(key)
    if not val:
        raise RuntimeError(f"Missing required environment variable: {key}")
    return val


def _int_env(key: str, fallback: int) -> int:
    val = os.environ.get(key)
    if not val:
        return fallback
    try:
        return int(val)
    except ValueError:
        raise RuntimeError(f"Environment variable {key} must be an integer, got: {val!r}")


def _float_env(key: str, fallback: float, minimum: float) -> float:
    val = os.environ.get(key)
    if not val:
        return fallback
    try:
        parsed = float(val)
    except ValueError:
        raise RuntimeError(f"Environment variable {key} must be a number, got: {val!r}")
    if parsed < minimum:
        raise RuntimeError(f"Environment variable {key} must be >= {minimum}, got: {val!r}")
    return parsed


def _enum_env(key: str, allowed: list[str], fallback: str) -> str:
    val = os.environ.get(key)
    if not val:
        return fallback
    if val not in allowed:
        raise RuntimeError(
            f"Environment variable {key} must be one of [{', '.join(allowed)}], got: {val!r}"
        )
    return val


def _secret_env(key: str, known_bad_value: str = "CHANGE_ME") -> str:
    value = _require_env(key)
    if value == known_bad_value:
        warnings.warn(
            f"{key} is set to the default placeholder value. "
            "Generate a secure key with: openssl rand -hex 32",
            stacklevel=2,
        )
    return value


# ─── Config dataclass ─────────────────────────────────────────────────────────

@dataclass(frozen=True)
class TranscriptionConfig:
    port:             int
    internal_api_key: str
    whisper_model:    str   # "tiny" | "base" | "small" | "medium" | "large-v3" | "large-v3-turbo"
    whisper_language: str   # ISO 639-1, e.g. "nl"
    whisper_workers:  int   # Number of WhisperModel instances in the pool
    whisper_beam_size: int  # Beam search width passed to model.transcribe()
    device:           str   # "cpu" | "cuda"
    pool_impl:        str   # "stub" | "production"
    # ── Voice activity / utterance segmentation ──
    vad_impl:             str    # "silero" | "energy"
    vad_threshold:        float  # speech probability threshold (0–1)
    min_speech_ms:        int    # shorter bursts (clicks, coughs) are ignored
    utterance_silence_ms: int    # silence that closes an utterance (→ final text)
    turn_silence_ms:      int    # silence after speech that emits end_of_turn
    speech_pad_ms:        int    # audio kept before/after speech
    max_utterance_seconds: float # longer utterances are force-cut
    partial_interval_ms:  int    # provisional transcript cadence; 0 = off


def load_config() -> TranscriptionConfig:
    if os.environ.get("WHISPER_WINDOW_SECONDS"):
        warnings.warn(
            "WHISPER_WINDOW_SECONDS is no longer used: audio is now transcribed per "
            "utterance (see UTTERANCE_SILENCE_MS / PARTIAL_INTERVAL_MS).",
            stacklevel=2,
        )
    utterance_silence_ms = _int_env("UTTERANCE_SILENCE_MS", 600)
    turn_silence_ms      = _int_env("TURN_SILENCE_MS", 3000)
    if turn_silence_ms <= utterance_silence_ms:
        raise RuntimeError(
            f"TURN_SILENCE_MS ({turn_silence_ms}) must be greater than "
            f"UTTERANCE_SILENCE_MS ({utterance_silence_ms})"
        )
    return TranscriptionConfig(
        port              = _int_env("PORT", 8003),
        internal_api_key  = _secret_env("INTERNAL_API_KEY", "CHANGE_ME"),
        whisper_model     = os.environ.get("WHISPER_MODEL", "base"),
        whisper_language  = os.environ.get("WHISPER_LANGUAGE", "nl"),
        whisper_workers   = _int_env("WHISPER_WORKERS", 4),
        whisper_beam_size = _int_env("WHISPER_BEAM_SIZE", 5),
        device            = _enum_env("DEVICE", ["cpu", "cuda"], "cpu"),
        pool_impl         = _enum_env("TRANSCRIPTION_POOL", ["stub", "production"], "stub"),
        vad_impl             = _enum_env("VAD_IMPL", ["silero", "energy"], "silero"),
        vad_threshold        = _float_env("VAD_THRESHOLD", 0.5, minimum=0.05),
        min_speech_ms        = _int_env("MIN_SPEECH_MS", 250),
        utterance_silence_ms = utterance_silence_ms,
        turn_silence_ms      = turn_silence_ms,
        speech_pad_ms        = _int_env("SPEECH_PAD_MS", 300),
        max_utterance_seconds = _float_env("MAX_UTTERANCE_SECONDS", 15.0, minimum=3.0),
        partial_interval_ms  = _int_env("PARTIAL_INTERVAL_MS", 1000),
    )