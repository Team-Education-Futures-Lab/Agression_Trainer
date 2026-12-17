import type {
    ConversationTurn,
    CriterionKey,
    CriterionResult,
    Grade,
    SessionOutcome,
    SessionResults,
    SignalVerdict,
    TurnResult,
} from "@ar-training/shared";

// ─── Session results ─────────────────────────────────────────────────────────
//
// Turns the conversation history into what the trainee sees at the end of a
// session: four skills scored 0–10, the conversation's outcome, and one entry
// per turn. Purely deterministic: the same history always gives the same
// results. The Feedback LLM receives these as facts and only writes the texts.
//
// See docs/results_feedback.md for the reasoning behind the rules below.
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Which evaluation signals count for which skill, and whether they count for
 * (positive) or against (negative) it. Polarity comes from this table, not from
 * the clip's rubric side, so a skill's score means the same in every clip.
 */
export const CRITERIA_SIGNALS: Record<CriterionKey, { positive: string[]; negative: string[] }> = {
    tone_of_voice: {
        positive: ["calm_voice", "measured_pace", "appropriate_silence"],
        negative: ["raised_voice", "fast_speech", "long_silence"],
    },
    words: {
        positive: ["empathy_phrase", "open_question", "validation", "positive_tone"],
        negative: ["no_empathy", "negative_tone"],
    },
    body_language: {
        positive: ["open_gesture"],
        negative: ["closed_gesture"],
    },
    attention: {
        positive: ["open_posture", "active_listening"],
        negative: ["turning_away"],
    },
};

/** Chart order. */
export const CRITERION_KEYS: CriterionKey[] = ["tone_of_voice", "words", "body_language", "attention"];

/** Weight of a detected signal that is not in the clip's rubric. */
export const DEFAULT_SIGNAL_WEIGHT = 0.5;

/** Grade thresholds on the 0–10 scale. */
export const GRADE_GOOD_MIN         = 7;
export const GRADE_SATISFACTORY_MIN = 5;

/**
 * For the last turn (no next clip to compare with): escalation scores beyond
 * ±this count as escalated / de-escalated, anything in between as held.
 */
export const LAST_TURN_DIRECTION_MARGIN = 0.1;

export function gradeFor(score: number): Grade {
    if (score >= GRADE_GOOD_MIN) return "GOOD";
    if (score >= GRADE_SATISFACTORY_MIN) return "SATISFACTORY";
    return "UNSATISFACTORY";
}

/**
 * One skill's 0–10 score for one turn, or null when the turn gives no evidence
 * for it.
 *
 * A signal is relevant when it is in the clip's rubric or was detected. Its
 * weight is the rubric weight, or DEFAULT_SIGNAL_WEIGHT when it is not in the
 * rubric. net = detected positive weight − detected negative weight. 5 is
 * neutral; a positive net scales towards 10 by the skill's total positive
 * weight, a negative net towards 0 by its total negative weight. So showing
 * every positive signal and none of the negative ones scores 10.
 */
export function criterionTurnScore(key: CriterionKey, signals: SignalVerdict[]): number | null {
    const { positive, negative } = CRITERIA_SIGNALS[key];
    let posTotal = 0, negTotal = 0, net = 0;
    for (const v of signals) {
        const isPos = positive.includes(v.signal);
        const isNeg = negative.includes(v.signal);
        if (!isPos && !isNeg) continue;
        const inRubric = v.side !== "none";
        if (!inRubric && !v.detected) continue;
        const w = inRubric ? v.weight : DEFAULT_SIGNAL_WEIGHT;
        if (w <= 0) continue;
        if (isPos) { posTotal += w; if (v.detected) net += w; }
        else       { negTotal += w; if (v.detected) net -= w; }
    }
    if (posTotal === 0 && negTotal === 0) return null;
    const raw = net >= 0
        ? 5 + 5 * (posTotal > 0 ? net / posTotal : 0)
        : 5 + 5 * (negTotal > 0 ? net / negTotal : 0);
    return clamp(Math.round(raw), 0, 10);
}

/** Skills that cannot be judged for this turn, whatever the signals say. */
function unavailableCriteria(turn: ConversationTurn): Set<CriterionKey> {
    const out = new Set<CriterionKey>();
    const ss = turn.student_response.signal_summary;
    // The App container's fallback result (evaluation failed): nothing is known.
    if (ss.notable_signals.includes("no_data")) return new Set(CRITERION_KEYS);
    // Without speech there is no voice or words to judge.
    if (!turn.student_transcript.trim()) {
        out.add("tone_of_voice");
        out.add("words");
    }
    // Hands off-camera: gesture signals were not measured.
    if (ss.open_gesture_ratio === null) out.add("body_language");
    return out;
}

function turnDirection(turn: ConversationTurn, next: ConversationTurn | undefined): TurnResult["direction"] {
    if (next) {
        const d = next.clip.aggression_level - turn.clip.aggression_level;
        return d > 0 ? "escalated" : d < 0 ? "de-escalated" : "held";
    }
    const s = turn.student_response.escalation_score;
    if (s > LAST_TURN_DIRECTION_MARGIN) return "escalated";
    if (s < -LAST_TURN_DIRECTION_MARGIN) return "de-escalated";
    return "held";
}

/**
 * The conversation's outcome. Mainly where it ended: the last clip's
 * aggression level compared to the first. When they are equal, the average
 * escalation score decides (below 0 = de-escalated).
 */
export function computeOutcome(history: ConversationTurn[]): SessionOutcome {
    const start = history[0]!.clip.aggression_level;
    const end   = history[history.length - 1]!.clip.aggression_level;
    const avg   = history.reduce((sum, t) => sum + t.student_response.escalation_score, 0) / history.length;
    const result: SessionOutcome["result"] =
        end < start ? "de-escalated"
        : end > start ? "escalated"
        : avg < 0 ? "de-escalated" : "escalated";
    return {
        result,
        score: clamp(Math.round((1 - avg) * 5), 0, 10),
        start_level: start,
        end_level: end,
        average_escalation_score: avg,
    };
}

/** Null when the history is empty: there is nothing to show. */
export function computeResults(
    sessionId: string,
    scenarioId: string,
    language: string,
    history: ConversationTurn[],
): SessionResults | null {
    if (history.length === 0) return null;

    const turns: TurnResult[] = history.map((turn, i) => {
        const signals = turn.student_response.signal_breakdown ?? [];
        const unavailable = unavailableCriteria(turn);
        const criterion_scores = Object.fromEntries(CRITERION_KEYS.map(key => [
            key, unavailable.has(key) ? null : criterionTurnScore(key, signals),
        ])) as Record<CriterionKey, number | null>;
        return {
            turn_id:            turn.turn_id,
            clip_id:            turn.clip.clip_id,
            aggression_level:   turn.clip.aggression_level,
            escalation_score:   turn.student_response.escalation_score,
            direction:          turnDirection(turn, history[i + 1]),
            actor_transcript:   turn.clip.transcript,
            student_transcript: turn.student_transcript,
            signals,
            criterion_scores,
        };
    });

    const criteria: CriterionResult[] = CRITERION_KEYS.map(key => {
        const turn_scores = turns.map(t => t.criterion_scores[key]);
        const present = turn_scores.filter((s): s is number => s !== null);
        const score = present.length
            ? Math.round(present.reduce((a, b) => a + b, 0) / present.length)
            : null;
        return { key, score, grade: score === null ? null : gradeFor(score), turn_scores };
    });

    return {
        session_id:  sessionId,
        scenario_id: scenarioId,
        language,
        criteria,
        turns,
        outcome: computeOutcome(history),
    };
}

function clamp(v: number, lo: number, hi: number): number {
    return Math.min(hi, Math.max(lo, v));
}
