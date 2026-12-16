// =============================================================================
// One-time import of the file-based scenarios (SCENARIOS_DIR/*/metadata.json)
// into the database. Runs on the first start with an empty database; after that
// the admin panel is the only place where scenarios are managed.
//
// The old files have no aggression level, so it is derived from the actor's
// notable_features with the rule the demo UI used until now:
//   +1 raised_voice, aggressive_posture, pointing_gesture, crying
//   −1 calm_voice, open_posture, backing_away
//   score ≤ 0 → level 1, 1 → 2, 2 → 3, ≥ 3 → 4
// =============================================================================

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";
import type { AggressionLevel, BranchCondition, RubricEntry, Scenario, ScoreRange } from "@ar-training/shared";
import { isAudioFileName, type ScenarioStore } from "./scenario-store.js";
import { validateScenario } from "./scenario-validation.js";

interface FileClip {
    file:                      string;
    transcript:                string;
    clip_duration_seconds:     number;
    notable_features:          string[];
    scoring_mode:              "rubric" | "threshold";
    de_escalation_rubric?:     RubricEntry[];
    escalation_rubric?:        RubricEntry[];
    critical_failures?:        string[];
    score_range?:              ScoreRange;
    clip_learning_objectives?: string[];
    ideal_response?:           string | null;
    response_warnings?:        string[];
    branch_conditions:         BranchCondition[];
}

interface FileScenario {
    scenario_id:          string;
    title:                string;
    description:          string;
    language:             string;
    entry_clip:           string;
    clips:                Record<string, FileClip>;
    coaching_context?:    string;
    learning_objectives?: string[];
    target_audience?:     string;
}

const AGGRESSIVE = new Set(["raised_voice", "aggressive_posture", "pointing_gesture", "crying"]);
const CALMING    = new Set(["calm_voice", "open_posture", "backing_away"]);

export function aggressionLevelFromFeatures(features: string[]): AggressionLevel {
    const score = features.reduce((n, f) => n + (AGGRESSIVE.has(f) ? 1 : CALMING.has(f) ? -1 : 0), 0);
    return Math.min(4, Math.max(1, score + 1)) as AggressionLevel;
}

/** Imports every scenario directory. A broken one is reported and skipped. */
export function importScenarioFiles(store: ScenarioStore, scenariosDir: string, log: (msg: string) => void): void {
    if (!store.needsImport()) return;

    const dirs = existsSync(scenariosDir)
        ? readdirSync(scenariosDir).filter(d => existsSync(join(scenariosDir, d, "metadata.json"))).sort()
        : [];

    const imported: Scenario[] = [];
    for (const name of dirs) {
        const dir = join(scenariosDir, name);
        try {
            const scenario = readScenario(store, dir);
            const errors   = validateScenario(scenario, id => store.hasAudio(id));
            if (errors.length > 0) throw new Error(errors.join(" "));
            store.saveScenario(scenario);
            imported.push(scenario);
        } catch (err) {
            log(`Scenario import: skipped ${dir}: ${err instanceof Error ? err.message : String(err)}`);
        }
    }

    // The demo starts with a scenario that has sound, if there is one.
    const hasSound = (s: Scenario) => s.clips.some(c => c.clip_id === s.entry_clip && c.audio_file !== null);
    const active   = imported.find(hasSound) ?? imported[0];
    if (active) store.activateScenario(active.scenario_id);

    store.markImported();
    log(`Scenario import: ${imported.length} of ${dirs.length} scenario(s) imported from ${scenariosDir}`);
}

function readScenario(store: ScenarioStore, dir: string): Scenario {
    const raw = JSON.parse(readFileSync(join(dir, "metadata.json"), "utf-8")) as FileScenario;
    return {
        scenario_id:         raw.scenario_id,
        title:               raw.title,
        description:         raw.description,
        language:            raw.language,
        entry_clip:          raw.entry_clip,
        coaching_context:    raw.coaching_context ?? null,
        learning_objectives: raw.learning_objectives ?? [],
        target_audience:     raw.target_audience ?? null,
        clips: Object.entries(raw.clips).map(([clipId, c]) => {
            const audioPath = join(dir, c.file);
            return {
                clip_id:                  clipId,
                audio_file:               isAudioFileName(c.file) && existsSync(audioPath)
                    ? store.addAudio(basename(c.file), readFileSync(audioPath))
                    : null,
                aggression_level:         aggressionLevelFromFeatures(c.notable_features),
                transcript:               c.transcript,
                translation:              null,
                clip_duration_seconds:    c.clip_duration_seconds,
                notable_features:         c.notable_features,
                scoring_mode:             c.scoring_mode,
                de_escalation_rubric:     c.de_escalation_rubric ?? [],
                escalation_rubric:        c.escalation_rubric ?? [],
                critical_failures:        c.critical_failures ?? [],
                score_range:              c.score_range ?? { min: -1, max: 1 },
                clip_learning_objectives: c.clip_learning_objectives ?? [],
                ideal_response:           c.ideal_response ?? null,
                response_warnings:        c.response_warnings ?? [],
                branch_conditions:        c.branch_conditions,
            };
        }),
    };
}
