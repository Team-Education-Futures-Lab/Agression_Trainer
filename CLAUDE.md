# Aggression Trainer

A web-based training tool (MBO classroom use) in which people practise de-escalating aggressive encounters. Summary of `README.md`; details are in `docs/`.

## How it works
1. The trainee opens `/demo`. An animated face speaks an aggressive voice clip.
2. The trainee records a spoken response on camera. Camera and microphone data is only sent between START and STOP RECORDING; recording again replaces the previous take.
3. The response is transcribed and scored (`escalation_score`, -1 calm to 1 escalating). The score decides which clip comes next.
4. After the last clip the app computes the results (four skills scored 0–10, the outcome, every turn with the signals that decided it) and an LLM writes the texts for them. Design: `docs/results_feedback.md`.

On screen, the animation with its voice clip is called a "video". That is intended.

## Components
Each runs in its own container and they talk over HTTP and WebSocket only.

| Folder | Stack | Role |
|---|---|---|
| `client/` | React + TypeScript, nginx | `/demo` (trainee), `/admin` (scenario management), `/` (debug). Extracts face and hand landmarks (MediaPipe) and MFCCs (Meyda) in the browser |
| `app/` | Fastify + TypeScript, SQLite | Sessions, queue, accounts, scenarios and audio; the only service the browser talks to |
| `transcription/` | FastAPI, faster-whisper | Speech to text, for responses and for voice clips uploaded in `/admin` |
| `evaluation/` | FastAPI | Extracts signals from voice, landmarks and text, and scores them with the clip's rubric. Thresholds and phrase lists: `evaluation_config.toml` |
| `feedback/` | Fastify + TypeScript | Builds the debrief prompt and streams the answer from Ollama |
| `ollama` | (image only) | Runs the LLM locally |

`shared/types.ts` defines every message between the TypeScript services. The Python services mirror it in `evaluation/src/interfaces.py` and `transcription/src/interfaces.py`: change them together, along with `docs/api_contract.md`.

## Scenarios
- Managed in `/admin`. Stored in `data/scenarios.db` (one JSON document per scenario); voice clips are files in `data/audio/`, and the database holds the file name. `data/` is not in Git: back it up.
- A clip has a voice clip, transcript, optional translation, aggression level 1-4 (selects the face animation), scoring rubric and rules for the next clip.
- The scenario language (`nl` or `en`) sets the language for transcription, phrase recognition and the debrief.
- `/demo` plays the scenario marked "In the demo".
- `scenarios/` is only imported once, into an empty database.

## Commands
There is no Node on the host; use Docker.

```bash
# Run everything: client on :3000, app on :3001. Name the services: without names, client and
# app are skipped, and `--profile default` also starts the unauthenticated devtools variants.
docker compose up -d --build client app transcription evaluation feedback ollama
docker run --rm -u $(id -u):$(id -g) -e HOME=/tmp -v $PWD:/repo -w /repo/app node:22-alpine npx vitest run
docker run --rm -u $(id -u):$(id -g) -e HOME=/tmp -v $PWD:/repo -w /repo/client node:22-alpine sh -c "npx tsc -b && npx eslint src/demo src/admin"
```

Never commit `.env` files. `INTERNAL_API_KEY` must be the same in all four.

## Design
The design rules for the trainee pages are in `client/src/demo/CLAUDE.md`. Changes to the flow or the on-screen text need the user's permission first.

## After writing code
- List every feature the user asked for in the request, show where each one is implemented, and explain how that code works.
