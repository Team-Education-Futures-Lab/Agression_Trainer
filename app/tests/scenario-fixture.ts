import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ScenarioStore } from "../src/scenario-store.js";
import type { Scenario, ScenarioClip } from "@ar-training/shared";

/** In-memory database with an audio folder of its own. */
export const makeStore = (dbPath = ":memory:") =>
    new ScenarioStore(dbPath, mkdtempSync(join(tmpdir(), "audio-")));

export function makeClip(clipId: string, overrides: Partial<ScenarioClip> = {}): ScenarioClip {
    return {
        clip_id: clipId, audio_file: null, aggression_level: 3, transcript: "Hallo", translation: null,
        clip_duration_seconds: 2.5, notable_features: [], scoring_mode: "rubric",
        de_escalation_rubric: [{ signal: "calm_voice", weight: 1 }], escalation_rubric: [],
        critical_failures: [], score_range: { min: -1, max: 1 }, clip_learning_objectives: [],
        ideal_response: null, response_warnings: [],
        branch_conditions: [{ min_score: -1, max_score: 1.01, next_clip: null }],
        ...overrides,
    };
}

export function makeScenario(id = "boze_klant", overrides: Partial<Scenario> = {}): Scenario {
    return {
        scenario_id: id, title: "Boze klant", description: "", language: "nl", entry_clip: "clip_01",
        coaching_context: null, learning_objectives: [], target_audience: null,
        clips: [makeClip("clip_01")],
        ...overrides,
    };
}
