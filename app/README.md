# App Container

The App container is the single entry point for all clients. It manages session lifecycle, accumulates webcam and audio data across each clip, coordinates clip transitions, and delivers feedback at session end.

No ML models are loaded here — all processing is delegated to the Evaluation, Transcription, and Feedback containers.

---

## Responsibilities

- **Session management** — capacity enforcement, queue management, state transitions, and recovery from dropped connections
- **Data accumulation** — buffers `VideoFrame`, `AudioChunk`, and live transcript segments for the full duration of each clip, then dispatches a single complete `AnalysisWindow` to the Evaluation container when the clip ends
- **Transcription streaming** — forwards audio to the Transcription container continuously during a clip and accumulates partial/final transcript segments, sending `SessionUpdate` messages to the client on each finalised segment for debugging
- **Clip transitions** — on `ClipEnded`, finalizes the transcript, dispatches the clip window, resolves the next clip from branch conditions, commits a `ConversationTurn`, resets both the Evaluation and Transcription buffers, and notifies the client via `ClipSelected`
- **Feedback delivery** — at session end, compiles the full `ConversationTurn` history into a `FeedbackRequest` and streams the LLM debrief back to the client token by token
- **Debug data path** — for admin sessions, attaches `X-Debug: true` to each evaluation request and forwards the resulting intermediate stage data to the admin client as a `debug_eval` WebSocket message immediately after `clip_selected`

---

## Architecture

### Classes

**`SessionManager`** — owns session state. Tracks every session from creation through completion or expiry, enforces capacity limits, manages the waiting queue, and preserves session state across dropped connections within the recovery window. Admin sessions (created with a valid admin JWT via `POST /auth/login`) bypass entry-clip restrictions and receive debug data after each clip.

**`Coordinator`** — coordinates the data pipeline for each active session. Creates one `ClipSession` per clip, routes incoming frames and audio into it, calls `flush()` on `ClipEnded`, replaces it with a fresh one when the trainee (re)starts recording, awaits the resolved `AnalysisWindow`, and dispatches it to the Evaluation container. Adds `X-Debug: true` to the evaluation request for admin sessions and stores the returned debug payload for the `ClipController` to forward. Threads the scenario language through to every `ClipSession` so the Transcription container uses the correct Whisper language for each session.

**`ClipSession`** — owns the full lifecycle of one clip's relationship with the Transcription service. Opens a WebSocket to the Transcription container on construction (with the session language as a query parameter), forwards audio chunks, accumulates frames, MFCCs, and transcript segments, and resolves as a thenable with a complete `AnalysisWindow` once the Transcription service emits a final transcript segment. One `ClipSession` is created per clip, plus one per recording.

**`ClipController`** — owns the clip transition sequence. On receiving a `ClipEnded` message it flushes the coordinator (finalising transcript and dispatching to Evaluation), reads the clip score from the single `BehaviourResult`, resolves the next clip from branch conditions, appends a `ConversationTurn` to session history, resets both buffers, sends `clip_selected`, and (for admin sessions) immediately follows with a `debug_eval` message. Then either advances to the next clip or triggers feedback and ends the session.

**`FeedbackClient`** — sends a `FeedbackRequest` to the Feedback container and streams SSE tokens back to the client via a `SendFn`. The only class that knows about the Feedback container's HTTP API.

**`ServiceRouter`** — generic session-pinned router for any multi-instance backend service. Uses FNV-1a hashing so the same session ID always resolves to the same instance. Used by `Coordinator` for both Evaluation and Transcription URL resolution.

**`ScenarioStore`** — scenarios in SQLite (`$DATA_DIR/scenarios.db`), voice clips as files in `$DATA_DIR/audio`. `scenario-routes.ts` exposes it over HTTP, `scenario-validation.ts` holds the rules a scenario must meet, and `scenario-import.ts` imports the files in `SCENARIOS_DIR` once, when the database is new.

`main.ts` wires these components together and handles the HTTP and WebSocket surface. Route handlers are intentionally thin — they translate between HTTP/WebSocket and the internal API with no business logic of their own.

---

## API

See `docs/api_contract.md` for the full wire format. See `docs/admin_and_tooling_api.md` for admin session creation and inter-container APIs.

| Method | Path                   | Description                                                                                                          |
|--------|------------------------|----------------------------------------------------------------------------------------------------------------------|
| `POST` | `/session/create`      | Create a session — returns active or queued. Pass `Authorization: Bearer <jwt>` with an admin JWT for admin session. |
| `POST` | `/session/:id/resume`  | Resume a dropped session within the recovery window                                                                  |
| `POST` | `/session/:id/end`     | End a session explicitly (abnormal path only)                                                                        |
| `GET`  | `/session/:id/queue`   | Poll queue position                                                                                                  |
| `GET`  | `/scenarios/:id/clips` | List all clips in a scenario (debugging and tooling)                                                                 |
| —      | `/scenarios`, `/audio` | Manage scenarios and voice clips (admin JWT required); see `docs/admin_and_tooling_api.md`                           |
| `WS`   | `/ws/:session_id`      | Stream frames and audio, receive transcript updates and feedback                                                     |
| `GET`  | `/health`              | Aggregated health across evaluation, transcription, and feedback                                                     |

### WebSocket message types

| Direction       | Type               | Description                                                                                                                     |
|-----------------|--------------------|---------------------------------------------------------------------------------------------------------------------------------|
| Client → Server | `video_frame`      | Landmark data from MediaPipe                                                                                                    |
| Client → Server | `audio_chunk`      | PCM audio and pre-computed MFCCs                                                                                                |
| Client → Server | `response_started` | The trainee started recording: discard what was captured for this clip so far                                                   |
| Client → Server | `response_ended`   | The trainee stopped recording: finalise the transcript                                                                          |
| Client → Server | `clip_ended`       | The trainee submitted the response                                                                                              |
| Client → Server | `get_scenarios`    | Request the list of available scenarios                                                                                         |
| Client → Server | `request_clip`     | Request clip metadata and audio URL, with optional activation                                                                   |
| Server → Client | `session_update`   | Accumulated committed transcript so far plus the provisional `partial` of the utterance being spoken                            |
| Server → Client | `speech_activity`  | Voice-activity event relayed from Transcription: `speech_start`, `utterance_end`, `end_of_turn` (3 s silence after speech)      |
| Server → Client | `clip_candidates`  | Full clip data for every possible next clip, sent immediately on `clip_ended` for parallel preloading                           |
| Server → Client | `clip_selected`    | The clip to play next and the clip score, sent once evaluation completes                                                        |
| Server → Client | `debug_eval`       | Full evaluation debug data — **admin sessions only**, sent immediately after `clip_selected`. Never sent to non-admin sessions. |
| Server → Client | `feedback_token`   | Streaming LLM token during debrief                                                                                              |
| Server → Client | `session_complete` | Final debrief when generation finishes                                                                                          |
| Server → Client | `error`            | Recoverable or fatal error                                                                                                      |

---

## Configuration

Copy `.env.example` to `.env` and adjust as needed. All variables have defaults except those marked required.

| Variable                   | Default   | Description                                                                                                                                                                      |
|----------------------------|-----------|----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------|
| `PORT`                     | `3000`    | Internal listen port                                                                                                                                                             |
| `EVALUATION_URL`           | required  | Base URL of the Evaluation container. Treated as a comma-separated list — multiple values enable multi-instance load distribution                                                |
| `TRANSCRIPTION_URL`        | required  | Base URL of the Transcription container. Comma-separated list supported for multi-instance setups                                                                                |
| `FEEDBACK_URL`             | required  | Base URL of the Feedback container                                                                                                                                               |
| `SCENARIOS_DIR`            | required  | Path to the scenarios directory, mounted from the repo root                                                                                                                      |
| `INTERNAL_API_KEY`         | required  | Shared secret sent as `Authorization: Bearer` on all requests to AI services. Generate with `openssl rand -hex 32`                                                               |
| `JWT_SECRET`               | required  | Secret used to sign and verify JWTs. Generate with `openssl rand -hex 32`. All users are signed out if this value changes.                                                       |
| `JWT_EXPIRY`               | `8h`      | JWT lifetime. Supports shorthand: `8h`, `30m`, `1d`. Default of 8 hours covers a school day.                                                                                     |
| `DATA_DIR`                 | required  | Directory inside the container where `auth.db`, `scenarios.db` and `audio/` are stored. Must be a bind-mounted path. Set to `/app/data`; mapped from `./data/` on the host.                                    |
| `ALLOW_REGISTRATION`       | `false`   | When `true`, `POST /auth/register` is open for unauthenticated requests. Keep `false` in production.                                                                             |
| `BOOTSTRAP_ADMIN_USERNAME` | _(unset)_ | Creates the first admin account on startup when the users table is empty. Unset after first login is confirmed.                                                                  |
| `BOOTSTRAP_ADMIN_PASSWORD` | _(unset)_ | Password for the bootstrap admin (minimum 8 characters). Unset after first login is confirmed.                                                                                   |
| `ADMIN_API_KEY`            | _(unset)_ | Optional. Legacy static key accepted as a fallback on `POST /scenarios` only, for tooling that predates JWT auth. Leave unset for new deployments; JWT auth is the primary path. |
| `MAX_SESSIONS`             | `32`      | Maximum concurrent active sessions                                                                                                                                               |
| `MAX_QUEUE_SIZE`           | `10`      | Maximum sessions in the waiting queue                                                                                                                                            |
| `CAPACITY_POLICY`          | `QUEUE`   | `QUEUE` or `REJECT` when at capacity                                                                                                                                             |
| `SESSION_TIMEOUT_MS`       | `30000`   | ms to wait for WebSocket before dropping session                                                                                                                                 |
| `RECOVERY_WINDOW_MS`       | `30000`   | ms a dropped session can be resumed                                                                                                                                              |
| `FEEDBACK_TIMEOUT_MS`      | `150000`  | ms to wait for the full feedback SSE stream. Set slightly above the Feedback container's `OLLAMA_TIMEOUT_MS`.                                                                    |
| `FRAME_STRIDE`             | `3`       | Keep only every Nth video frame for evaluation (`1` = all). The client captures at 30 fps, so `3` gives ~10 fps and a 3× smaller payload to the Evaluation container.             |
| `HEARTBEAT_INTERVAL_MS`    | `30000`   | How often the server sends a WebSocket protocol-level ping to detect dead connections (ms). Also governs the application-level heartbeat during feedback generation.             |
| `HEARTBEAT_TIMEOUT_MS`     | `70000`   | If no pong is received within this window (ms), the connection is treated as dead and the session is dropped. Keep at approximately 2.3× `HEARTBEAT_INTERVAL_MS`.                |
| `CORS_ORIGIN`              | _(unset)_ | When unset, HTTP endpoints accept any origin (correct for single-server classroom use). Set to a specific origin for multi-host deployments.                                     |

---

## Development

```bash
# Install dependencies
npm install

# Run tests
npm test

# Run tests with UI
npm run test:ui

# Watch mode
npm run test:watch

# Type check without building
npm run typecheck

# Build
npm run build

# Run (after build)
npm start

# Dev mode with live reload (no build step)
npm run dev
```

---

## Testing

Tests live in `tests/` and are written with Vitest. Run the full suite with `npm test`.

| File                            | Coverage                                                                                                                                 |
|---------------------------------|------------------------------------------------------------------------------------------------------------------------------------------|
| `tests/session-manager.test.ts` | Session lifecycle, capacity, queue, state transitions, conversation history, admin mode                                                  |
| `tests/clip-session.test.ts`    | WebSocket lifecycle, audio queuing, transcript accumulation, thenable resolution, flush/timeout, language query param                    |
| `tests/coordinator.test.ts`     | Clip-scoped dispatch, transcript accumulation, reset behaviour, sequence tracking, language threading, debug header and payload handling |
| `tests/clip-controller.test.ts` | Clip transition sequence, branch resolution, turn construction, terminal and non-terminal paths, `debug_eval` message for admin sessions |
| `tests/feedback-client.test.ts` | SSE token streaming, request shape, failure handling                                                                                     |
| `tests/service-router.test.ts`  | Session pinning, instance distribution, WebSocket URL conversion                                                                         |
| `tests/scenario-store.test.ts`  | Scenario storage, audio pruning, validation, one-time file import                                                                        |
| `tests/scenario-routes.test.ts` | Scenario management and audio endpoints, admin access                                                                                    |

Time-dependent tests use `vi.useFakeTimers()` so recovery windows and session timeouts can be tested without real delays. Outbound HTTP calls are stubbed with `vi.stubGlobal("fetch", vi.fn())`. WebSocket connections in `ClipSession` tests are driven via an injected mock factory.

---

## Building with Docker

The Dockerfile expects the repo root as its build context. Always build via Docker Compose from the repo root:

```bash
docker compose up --build
```

Do not run `docker build` from inside `app/` — the build will fail because `shared/` will be outside the build context.

---