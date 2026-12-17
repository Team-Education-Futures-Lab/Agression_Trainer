// Conversion between a stored Scenario and the editable form (numbers as text).

import type { Scenario, ScenarioClip } from "@ar-training/shared";
import type { ClipForm } from "./builder-types.ts";

/** Select value for "no next clip": the scenario ends. */
export const END = "__null__";

/** React key of a clip; stays the same while its clip_id is being typed. */
let formIds = 0;
const newFormId = () => `clip-${++formIds}`;

/** Scenario as edited: same fields, but the clips are ClipForms. */
export interface ScenarioForm extends Omit<Scenario, "clips"> {
    clips: ClipForm[];
}

export function emptyClip(clipId: string): ClipForm {
    return {
        id: newFormId(), clip_id: clipId, audio_file: null, aggression_level: 2, transcript: "", translation: "",
        clip_duration_seconds: "", notable_features: [], scoring_mode: "rubric",
        // Sensible start so a new clip is scored at all; editable under "Scoring and feedback".
        de_escalation_rubric: [
            { signal: "calm_voice", weight: "1" }, { signal: "empathy_phrase", weight: "1" },
            { signal: "measured_pace", weight: "0.5" },
        ],
        escalation_rubric: [{ signal: "raised_voice", weight: "1" }, { signal: "fast_speech", weight: "0.5" }],
        critical_failures: [], score_range_min: "-1", score_range_max: "1",
        clip_learning_objectives: [], ideal_response: "", response_warnings: [],
        branch_conditions: [{ min_score: "-1", max_score: "1.01", next_clip: END }],
        collapsed: false,
    };
}

export function emptyScenario(): ScenarioForm {
    return {
        scenario_id: "", title: "", description: "", language: "nl", entry_clip: "clip_01",
        coaching_context: null, learning_objectives: [], target_audience: null,
        clips: [emptyClip("clip_01")],
    };
}

export function toForm(scenario: Scenario): ScenarioForm {
    return {
        ...scenario,
        clips: scenario.clips.map(({ score_range, ...c }) => ({
            ...c,
            id:                    newFormId(),
            clip_duration_seconds: String(c.clip_duration_seconds),
            score_range_min:       String(score_range.min),
            score_range_max:       String(score_range.max),
            de_escalation_rubric:  c.de_escalation_rubric.map(r => ({ ...r, weight: String(r.weight) })),
            escalation_rubric:     c.escalation_rubric.map(r => ({ ...r, weight: String(r.weight) })),
            ideal_response:        c.ideal_response ?? "",
            translation:           c.translation ?? "",
            branch_conditions:     c.branch_conditions.map(b => ({
                min_score: String(b.min_score), max_score: String(b.max_score), next_clip: b.next_clip ?? END,
            })),
            collapsed:             true,
        })),
    };
}

/** Unreadable numbers become NaN → null in JSON, which the server reports as an error. */
export function fromForm(form: ScenarioForm): Scenario {
    return {
        ...form,
        coaching_context: form.coaching_context?.trim() || null,
        target_audience:  form.target_audience?.trim() || null,
        // Field by field, so form-only state is never sent.
        clips: form.clips.map((c): ScenarioClip => ({
            clip_id:                  c.clip_id,
            audio_file:               c.audio_file,
            aggression_level:         c.aggression_level,
            transcript:               c.transcript,
            translation:              c.translation.trim() || null,
            notable_features:         c.notable_features,
            scoring_mode:             c.scoring_mode,
            critical_failures:        c.critical_failures,
            clip_learning_objectives: c.clip_learning_objectives,
            response_warnings:        c.response_warnings,
            clip_duration_seconds: parseFloat(c.clip_duration_seconds),
            score_range:           { min: parseFloat(c.score_range_min), max: parseFloat(c.score_range_max) },
            de_escalation_rubric:  c.de_escalation_rubric.map(r => ({ ...r, weight: parseFloat(r.weight) })),
            escalation_rubric:     c.escalation_rubric.map(r => ({ ...r, weight: parseFloat(r.weight) })),
            ideal_response:        c.ideal_response.trim() || null,
            branch_conditions:     c.branch_conditions.map(b => ({
                min_score: parseFloat(b.min_score), max_score: parseFloat(b.max_score),
                next_clip: b.next_clip === END ? null : b.next_clip,
            })),
        })),
    };
}

/** "Boze klant!" → "boze_klant" */
export function slugify(title: string): string {
    return title.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase()
        .replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
}

/** First free id of the form clip_01, clip_02, … */
export function nextClipId(clips: ClipForm[]): string {
    for (let n = clips.length + 1; ; n++) {
        const id = `clip_${String(n).padStart(2, "0")}`;
        if (!clips.some(c => c.clip_id === id)) return id;
    }
}

/** Renames a clip and everything that refers to it. */
export function renameClip(form: ScenarioForm, id: string, newClipId: string): ScenarioForm {
    const old = form.clips.find(c => c.id === id)!.clip_id;
    // While two clips share an ID, references are ambiguous: leave them alone.
    const unique = old !== "" && form.clips.filter(c => c.clip_id === old).length === 1;
    return {
        ...form,
        entry_clip: unique && form.entry_clip === old ? newClipId : form.entry_clip,
        clips: form.clips.map(c => ({
            ...c,
            clip_id: c.id === id ? newClipId : c.clip_id,
            branch_conditions: c.branch_conditions.map(b =>
                unique && b.next_clip === old ? { ...b, next_clip: newClipId } : b),
        })),
    };
}
