# Admin, Tooling, and Internal API

Documents the App container's operator-facing HTTP endpoints, admin session mechanics, and all inter-container API calls. None of the endpoints in this document are part of the normal student-facing session flow — they exist for monitoring, debugging, abnormal termination, and internal container communication.

> **Client-facing API** — the session lifecycle, WebSocket messages, and normal clip flow are documented in `api_contract.md`.
>
> **Authentication** — user accounts, JWT issuance, and the `/auth/*` endpoints are documented in `auth.md`.

---

## App Container — Operator and Tooling Endpoints

### `GET /health`

Called by monitoring tools and the compose healthcheck. Queries all configured
evaluation, transcription, and feedback instances in parallel and reports
per-instance reachability.

> **Performance note:** Each backend health check is an outbound `fetch()` call with a 5-second timeout. In a degraded network this endpoint may take up to 5 seconds to respond. Do not use it as a low-latency liveness probe — rely on the compose healthcheck on the individual AI service containers for that purpose.

**Status levels**

| `status`   | Meaning                                                                                                                                                          |
|------------|------------------------------------------------------------------------------------------------------------------------------------------------------------------|
| `ok`       | All instances and feedback reachable.                                                                                                                            |
| `degraded` | Some (but not all) evaluation or transcription instances unreachable, or feedback down. Sessions may be served at reduced capacity; debriefs may be unavailable. |
| `critical` | All evaluation or all transcription instances unreachable. Sessions cannot be meaningfully processed.                                                            |

No authentication required.

**Response 200 — ok or degraded**
```json
{
    "status": "ok | degraded",
    "services": {
        "evaluation": {
            "status": "ok | degraded | critical",
            "instances": {
                "http://eval1:8001": "ok",
                "http://eval2:8001": "unreachable"
            }
        },
        "transcription": {
            "status": "ok | degraded | critical",
            "instances": {
                "http://transcription1:8003": "ok"
            }
        },
        "feedback": {
            "status": "ok | unreachable"
        }
    }
}
```

**Response 503 — critical**

Same shape as above with `"status": "critical"`.

> **Note:** The `instances` object includes the full internal URL of each backend service. These URLs are only meaningful within the Docker compose network and are included to aid debugging. Do not expose `GET /health` on a public-facing port in production deployments.

---

### `POST /session/{session_id}/end`

Handles **abnormal termination only**. In the normal clip flow, sessions
complete automatically when a terminal clip is reached via `clip_ended` over
the WebSocket.

Calling this endpoint flushes any in-flight coordinator state and marks the
session as completed. It does **not** stream feedback to the client; the
response is a plain JSON acknowledgement. Use the WebSocket `clip_ended` flow
for normal session completion with feedback delivery.

No request body. No authentication required.

**Response 200**
```json
{
    "session_id": "string",
    "state": "completed",
    "message": "string"
}
```

**Response 404 — session not found or expired**
```json
{
    "error": "session_not_found",
    "message": "string"
}
```

---

### `GET /scenarios/{scenario_id}/clips`

Returns all clips defined in a scenario, in authored order,
together with the entry clip ID. Intended for debugging and tooling.

No authentication required.

**Response 200**
```json
{
    "scenario_id": "string",
    "entry_clip_id": "string",
    "clips": [
        {
            "clip_id": "string",
            "scenario_id": "string",
            "audio_url": "string | null",
            "aggression_level": "1 | 2 | 3 | 4",
            "transcript": "string",
            "clip_duration_seconds": "float",
            "notable_features": ["string"],
            "scoring_mode": "string",
            "de_escalation_rubric": [
                { "signal": "string", "weight": "float" }
            ],
            "escalation_rubric": [
                { "signal": "string", "weight": "float" }
            ],
            "critical_failures": ["string"],
            "score_range": { "min": "float", "max": "float" },
            "clip_learning_objectives": ["string"],
            "ideal_response": "string | null",
            "response_warnings": ["string"],
            "branch_conditions": [
                {
                    "min_score": "float",
                    "max_score": "float",
                    "next_clip": "string | null"
                }
            ]
        }
    ]
}
```

**Response 404 — scenario not found**
```json
{
    "error": "scenario_not_found",
    "message": "string"
}
```

---

### Scenario management

Used by the admin panel (`/admin`). All routes need `Authorization: Bearer <token>`
with an admin JWT (see `auth.md`) or the legacy `ADMIN_API_KEY`; otherwise `401`.
Bodies are JSON in the shape of `Scenario` in `shared/types.ts`, described in
`scenario_schema.md`.

| Method and path | Result |
|---|---|
| `GET /scenarios` | `200` overview (`ScenarioListItem[]`), the demo's scenario first |
| `GET /scenarios/{id}` | `200` full scenario, `404` |
| `POST /scenarios` | `201` created, `400` invalid, `409` id already exists |
| `PUT /scenarios/{id}` | `200` replaced, `400` invalid, `404` |
| `DELETE /scenarios/{id}` | `204`, `404` |
| `POST /scenarios/{id}/activate` | `204`; `/demo` now plays this scenario. `404` |

A `400` carries every problem at once:

```json
{ "error": "validation_error", "message": "string", "details": ["Title is required."] }
```

### `POST /audio?language=nl`

Uploads one voice clip (`multipart/form-data`, one file part, max 50 MB) and
transcribes it. Same authentication as above. The file must be mp3, m4a, wav or ogg. It is
stored in `$DATA_DIR/audio`; put the returned `audio_file` in a clip to use it; audio that no scenario uses is deleted at the first App start
more than a day after the upload.

```json
{ "audio_file": "string", "transcript": "string | null", "duration_seconds": "float | null" }
```

`transcript` and `duration_seconds` are null when the Transcription container
could not be reached; the audio is stored anyway. `400` if the file is not
readable audio, `413` if it is too large.

### `GET /audio/{file}`

The voice clip itself. Public, cacheable, supports range requests.

---

## Admin Sessions

Admin sessions bypass the entry-clip restriction — any clip in a scenario can
be activated, not just the entry clip. They also receive `debug_eval` WebSocket
messages after each clip containing the full `BehaviourResult`, per-stage
pipeline intermediates, and App-level capture statistics.

### Creating an admin session

Log in with an admin account via `POST /auth/login` to obtain a JWT, then
include `Authorization: Bearer <jwt>` in the `POST /session/create` request.
The server verifies the token's signature and role — if the role is `admin`,
the session is created with admin privileges. A missing, expired, or invalid
token produces a standard student session with no error.

```http
POST /auth/login
Content-Type: application/json

{ "username": "teacher-01", "password": "yourpassword" }
```

```http
HTTP/1.1 200 OK

{ "token": "<jwt>", "user_id": "...", "username": "teacher-01", "role": "admin", "expires_at": "..." }
```

```http
POST /session/create
Authorization: Bearer <jwt>
Content-Type: application/json

{ "user_id": "teacher-01", "language": "nl" }
```

The response is identical to a normal session create. The `is_admin` flag is
stored internally on the `SessionContext` and is not exposed in any response.
The server-side admin flag is confirmed when the first `debug_eval` message
arrives over the WebSocket.

### Legacy fallback

The `ADMIN_API_KEY` env var is still accepted on `POST /session/create` as a
backwards-compatible mechanism for tooling that predates JWT auth. When both a
valid admin JWT and `ADMIN_API_KEY` are absent, the session is a standard
student session.

### Extension point

The `is_admin` flag on `SessionContext` is already threaded through to clip
activation validation and the debug data path. When a teacher dashboard is
added, it will obtain a JWT via `POST /auth/login` and pass it on session
create — no changes to the session or coordinator layer are required.

---

## App → Transcription Container

The App container maintains one persistent WebSocket connection per session to
the Transcription container for continuous audio streaming. The App pins each
session to a consistent Transcription instance (via session ID hash) so the
per-session VAD buffer stays coherent.

### Authentication

All requests from the App container carry a shared secret:

```
Authorization: Bearer <INTERNAL_API_KEY>
```

The Transcription container validates this on every request and returns `401`
if the header is absent or the key does not match.

### `WebSocket /ws/{session_id}`

Opened by the App container once per clip. Same `AudioChunk` message format as
the client-facing WebSocket. The `session_id` field in forwarded `AudioChunk`
messages is always overwritten by the App container with the authoritative
URL-path session ID before forwarding — the client-supplied value in the message
body is never trusted for routing.

#### Transcription → App messages

**Transcript — provisional (partial)** — while the student is speaking, about
every `PARTIAL_INTERVAL_MS`. `text` is the whole utterance so far and replaces
the previous partial; no word timings. Never committed.
```json
{
    "type": "transcript",
    "session_id": "string",
    "text": "string",
    "window_seq": "integer",
    "is_final": false,
    "is_partial": true,
    "utterance_id": "integer",
    "confidence": "float",
    "words": []
}
```

**Transcript — committed utterance** — after a pause of `UTTERANCE_SILENCE_MS`
(or a forced cut of an over-long utterance).
```json
{
    "type": "transcript",
    "session_id": "string",
    "text": "string",
    "window_seq": "integer",
    "is_final": false,
    "is_partial": false,
    "utterance_id": "integer",
    "confidence": "float",
    "words": [
        { "word": "string", "start": "float", "end": "float" }
    ]
}
```

**Transcript — final** — once, after `POST /transcription/finalise`. Carries
the utterance that was still in progress (if any; `utterance_id` 0 and empty
`text` otherwise).
```json
{
    "type": "transcript",
    "session_id": "string",
    "text": "string",
    "window_seq": "integer",
    "is_final": true,
    "is_partial": false,
    "utterance_id": "integer",
    "confidence": "float",
    "words": [
        { "word": "string", "start": "float", "end": "float" }
    ]
}
```

`is_final` is a resolution signal, not a transcript carrier. The App container's
`ClipSession` assembles the complete transcript by concatenating the `text`
field from every **committed** message (`is_partial` false, including the
final), and accumulates their `words` into a flat list for the clip. Partials
are relayed to the client for live feedback only. `is_final: true` signals that
`ClipSession` should resolve; all committed utterances were sent before it.

**Speech event**
```json
{
    "type": "speech_event",
    "session_id": "string",
    "event": "speech_start | utterance_end | end_of_turn",
    "t": "float  // seconds from clip start"
}
```

- `speech_start` — sent as soon as speech is detected.
- `utterance_end` — sent right after the committed transcript of that utterance.
- `end_of_turn` — `TURN_SILENCE_MS` (default 3 s) of silence after speech;
  once per silence, after any pending committed transcript.

The App container relays these to the client as `speech_activity`.

**`words` field notes:**
- `start` and `end` are **session-level times** in seconds from clip start (reset to 0 on each `POST /transcription/reset`). The Transcription container converts from Whisper's utterance-relative timestamps to session-level times before emission.
- `words` is an empty array for partials, when no speech was recognised, or when using the stub transcription pool.
- The App container accumulates word timings across all received messages for the clip and includes the full flat list in the `AnalysisWindow` dispatched to the Evaluation container. The Evaluation container uses these to compute `silence_ratio` and `speech_pace` from actual speech boundaries rather than approximating from the total response duration.

---

### `POST /transcription/finalise/{session_id}`

No request body. Called by the App container immediately before clip evaluation
is dispatched. Asks the Transcription container to commit the utterance still
in progress, wait for pending transcriptions and emit a final `Transcript`
message (`is_final: true`).

**Response 200**
```json
{ "session_id": "string", "status": "finalised" }
```

**Response 404** — session not found (WebSocket was never opened or has already
closed). The App container treats this as non-fatal and proceeds with whatever
transcript has accumulated.

---

### `POST /transcription/reset/{session_id}`

No request body. Called by the App container after each clip transition to reset
the per-session VAD state, utterance clock, `window_seq` counter and word timing state before
the next clip begins. After reset, word timing offsets restart from 0.0 so that
times in subsequent `words` arrays are always relative to the start of the new
clip.

**Response 200**
```json
{ "session_id": "string", "status": "reset" }
```

---

### `POST /transcription/file?language=nl`

Transcribes one complete audio file. The request body is the raw file (any
format ffmpeg reads). Used for voice clips uploaded in the admin panel.

**Response 200** — `{ "text": "string", "duration_seconds": "float" }`
**Response 422** — the body is not readable audio

---

### `GET /transcription/health`

No authentication required.

**Response 200**
```json
{
    "status": "ok",
    "whisper_workers": {
        "total": "integer",
        "available": "integer"
    },
    "device": "cpu | cuda"
}
```

---

## App → Evaluation Container

The App container calls the Evaluation container directly using the URL(s) in
`EVALUATION_URL`. There is no proxy. One `AnalysisWindow` is dispatched per
clip, covering the student's complete response with the full accumulated
transcript and word timings.

### Authentication

Same shared secret scheme as Transcription — all requests carry
`Authorization: Bearer <INTERNAL_API_KEY>`. The Evaluation container returns
`401` if the header is absent or the key does not match.

### `POST /evaluate/analyse`

**Request** — AnalysisWindow
```json
{
    "window_id": "string  // '{session_id}:{clip_sequence}'",
    "session_id": "string",
    "frames": [ "VideoFrame  // same shape as WebSocket VideoFrame message" ],
    "mfccs": [["float"]],
    "transcript": "string  // complete transcript of the student's response for this clip",
    "response_duration_seconds": "float",
    "language": "string  // scenario language, 'nl' or 'en'",
    "words": [
        {
            "word": "string",
            "start": "float  // seconds from clip start (session-level)",
            "end":   "float  // seconds from clip start (session-level)"
        }
    ],
    "clip_metadata": {
        "clip_id": "string",
        "scenario_id": "string",
        "audio_url": "string | null  // included in the payload but ignored by Evaluation",
        "transcript": "string  // actor's clip transcript",
        "clip_duration_seconds": "float  // duration of the voice clip; fallback when response_duration_seconds is 0",
        "notable_features": ["string  // actor behaviour signals"],
        "scoring_mode": "string  // 'rubric' or 'threshold'",
        "de_escalation_rubric": [
            { "signal": "string", "weight": "float  // 0.0 to 1.0" }
        ],
        "escalation_rubric": [
            { "signal": "string", "weight": "float  // 0.0 to 1.0" }
        ],
        "critical_failures": ["string  // signal names that apply a hard score penalty"],
        "score_range": {
            "min": "float  // default -1.0",
            "max": "float  // default 1.0"
        },
        "branch_conditions": [
            {
                "min_score": "float",
                "max_score": "float",
                "next_clip": "string | null"
            }
        ]
    }
}
```

**`words` field notes:**

`words` contains the accumulated session-level word timings for the entire clip,
assembled by the App container from all `TranscriptMessage.words` arrays received
during the clip. It is an empty array when the stub transcription pool is in use
or when no speech was detected. The Evaluation container uses word boundaries to
compute `silence_ratio` (fraction of `response_duration_seconds` with no speech) and
`speech_pace` (syllables per second from the first word to the last, pauses included). When `words` is empty
both signals fall back to approximations based on the response duration.

`response_duration_seconds` is the length of the recorded response, derived from
the audio received. `language` is the scenario's language and selects the phrase
lists in `evaluation_config.toml`.

Fields `clip_learning_objectives`, `ideal_response`, and `response_warnings` are
not forwarded to the Evaluation container — they are Feedback-only.

**Response 200** — BehaviourResult
```json
{
    "window_id": "string",
    "session_id": "string",
    "escalation_score": "float  // -1.0 (strongly de-escalating) to 1.0 (strongly escalating), clamped to score_range",
    "dominant_emotion": "string  // e.g. 'calm', 'anxious', 'frustrated', 'neutral', 'distressed'",
    "confidence": "float  // 0.0 to 1.0; reflects proportion of rubric signals with reliable measurements",
    "signal_summary": {
        "vocal_tension": "float  // 0.0 (relaxed) to 1.0 (tense); from MFCC energy variance and audio emotion arousal",
        "speech_pace": "float  // syllables per second from the first word to the last, pauses included; computed from word timings when available",
        "gesture_activity": "float  // variance of wrist and fingertip landmark displacement across the clip",
        "open_gesture_ratio": "float | null  // fraction of hand-detected frames with open-hand configuration; null if hands detected in fewer than 50% of frames",
        "head_nod_frequency": "float  // frequency of vertical head oscillation in Hz, from face landmark Y-coordinates",
        "facing_ratio": "float  // fraction of frames where the student is estimated to be facing the camera, based on left/right face mesh symmetry",
        "silence_ratio": "float  // fraction of response_duration_seconds where no student speech was detected; computed from word timings when available",
        "lexical_markers": ["string  // matched categories: empathy_phrase, validation, open_question"],
        "response_tone": "string  // 'positive', 'neutral', or 'negative'",
        "notable_signals": ["string  // e.g. 'stub_mode', 'no_hands_detected', 'critical_failure:raised_voice'"]
    },
    "signal_breakdown": [
        {
            "signal": "string  // e.g. 'calm_voice', 'raised_voice', 'empathy_phrase'",
            "detected": "boolean  // the student's response showed this signal",
            "weight": "float  // rubric weight; 0.0 when not in the clip's rubric",
            "side": "'de' | 'esc' | 'none'  // de-escalation rubric, escalation rubric, or neither",
            "critical": "boolean  // one of the clip's critical_failures"
        }
    ]
}
```

**Signal and response notes:**

- `signal_breakdown` explains the `escalation_score`: one entry per signal that was detected or is in the clip's rubric (rubric order, then other detected signals alphabetically). Detected `de` signals lowered the score, detected `esc` signals raised it, and undetected `de` signals are what the student missed. The App container uses it to compute the results pages' scores (`app/src/results.ts`).

- `dominant_emotion` is derived from the audio emotion classifier (Stage A), not facial expression recognition. Values: `calm`, `anxious`, `frustrated`, `neutral`, `distressed`.
- `open_gesture_ratio` is `null` (not `0`) when hands were not detected for the majority of the clip, to distinguish a genuinely closed-hand student from one whose hands were off-camera.
- `lexical_markers` is an empty array when no de-escalation phrases in the scenario's language were detected.
- `facing_ratio` is derived from the horizontal symmetry of left/right face mesh landmarks, not from body pose or shoulder detection. The client capture pipeline uses MediaPipe face mesh (478 face-only landmarks) and does not include body pose landmarks.
- `speech_pace` and `silence_ratio` are computed from word-level timings when `words` is non-empty. When `words` is empty (stub pool or no speech), `speech_pace` falls back to syllable count divided by `response_duration_seconds`, and `silence_ratio` falls back to `0.0` if the transcript is non-empty or `1.0` if empty.
- `escalation_score` is the result after `score_range` clamping. The pre-clamp raw score is not returned.
- When a `critical_failure` signal is detected, the triggering signal name is appended to `notable_signals` in the form `"critical_failure:<signal_name>"` for traceability.
- `confidence` is reduced when rubric signals could not be measured (e.g. hands off-camera, empty transcript).

A non-2xx response is treated as a failed evaluation. The App falls back to a
neutral `BehaviourResult` (score 0, emotion "neutral", confidence 0, all
`signal_summary` floats at 0, `open_gesture_ratio` null, empty arrays,
`notable_signals: ["no_data"]`, empty `signal_breakdown`) and the
session continues normally — the first branch condition at score ≥ 0 is selected.

---

### `POST /evaluate/reset/{session_id}`

No request body. Called by the App container after each clip. The Evaluation
container is stateless — this is a no-op that exists for API symmetry with the
Transcription container. Returns 200 unconditionally.

**Response 200**
```json
{ "session_id": "string", "status": "reset" }
```

---

### `GET /evaluate/health`

No authentication required.

**Response 200**
```json
{
    "status": "ok",
    "device": "cpu | cuda"
}
```

---

## App → Feedback Container

The App container calls the Feedback container directly using the URL in
`FEEDBACK_URL`. There is no proxy.

### Authentication

Same shared secret scheme — all requests carry `Authorization: Bearer <INTERNAL_API_KEY>`.
The Feedback container returns `401` if the header is absent or the key does not match.

### `POST /feedback/generate`

Synchronous generation — waits for the full response before returning. Used for
testing and tooling. For the normal production path use
`POST /feedback/generate/stream`.

**Request** — FeedbackRequest
```json
{
    "session_id": "string",
    "scenario_id": "string",
    "language": "string  // ISO 639-1, e.g. 'nl'",
    "coaching_context": "string | undefined  // optional; scenario-specific LLM prompt framing",
    "learning_objectives": ["string"],
    "target_audience": "string | undefined  // optional; MBO level or professional context",
    "history": [
        {
            "turn_id": "integer",
            "clip": {
                "clip_id": "string",
                "scenario_id": "string",
                "transcript": "string  // actor's clip transcript",
                "notable_features": ["string"],
                "clip_learning_objectives": ["string"],
                "ideal_response": "string | null",
                "response_warnings": ["string"],
                "aggression_level": "1 | 2 | 3 | 4"
            },
            "student_response": {
                "window_id": "string",
                "session_id": "string",
                "escalation_score": "float",
                "dominant_emotion": "string",
                "confidence": "float",
                "signal_summary": {
                    "vocal_tension": "float",
                    "speech_pace": "float",
                    "gesture_activity": "float",
                    "open_gesture_ratio": "float | null",
                    "head_nod_frequency": "float",
                    "facing_ratio": "float",
                    "silence_ratio": "float",
                    "lexical_markers": ["string"],
                    "response_tone": "string",
                    "notable_signals": ["string"]
                },
                "signal_breakdown": ["SignalVerdict  // see POST /evaluate/analyse"]
            },
            "student_transcript": "string"
        }
    ],
    "results": "SessionResults | undefined  // deterministic scores, outcome and turns; see the session_results message in api_contract.md"
}
```

**Notes on `clip` fields in history:**

The `clip` object sent to Feedback carries only the fields relevant to coaching: `clip_id`, `scenario_id`, `transcript`, `notable_features`, `clip_learning_objectives`, `ideal_response`, `response_warnings`, and `aggression_level`. Evaluation-only fields (`scoring_mode`, `de_escalation_rubric`, `escalation_rubric`, `critical_failures`, `score_range`, `clip_duration_seconds`) are stripped by the App container before the `FeedbackRequest` is assembled — they are machine-scoring inputs with no value to the LLM.

**Scenario-level optional fields:**

- `coaching_context` — free-text description of the professional role the student is practising. When absent the Feedback container falls back to a generic Dutch de-escalation context.
- `learning_objectives` — array of de-escalation competency labels the scenario trains. When present, the LLM anchors its advice to these objectives.
- `target_audience` — MBO level or professional context. When present, the LLM calibrates vocabulary and complexity.
- `results` — the App container's deterministic results. The LLM receives the scores and signals as facts and writes only the texts; it may not change scores.

**Response 200** — Feedback
```json
{
    "session_id": "string",
    "advice": "string  // derived from the report (or the raw text when the model did not return JSON)",
    "severity": "low | medium | high  // from the outcome score: ≥7 low, ≥5 medium, else high",
    "highlights": ["string  // one per turn: verdict and why"],
    "report": "FeedbackReport  // see session_complete in api_contract.md"
}
```

The Ollama generator asks for the report as JSON constrained by a JSON schema
(`format` in the Ollama request). Any skill or turn the model leaves out or
returns unusable is filled from the template report built from the signals
(`feedback/src/report.ts`), so the results pages always have every text.

---

### `POST /feedback/generate/stream`

Same request body as `/feedback/generate`. This is the endpoint called by the
App container during normal session completion. The App reads the SSE stream and
forwards tokens to the client as `feedback_token` WebSocket messages.

**Response** — `text/event-stream` (SSE)

Token events during generation:
```
data: {"type": "token", "token": "string"}\n\n
```

Final event once generation completes:
```
data: {"type": "complete", "feedback": { ...Feedback object... }}\n\n
```

Error event if generation fails:
```
data: {"type": "error", "message": "string"}\n\n
```

---

### `GET /feedback/health`

No authentication required.

**Response 200**
```json
{
    "status": "ok",
    "ollama_reachable": "boolean",
    "model": "string  // e.g. 'llama3.2'"
}
```

`ollama_reachable` is `false` when Ollama is unreachable but the response is
still `200` — the container is up, just degraded. The App container checks this
field and reports `feedback: { status: "unreachable" }` in its aggregated health
response.