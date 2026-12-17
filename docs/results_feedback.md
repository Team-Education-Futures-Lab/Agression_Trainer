# Results Feedback: Skills and Turns

Design for what the trainee sees at the end of a session (the Results and Details pages in `/demo`), and how the data behind it is produced. Status: implemented. Points still open for the teachers are listed at the end.

---

## Why

Before this change, the Results and Details pages showed sample data. The real debrief from the Feedback container was one free-form text organised by turn, and the LLM had to work out *why* a turn escalated from raw numbers. The evaluation scorer already knows the exact reason (which signals it detected, times the clip's rubric weights), but it did not pass that on.

The goal is one data model that gives the trainee two views:

- **By skill:** what to practise.
- **By turn:** what happened and why the conversation escalated or calmed down.

Principles:

- **Scores are deterministic.** They are computed from the detected signals and the clip's rubric, so the same response always gets the same score and every score can be explained.
- **The LLM only writes explanations.** It receives the scores and signals as facts and may not invent or change them.
- **Learning goals come from the scenario.** The `learning_objectives` and `clip_learning_objectives` fields, set in `/admin`, so teachers can refine them without code changes.

## Decisions

| Topic | Decision |
|---|---|
| Results page | 4 skill columns, plus the conversation outcome and a turn timeline |
| Details pages | One page per turn |
| "Facial Expression" | Renamed to **Attention**: there is no facial-expression signal. Attention is measured from facing the camera and nodding. |
| What the trainee says | New criterion: **Words** |
| Overall Effectiveness | The conversation's outcome, decided by the aggression trend, with the average score as tie-breaker |
| LLM output | Structured JSON, written in "The Company" voice |

## Criteria

One shared table maps each evaluation signal to a criterion:

| Criterion | Positive signals | Negative signals |
|---|---|---|
| Tone of Voice | `calm_voice`, `measured_pace`, `appropriate_silence` | `raised_voice`, `fast_speech`, `long_silence` |
| Words | `empathy_phrase`, `open_question`, `validation`, `positive_tone` | `no_empathy`, `negative_tone` |
| Body Language | `open_gesture` | `closed_gesture` |
| Attention | `open_posture` (facing), `active_listening` (nodding) | `turning_away` |

- **Score per turn per criterion.** Add up the clip's rubric weights for the positive signals detected in that criterion, and subtract the weights for the negative ones. Divide by that criterion's total rubric weight in the clip, then map the result to 0–10. Signals that aren't in the clip's rubric get a default weight from the mapping table.
- **How the signals are measured.** `measured_pace` and `fast_speech` use the pace from the first word to the last, pauses included (thresholds 4.0 and 5.5 syllables/s). `negative_tone` comes from the sentiment model only when it is confident (0.85), because it often calls de-escalating Dutch negative; `positive_tone` needs 0.6, since a false positive costs no one points; escalating phrases such as "rustig maar" always count as `negative_tone`. `active_listening` needs real head movement, not just a face on camera. Thresholds and phrase lists are in `evaluation/evaluation_config.toml`.
- **Score per criterion.** The average over the turns that had data for it. Without any data (hands never visible, no speech), the criterion shows `NO DATA` instead of 0.
- **Grade.** GOOD ≥ 7, SATISFACTORY 5–6, UNSATISFACTORY ≤ 4. The thresholds are in config.

### Outcome (Overall Effectiveness)

- DE-ESCALATED if the last clip's aggression level is lower than the first clip's.
- ESCALATED if it is higher.
- If the two are equal, the average escalation score decides: below 0 counts as de-escalated.
- The 0–10 score is (1 − average escalation score) × 5.

## Data flow

1. **Evaluation exposes the "why".** `BehaviourResult` gets `signal_breakdown`: one entry per signal that was detected or appears in the clip's rubric, with these fields:
   - `signal`
   - `detected`
   - `weight` (rubric weight, 0 if not in the rubric)
   - `side` (`"de"`, `"esc"` or `"none"`)
   - `critical`

   From this list the client can show what helped, what hurt, and which rubric signals were missed. The type lives in `shared/types.ts`, is mirrored in `evaluation/src/interfaces.py`, and is documented in `api_contract.md`.
2. **App adds turn context.** `ClipMetadataForFeedback` gets the clip's `aggression_level`.
3. **Deterministic results.** `app/src/results.ts` holds the criteria mapping and `computeResults(history) → SessionResults` (the types are in `shared/types.ts`; `shared/` is a types-only package). That contains:
   - the criteria: score, grade and per-turn scores;
   - the outcome;
   - per turn: aggression level, escalation score and signal breakdown.

   The app sends a `session_results` message to the client as soon as the last turn is scored, before the LLM starts. `SessionResults` is also included in `FeedbackRequest`.
4. **Structured LLM output.** The Feedback container receives the `SessionResults` as facts, plus the transcripts, `ideal_response`, `response_warnings` and learning objectives. It returns:
   - `criteria: {key, paragraphs[]}`: why the score is what it is, plus tips.
   - `turns: {turn_id, verdict, why, better}`:
     - `why` names the signals that decided the turn.
     - `better` is based on the clip's `ideal_response`.
   - `final: paragraphs[]`: the overall verdict.

   Text is written in "The Company" voice, in the scenario's language. If the LLM output can't be parsed, texts generated from templates based on the signals are used, so the pages always have content. The old `advice` and `highlights` fields stay for the debug page.

## Pages

**Results**
- **Chart:** Tone of Voice, Words, Body Language and Attention, with real scores.
- **Conversation row** (replaces the Raw Stats row, which repeated the chart):
  - one cell per turn, with aggression level and ▲/▼;
  - the outcome: DE-ESCALATED / ESCALATED, plus the score out of 10.
- **Final Result Breakdown:** the LLM's `final` text. It shows a processing state until the text arrives.

**Details (one page per turn)**
- **Left:** one row per turn, e.g. "TURN 2 ▲ ESCALATED", with a MORE button. The list scrolls when there are many turns: the number of turns varies with the branching.
- **Right, for the selected turn:**
  - VIDEO TRANSCRIPT (what the actor said)
  - YOUR RESPONSE
  - signals that helped (+) and hurt (−), with critical failures marked
  - the LLM's `why` and `better`

The per-skill texts follow the final verdict in the Final Result Breakdown, each starting with the skill's name.

The texts arrive after the scores: the Results page shows as soon as `session_results` arrives, with "THE COMPANY IS PROCESSING..." in the breakdown until the report is there. When the Feedback service is unavailable, the breakdown shows short lines built from the scores, and the turn pages show the signals without The Company's explanation.

The on-screen labels are English; the texts from the Feedback container are in the scenario's language.

The dev preview (`/demo?preview`) uses mock `SessionResults` and LLM texts.

## Model

The Feedback container runs `gemma4:26b` (set in `feedback/.env`). Compared with `gemma4:12b` on two sample Dutch sessions, 3 runs each, on a DGX Spark:

| | gemma4:12b | gemma4:26b |
|---|---|---|
| Speed | ~26 tokens/s | ~79 tokens/s |
| Time for one debrief | 27–48 s | 11–13.5 s |
| Valid report (JSON) | 6 of 6 | 6 of 6 |
| Scores restated correctly | No (one skill called unmeasurable when it scored 0) | Yes |

The 26b quotes the trainee's words more, spells Dutch better and keeps "The Company" voice more consistently. It still makes the occasional slip in wording.

## Open questions for the teachers

These don't block the build:

- **Learning goals per programme.** What are the actual learning goals for healthcare, security and defence? They can be filled in through each scenario's `learning_objectives` and rubrics.
- **The Company voice.** Does it work for serious feedback on a sensitive topic?
- **Weights and thresholds.** Are the criteria weights and grade thresholds right?
- **Boundary setting.** Should setting boundaries ("grenzen stellen") become a lexical category or a criterion of its own? It matters for security and defence.

## Verification

- **Evaluation (pytest):** `signal_breakdown` is correct: detected/missed, weights, side and critical flags.
- **Shared/app (vitest):** `computeResults` handles:
  - the signal mapping;
  - the NO DATA case;
  - the outcome rules (trend and tie-break);
  - a variable number of turns.
- **Feedback:** parsing the structured output, and the template fallback.
- **Client:** `npx tsc -b && npx eslint src/demo src/admin`.
- **End to end:** play a scenario twice, once calmly and once with a raised voice. Check that:
  - the chart, timeline and outcome differ in a way that makes sense;
  - the turn pages name the right signals;
  - the LLM text arrives after the deterministic data.
- **Layout:** check at 1919×919 and 1366×768 through `/demo?preview`.
