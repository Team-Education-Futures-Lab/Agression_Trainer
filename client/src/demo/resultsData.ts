// =============================================================================
// Results data helpers (docs/results_feedback.md).
//
// The scores, outcome and per-turn signals come from the backend's
// `session_results` message (deterministic, computed by the App container).
// The texts come later in `session_complete.report`, written by the Feedback
// LLM in "The Company" voice. This file holds the on-screen labels, the texts
// shown while the report is not there (yet), and mock data for the preview.
// =============================================================================

import type {
    CriterionKey, FeedbackReport, SessionResults, SignalVerdict, TurnResult,
} from "@ar-training/shared";

/** Chart / breakdown names of the four skills. */
export const CRITERION_LABELS: Record<CriterionKey, { label: string; short: string }> = {
    tone_of_voice: { label: "Tone of Voice", short: "Tone of Voice" },
    words:         { label: "Words",         short: "Words" },
    body_language: { label: "Body Language", short: "Body Language" },
    attention:     { label: "Attention",     short: "Attention" },
};

/** Plain-language names of the evaluation signals (Details pages). */
const SIGNAL_LABELS: Record<string, string> = {
    calm_voice:          "calm voice",
    raised_voice:        "raised voice",
    measured_pace:       "calm speaking pace",
    fast_speech:         "speaking fast",
    appropriate_silence: "well-timed pauses",
    long_silence:        "long silences",
    empathy_phrase:      "acknowledging the emotion",
    open_question:       "open question",
    validation:          "recognising their point of view",
    no_empathy:          "no acknowledgement of the emotion",
    positive_tone:       "friendly wording",
    negative_tone:       "negative wording",
    open_gesture:        "open hands",
    closed_gesture:      "closed hands",
    open_posture:        "facing the person",
    turning_away:        "turning away",
    active_listening:    "nodding",
};

const POSITIVE = new Set([
    "calm_voice", "measured_pace", "appropriate_silence", "empathy_phrase", "open_question",
    "validation", "positive_tone", "open_gesture", "open_posture", "active_listening",
]);
const NEGATIVE = new Set([
    "raised_voice", "fast_speech", "long_silence", "no_empathy", "negative_tone", "closed_gesture", "turning_away",
]);

export function signalLabel(signal: string): string {
    return SIGNAL_LABELS[signal] ?? signal.replace(/_/g, " ");
}

/** What helped, what hurt (critical failures first) and which expected signals were missed. */
export function splitSignals(signals: SignalVerdict[]) {
    const sorted = [...signals].sort((a, b) => Number(b.critical) - Number(a.critical) || b.weight - a.weight);
    return {
        helped: sorted.filter(v => v.detected && POSITIVE.has(v.signal)),
        hurt:   sorted.filter(v => v.detected && NEGATIVE.has(v.signal)),
        missed: sorted.filter(v => !v.detected && v.side === "de" && POSITIVE.has(v.signal)),
    };
}

export const DIRECTION_TEXT: Record<TurnResult["direction"], string> = {
    "escalated":    "ESCALATED",
    "de-escalated": "DE-ESCALATED",
    "held":         "HELD",
};

export const DIRECTION_ICON: Record<TurnResult["direction"], string> = {
    "escalated":    "▲",
    "de-escalated": "▼",
    "held":         "■",
};

/** Shown in the Final Result Breakdown while the LLM is still writing. */
export const PROCESSING_TEXT = [
    "THE COMPANY IS PROCESSING YOUR PERFORMANCE...",
    "Your scores are final. The written evaluation will appear here when it is ready.",
];

/**
 * Final Result Breakdown when no report arrived (feedback service unavailable):
 * short English lines built from the results alone.
 */
export function fallbackFinal(r: SessionResults): string[] {
    const good = r.outcome.result === "de-escalated";
    const out = [good
        ? `You have SUCCESSFULLY de-escalated the hostile encounter. Overall effectiveness: ${r.outcome.score}/10.`
        : `The hostile encounter ESCALATED under your watch. Overall effectiveness: ${r.outcome.score}/10.`];
    for (const c of r.criteria) {
        const name = CRITERION_LABELS[c.key].label;
        out.push(c.score === null ? `${name}: NO DATA.` : `${name}: ${c.score}/10, ${c.grade}.`);
    }
    out.push("The written evaluation is unavailable. Review each turn for the signals that decided it.");
    out.push(good ? "GOOD JOB!" : "GOOD LUCK NEXT TIME!");
    return out;
}

/** Final Result Breakdown paragraphs: the verdict, then each skill's text under its name. */
export function breakdownParagraphs(results: SessionResults, report: FeedbackReport | null, failed: boolean): string[] {
    if (!report) return failed ? fallbackFinal(results) : PROCESSING_TEXT;
    const out = [...report.final];
    for (const c of report.criteria) {
        if (!c.paragraphs.length) continue;
        const [first, ...rest] = c.paragraphs;
        out.push(`${CRITERION_LABELS[c.key].label.toUpperCase()}: ${first}`, ...rest);
    }
    return out;
}

// ─── Preview mock data ───────────────────────────────────────────────────────

function sv(signal: string, detected: boolean, weight: number, side: SignalVerdict["side"], critical = false): SignalVerdict {
    return { signal, detected, weight, side, critical };
}

/** Three turns: a shaky start that escalates, then recovery. */
export const MOCK_RESULTS: SessionResults = {
    session_id: "preview", scenario_id: "scenario_01", language: "en",
    criteria: [
        { key: "tone_of_voice", score: 6,    grade: "SATISFACTORY",   turn_scores: [2, 7, 9] },
        { key: "words",         score: 7,    grade: "GOOD",           turn_scores: [3, 8, 10] },
        { key: "body_language", score: null, grade: null,             turn_scores: [null, null, null] },
        { key: "attention",     score: 8,    grade: "GOOD",           turn_scores: [7, 8, 9] },
    ],
    turns: [
        {
            turn_id: 1, clip_id: "clip_01_intro", aggression_level: 2, escalation_score: 0.62, direction: "escalated",
            actor_transcript: "This is not fair! I worked so hard and I still failed. You just don't get how hard this is for me.",
            student_transcript: "Calm down, it's really not that bad.",
            signals: [
                sv("calm_voice", false, 0.9, "de"), sv("empathy_phrase", false, 1, "de"), sv("open_question", false, 0.8, "de"),
                sv("open_posture", true, 0.5, "de"), sv("raised_voice", true, 1, "esc", true), sv("negative_tone", false, 0.8, "esc"),
                sv("no_empathy", true, 0, "none"),
            ],
            criterion_scores: { tone_of_voice: 2, words: 3, body_language: null, attention: 7 },
        },
        {
            turn_id: 2, clip_id: "clip_02_angry", aggression_level: 3, escalation_score: -0.35, direction: "de-escalated",
            actor_transcript: "Not that bad? Are you serious? You have no idea!",
            student_transcript: "You're right, I can see this really upsets you. What happened with the assessment?",
            signals: [
                sv("calm_voice", true, 0.9, "de"), sv("empathy_phrase", true, 1, "de"), sv("open_question", true, 0.8, "de"),
                sv("measured_pace", false, 0.6, "de"), sv("fast_speech", true, 0.7, "esc"),
            ],
            criterion_scores: { tone_of_voice: 7, words: 8, body_language: null, attention: 8 },
        },
        {
            turn_id: 3, clip_id: "clip_03_calmer", aggression_level: 2, escalation_score: -0.7, direction: "de-escalated",
            actor_transcript: "I just thought I did everything the assignment asked.",
            student_transcript: "Let's look at it together. Which part do you think was graded unfairly?",
            signals: [
                sv("calm_voice", true, 0.9, "de"), sv("measured_pace", true, 0.6, "de"), sv("open_question", true, 0.8, "de"),
                sv("active_listening", true, 0.5, "de"),
            ],
            criterion_scores: { tone_of_voice: 9, words: 10, body_language: null, attention: 9 },
        },
    ],
    outcome: { result: "de-escalated", score: 7, start_level: 2, end_level: 2, average_escalation_score: -0.14 },
};

export const MOCK_REPORT: FeedbackReport = {
    source: "llm",
    final: [
        "You have SUCCESSFULLY de-escalated the hostile encounter. Overall effectiveness: 7/10.",
        "Your first response escalated the situation: \"calm down\" dismissed the student's frustration and your voice rose with theirs.",
        "From turn 2 you acknowledged the emotion and asked open questions. The Company notes the recovery.",
        "Strongest skill: Attention. Requires attention: Tone of Voice in the first seconds of contact.",
        "GOOD JOB!",
    ],
    criteria: [
        { key: "tone_of_voice", paragraphs: ["Your voice rose in turn 1 (critical failure) and you spoke fast in turn 2. By turn 3 it was calm and measured.", "The Company advises: lower your voice and slow down the moment they get louder."] },
        { key: "words", paragraphs: ["Turn 1 minimised the emotion. Turns 2 and 3 named it and invited the student to explain.", "The Company commends the open questions."] },
        { key: "body_language", paragraphs: ["NO DATA. Your hands were not visible to the camera. Keep them in view next time."] },
        { key: "attention", paragraphs: ["You kept facing the student throughout and nodded while listening. The Company commends your efforts."] },
    ],
    turns: [
        { turn_id: 1, verdict: "Turn 1: the situation ESCALATED.", why: "\"Calm down, it's really not that bad\" told the student their feelings were wrong, and your raised voice matched their anger.", better: "Acknowledge the frustration without defending the grade, then ask an open question such as \"What felt unfair to you?\"" },
        { turn_id: 2, verdict: "Turn 2: the situation DE-ESCALATED.", why: "\"I can see this really upsets you\" acknowledged the emotion, and the open question gave the student room to talk.", better: "Same words, slower pace: you were still speaking fast." },
        { turn_id: 3, verdict: "Turn 3: the situation DE-ESCALATED.", why: "A calm, measured voice and an invitation to look at it together. You nodded while listening.", better: "Keep this approach. The Company has no corrections." },
    ],
};
