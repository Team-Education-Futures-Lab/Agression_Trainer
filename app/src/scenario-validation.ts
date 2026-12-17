// =============================================================================
// Scenario validation — the single place where scenario rules are checked.
// Returns every problem as a readable sentence; the admin panel shows the list.
// =============================================================================

import type { Scenario, ScenarioClip } from "@ar-training/shared";

const ID_PATTERN = /^[a-z0-9_]+$/;

/** Languages with phrase lists in evaluation/evaluation_config.toml. */
const LANGUAGES = ["nl", "en"];

const isNumber  = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const isStrings = (v: unknown): boolean => Array.isArray(v) && v.every(x => typeof x === "string");

/** `hasAudio` tells whether an uploaded audio file exists. An empty result means valid. */
export function validateScenario(input: unknown, hasAudio: (file: string) => boolean): string[] {
    if (typeof input !== "object" || input === null) return ["The scenario is not a valid object."];
    const s = input as Scenario;
    const errors: string[] = [];

    if (typeof s.scenario_id !== "string" || !ID_PATTERN.test(s.scenario_id)) {
        errors.push("Scenario ID is required and may only contain lowercase letters, digits and underscores.");
    }
    if (typeof s.title !== "string" || !s.title.trim())       errors.push("Title is required.");
    if (typeof s.description !== "string")                    errors.push("Description must be text.");
    if (!LANGUAGES.includes(s.language))                      errors.push("Language must be nl (Dutch) or en (English).");
    if (!isStrings(s.learning_objectives))                    errors.push("Learning objectives must be a list of texts.");

    if (!Array.isArray(s.clips) || s.clips.length === 0 || s.clips.some(c => typeof c !== "object" || c === null)) {
        return [...errors, "A scenario needs at least one clip."];
    }

    const ids = new Set(s.clips.map(c => c.clip_id));
    if (ids.size !== s.clips.length) errors.push("Every clip needs its own clip ID.");
    if (!ids.has(s.entry_clip))      errors.push("Choose which clip the scenario starts with.");

    s.clips.forEach((clip, i) => errors.push(
        ...clipErrors(clip, ids, hasAudio).map(e => `Clip ${i + 1} (${clip.clip_id || "no ID"}): ${e}`),
    ));
    return errors;
}

function clipErrors(c: ScenarioClip, ids: Set<string>, hasAudio: (file: string) => boolean): string[] {
    const errors: string[] = [];

    if (typeof c.clip_id !== "string" || !ID_PATTERN.test(c.clip_id)) {
        errors.push("clip ID may only contain lowercase letters, digits and underscores.");
    }
    if (c.audio_file !== null && (typeof c.audio_file !== "string" || !hasAudio(c.audio_file))) {
        errors.push("the audio file is no longer on the server; upload it again.");
    }
    if (![1, 2, 3, 4].includes(c.aggression_level)) errors.push("aggression level must be 1, 2, 3 or 4.");
    if (typeof c.transcript !== "string")           errors.push("transcript must be text.");
    if (c.translation !== null && typeof c.translation !== "string") errors.push("translation must be text.");
    if (!isNumber(c.clip_duration_seconds) || c.clip_duration_seconds <= 0) {
        errors.push("duration must be a number of seconds above 0.");
    }
    if (c.scoring_mode !== "rubric" && c.scoring_mode !== "threshold") {
        errors.push("scoring mode must be rubric or threshold.");
    }
    for (const list of [c.notable_features, c.critical_failures, c.clip_learning_objectives, c.response_warnings]) {
        if (!isStrings(list)) errors.push("features, critical failures, objectives and warnings must be lists of texts.");
    }
    for (const rubric of [c.de_escalation_rubric, c.escalation_rubric]) {
        if (!Array.isArray(rubric) || rubric.some(r => !r?.signal || !isNumber(r.weight) || r.weight < 0 || r.weight > 1)) {
            errors.push("every rubric line needs a signal and a weight from 0 to 1.");
        }
    }
    if (!isNumber(c.score_range?.min) || !isNumber(c.score_range.max) || c.score_range.min >= c.score_range.max) {
        errors.push("score range minimum must be lower than the maximum.");
    }

    if (!Array.isArray(c.branch_conditions) || !coversFullRange(c.branch_conditions)) {
        errors.push("the branch conditions must cover every score from -1.0 up to and including 1.0 without gaps or overlap (end the last one at 1.01).");
    } else {
        for (const b of c.branch_conditions) {
            if (b.next_clip !== null && !ids.has(b.next_clip)) errors.push(`next clip "${b.next_clip}" does not exist.`);
        }
    }
    return errors;
}

function coversFullRange(conditions: ScenarioClip["branch_conditions"]): boolean {
    if (conditions.length === 0 || conditions.some(b => !isNumber(b?.min_score) || !isNumber(b.max_score))) return false;
    const sorted = [...conditions].sort((a, b) => a.min_score - b.min_score);
    return sorted[0]!.min_score <= -1
        && sorted[sorted.length - 1]!.max_score > 1
        && sorted.every((b, i) => b.max_score > b.min_score && (i === 0 || b.min_score === sorted[i - 1]!.max_score));
}
