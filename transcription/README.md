# Transcription Container

The Transcription container receives a continuous stream of raw audio from the App container and produces transcript segments in real time using [faster-whisper](https://github.com/SYSTRAN/faster-whisper). It is stateless at the container level — all per-session state is in-memory and scoped to a single container instance. Horizontal scaling is supported; the App container pins each session to a consistent instance via hash-based routing.

---

## Responsibilities

- **Audio ingestion** — accepts a persistent WebSocket connection per clip from the App container and receives `AudioChunk` messages (base64 s16le PCM at 16 kHz, ~250 ms each)
- **Voice activity detection** — runs Silero VAD (v6, bundled with faster-whisper) on every 32 ms frame and segments the stream into utterances
- **Per-utterance transcription** — while the student speaks, pushes a provisional `Transcript` (`is_partial: true`) about every `PARTIAL_INTERVAL_MS`; after a pause of `UTTERANCE_SILENCE_MS` it transcribes the finished utterance and pushes its definitive text with clip-level word timings
- **Speech events** — sends `speech_start`, `utterance_end` and `end_of_turn` (after `TURN_SILENCE_MS` of silence following speech) so clients can show a speaking indicator and end the response phase
- **Finalisation** — on `POST /transcription/finalise/{session_id}`, commits the utterance still in progress (if any), waits for pending transcriptions and emits `is_final: true`, which signals the App container that the clip transcript is complete
- **Reset** — on `POST /transcription/reset/{session_id}`, resets VAD state, the utterance clock and `window_seq` between clips
- **Health reporting** — `GET /transcription/health` reports total and available Whisper workers and the inference device

---

## Architecture

### Classes

**`TranscriptionService`** — the orchestration layer. Owns all per-session logic: feeding audio through the VAD and `UtteranceSegmenter`, dispatching partial and definitive transcriptions, ordering of outgoing messages, finalisation, and `Transcript` / `speech_event` emission. Holds a `SessionStore` reference and delegates inference to the injected `TranscriptionPoolInterface`. Route handlers in `main.py` are thin — they call `TranscriptionService` methods and translate the results into HTTP responses or WebSocket messages.

**`StreamingVad`** (`streaming_vad.py`) — per-stream voice activity detection: `SileroVad` (shared ONNX session, per-stream recurrent state) or `EnergyVad` (loudness threshold, for tests). Turns arbitrary PCM chunks into 512-sample frames with a speech probability.

**`UtteranceSegmenter`** (`segmenter.py`) — pure, synchronous state machine (idle → candidate → speech) with hysteresis, pre-roll/padding, a minimum speech length, forced cuts of over-long utterances and end-of-turn detection. All times come from the sample count (clip-relative), never from the wall clock.

**`SessionStore`** — in-memory registry of active sessions. Each entry holds the live WebSocket reference, the per-session VAD and segmenter, the job chain for definitive transcriptions, the partial in flight, a monotonically increasing `window_seq` counter, and the per-session `language` code supplied at connection time. Keyed by `session_id`. The App container pins each session to a single container instance so entries are never shared across processes.

**`WhisperPool`** — real faster-whisper implementation of `TranscriptionPoolInterface`. Maintains a fixed pool of `WhisperModel` instances (one per worker). Each `transcribe()` call acquires a free model via an `asyncio.Semaphore`, runs inference in a `ThreadPoolExecutor` (so the event loop is never blocked), and releases the model back to the pool. Accepts per-call `language`, `beam_size` and `word_timestamps` overrides (partials use greedy decoding without word timestamps). Audio arrives already segmented per utterance, so Whisper's own `vad_filter` is off. If inference raises, the model instance is discarded rather than returned to the pool to prevent a corrupt model from affecting future requests.

**`StubTranscriptionPool`** — development stub. Returns a fixed Dutch placeholder string without calling Whisper. Used when `TRANSCRIPTION_POOL=stub`. See `docs/stub_guide.md`.

**`SessionEntry`** — dataclass holding per-session state: WebSocket reference, `language`, VAD + segmenter, `final_chain` (ordered definitive-transcription jobs), `partial_task`, `last_committed_id` (partials for committed utterances are stale), `window_seq` and a `generation` counter bumped on reset so in-flight jobs from a previous clip never send. Created by `SessionStore.open()` on each new WebSocket connection, discarded on disconnect (only by the connection that owns it).

### Audio pipeline

```
App container (ClipSession)
    │  WebSocket /ws/{session_id}?language=nl  (opened once per clip)
    │  AudioChunk messages (~250 ms of base64 PCM each)
    ▼
TranscriptionService.on_audio_chunk()
    │  StreamingVad → (frame, speech probability) per 32 ms
    │  UtteranceSegmenter.push() → events
    │
    ├─ SpeechStart ───────────► speech_event speech_start          (immediately)
    ├─ every PARTIAL_INTERVAL_MS of speech, if a worker is free and no
    │  definitive job is pending:
    │      pool.transcribe(utterance so far, beam_size=1, word_timestamps=False)
    │                          ► transcript is_partial=true          (dropped if stale)
    ├─ UtteranceReady (pause ≥ UTTERANCE_SILENCE_MS, or forced cut) → job chain:
    │      pool.transcribe(utterance)  → word times + utterance start (clip-level)
    │                          ► transcript is_partial=false
    │                          ► speech_event utterance_end           (not on forced cuts)
    └─ EndOfTurn (silence ≥ TURN_SILENCE_MS after speech) → job chain:
                               ► speech_event end_of_turn

POST /transcription/finalise/{session_id}
    ▼
TranscriptionService.finalise()
    │  flush the utterance in progress, wait for the job chain,
    │  transcribe the flushed utterance (if any)
    ▼
Transcript message (is_final=True) → WebSocket → ClipSession resolves
```

Definitive transcripts and speech events go through one job chain per session, so they arrive in audio order. Utterances never overlap, so no deduplication is needed. `ClipSession` on the App side concatenates the committed text (never partials) into a single running string; `is_final: true` signals that the string is complete.

---

## API

See `docs/api_contract.md` for the full wire format.

All endpoints except `/transcription/health` require `Authorization: Bearer <INTERNAL_API_KEY>`.

| Method | Path                                   | Auth     | Description                                                                                                                                                                                     |
|--------|----------------------------------------|----------|-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------|
| `WS`   | `/ws/{session_id}?language={code}`     | Required | Persistent audio stream per clip. `language` is an optional ISO 639-1 query param (e.g. `nl`, `en`). Overrides the container default for this session. Accepts `AudioChunk`, emits `Transcript` |
| `POST` | `/transcription/finalise/{session_id}` | Required | Flush remaining audio and emit final `Transcript`. Returns 404 if session unknown                                                                                                               |
| `POST` | `/transcription/reset/{session_id}`    | Required | Reset VAD state, utterance clock and `window_seq` between clips                                                                                                                                 |
| `GET`  | `/transcription/health`                | None     | Worker pool status and inference device                                                                                                                                                         |

### WebSocket message types

| Direction       | Type          | Description                                        |
|-----------------|---------------|----------------------------------------------------|
| App → Container | `audio_chunk` | Base64-encoded s16le PCM at 16 kHz                 |
| Container → App | `transcript`  | Transcribed text segment, partial or final         |

---

## Configuration

Copy `.env.example` to `.env` and set `INTERNAL_API_KEY`. All other variables have defaults.

| Variable             | Default      | Description                                                                                                                                                                                                      |
|----------------------|--------------|------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------|
| `INTERNAL_API_KEY`   | _(required)_ | Shared secret validated on all authenticated requests. Must match the value in the App container. Generate with `openssl rand -hex 32`                                                                           |
| `TRANSCRIPTION_POOL` | `stub`       | `stub` — canned responses, no Whisper; `production` — real WhisperPool                                                                                                                                           |
| `WHISPER_MODEL`      | `base`       | faster-whisper model size: `tiny`, `base`, `small`, `medium`, `large-v3`                                                                                                                                         |
| `WHISPER_LANGUAGE`   | `nl`         | Fallback ISO 639-1 language code used when the App container does not supply a `language` query parameter on the WebSocket URL. Override per-session by passing `?language=<code>` — no container restart needed |
| `WHISPER_WORKERS`    | `4`          | Number of `WhisperModel` instances in the pool — controls transcription parallelism                                                                                                                              |
| `VAD_IMPL`           | `silero`     | Voice-activity detection: `silero` (Silero VAD v6 model bundled with faster-whisper) or `energy` (simple loudness threshold, for tests/dev). |
| `VAD_THRESHOLD`      | `0.5`        | Speech probability above which a 32 ms frame counts as speech (silence below this minus 0.15). |
| `MIN_SPEECH_MS`      | `250`        | Shorter bursts (clicks, coughs) are ignored. |
| `UTTERANCE_SILENCE_MS` | `600`      | Pause that closes an utterance → its definitive text is transcribed and pushed. |
| `TURN_SILENCE_MS`    | `3000`       | Silence after speech that emits `end_of_turn`; the demo then ends the response phase. Must be greater than `UTTERANCE_SILENCE_MS`. |
| `PARTIAL_INTERVAL_MS` | `1000`      | While speaking, provisional text is pushed about this often (greedy decode). `0` disables partials. |
| `SPEECH_PAD_MS`      | `300`        | Audio kept before and after each utterance so first/last syllables are not cut. |
| `MAX_UTTERANCE_SECONDS` | `15`      | Longer utterances are split at the quietest moment. |
| `WHISPER_BEAM_SIZE`  | `5`          | Beam search width passed to `model.transcribe()`. Higher is more accurate but roughly proportionally slower; lower it (e.g. `1` for greedy decoding) if latency matters more than accuracy                       |
| `DEVICE`             | `cpu`        | `cpu` or `cuda`. CUDA requires the NVIDIA Container Toolkit                                                                                                                                                      |
| `PORT`               | `8003`       | Internal listen port                                                                                                                                                                                             |

### Model size trade-offs

| Model      | Speed (CPU) | Accuracy | Recommended for                         |
|------------|-------------|----------|-----------------------------------------|
| `tiny`     | Fastest     | Low      | Rapid prototyping only                  |
| `base`     | Fast        | Good     | Default — development and MBO classroom |
| `small`    | Moderate    | Better   | Higher accuracy requirement             |
| `medium`   | Slow        | High     | GPU deployment                          |
| `large-v3` | Slowest     | Highest  | GPU deployment, best quality            |

For CPU-only classroom deployments `base` with `WHISPER_WORKERS=4` is the recommended starting point. Each worker occupies approximately 500 MB of RAM at `base` size.

---

## Development

```bash
# Create and activate virtual environment
python -m venv .venv
.venv\Scripts\activate       # Windows
source .venv/bin/activate    # macOS / Linux

# Install dependencies
pip install -r requirements.txt

# Run tests
pytest

# Run tests with verbose output
pytest -v

# Run a specific test file
pytest tests/test_transcription_service.py

# Run a specific test class
pytest tests/test_transcription_service.py::TestFinalise
```

Set `TRANSCRIPTION_POOL=stub` (the default) during development so tests and local runs do not require a downloaded Whisper model.

---

## Testing

Tests live in `tests/` and use pytest with pytest-asyncio. Run the full suite with `pytest`.

| File                                    | Coverage                                                                                                                                                                                       |
|-----------------------------------------|------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------|
| `tests/test_session_store.py`           | Open/close/reset lifecycle, sequence counter, isolation between sessions                                                                                                                       |
| `tests/test_streaming_vad.py`           | Frame splitting, energy VAD, Silero context/state plumbing; streaming == batch on the real model when available (`VAD_MODEL_PATH`)                                                              |
| `tests/test_segmenter.py`               | Speech start, hysteresis, utterance end, pre-roll/padding, forced cuts, end of turn (never before `TURN_SILENCE_MS`), flush, reset                                                               |
| `tests/test_stub_transcription_pool.py` | Stub contract: fixed text, full confidence, pool properties                                                                                                                                    |
| `tests/test_transcription_service.py`   | Utterance commits and clip-level word times, message ordering, partial pacing / skipping / staleness, end of turn, finalise (in-progress utterance, waiting for pending jobs), error handling   |
| `tests/test_routes.py`                  | Auth enforcement on all endpoints, HTTP response shapes, WebSocket lifecycle, message routing                                                                                                  |

---

## Building with Docker

The Dockerfile expects the repo root as its build context. Always build via Docker Compose from the repo root:

```bash
docker compose up --build
```

To run multiple Transcription workers on the same server:

```bash
docker compose up --scale transcription=3
```

The App container automatically distributes sessions across instances via session-pinned hash routing — no configuration changes are needed.