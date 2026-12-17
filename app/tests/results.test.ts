import { describe, it, expect } from "vitest";
import type { AggressionLevel, ConversationTurn, SignalVerdict } from "@ar-training/shared";
import { computeOutcome, computeResults, criterionTurnScore, gradeFor } from "../src/results.js";

// ─── Helpers ──────────────────────────────────────────────────────────────────

function v(signal: string, detected: boolean, weight = 1, side: SignalVerdict["side"] = "de", critical = false): SignalVerdict {
    return { signal, detected, weight, side, critical };
}

function makeTurn(
    turn_id: number,
    opts: {
        level?: AggressionLevel;
        score?: number;
        signals?: SignalVerdict[];
        transcript?: string;
        openGestureRatio?: number | null;
        notable?: string[];
    } = {},
): ConversationTurn {
    return {
        turn_id,
        clip: {
            clip_id:                  `clip_${turn_id}`,
            scenario_id:              "scenario_01",
            transcript:               "Actor line",
            notable_features:         [],
            clip_learning_objectives: [],
            ideal_response:           null,
            response_warnings:        [],
            aggression_level:         opts.level ?? 2,
        },
        student_response: {
            window_id:        `s:${turn_id}`,
            session_id:       "s",
            escalation_score: opts.score ?? 0,
            dominant_emotion: "neutral",
            confidence:       1,
            signal_summary: {
                vocal_tension:      0.5,
                speech_pace:        3,
                gesture_activity:   0.3,
                open_gesture_ratio: opts.openGestureRatio === undefined ? 0.6 : opts.openGestureRatio,
                head_nod_frequency: 0.4,
                facing_ratio:       0.8,
                silence_ratio:      0.2,
                lexical_markers:    [],
                response_tone:      "neutral",
                notable_signals:    opts.notable ?? [],
            },
            signal_breakdown: opts.signals ?? [],
        },
        student_transcript: opts.transcript ?? "Ik begrijp dat u boos bent.",
    };
}

// ─── criterionTurnScore ───────────────────────────────────────────────────────

describe("criterionTurnScore", () => {
    it("scores 10 when every positive rubric signal is shown and no negative one", () => {
        const s = [v("calm_voice", true, 0.9), v("measured_pace", true, 0.6), v("raised_voice", false, 1, "esc")];
        expect(criterionTurnScore("tone_of_voice", s)).toBe(10);
    });

    it("scores 0 when every negative rubric signal is shown and no positive one", () => {
        const s = [v("calm_voice", false, 0.9), v("raised_voice", true, 1, "esc"), v("fast_speech", true, 0.7, "esc")];
        expect(criterionTurnScore("tone_of_voice", s)).toBe(0);
    });

    it("scores 5 (neutral) when rubric signals exist but none were shown", () => {
        const s = [v("calm_voice", false, 0.9), v("raised_voice", false, 1, "esc")];
        expect(criterionTurnScore("tone_of_voice", s)).toBe(5);
    });

    it("gives detected signals outside the rubric the default weight", () => {
        // no_empathy (not in rubric, 0.5) against empathy_phrase (1.0) and open_question (0.8) in the rubric:
        // net −0.5 over a negative total of 0.5 → 0
        const s = [v("empathy_phrase", false, 1), v("open_question", false, 0.8), v("no_empathy", true, 0, "none")];
        expect(criterionTurnScore("words", s)).toBe(0);
    });

    it("weighs partial evidence: half the positive weight scores 7–8", () => {
        const s = [v("empathy_phrase", true, 1), v("open_question", false, 1)];
        expect(criterionTurnScore("words", s)).toBe(8); // 5 + 5 × 0.5 = 7.5 → 8
    });

    it("returns null when no signal of the skill is in the rubric or detected", () => {
        expect(criterionTurnScore("body_language", [v("calm_voice", true)])).toBeNull();
        expect(criterionTurnScore("body_language", [v("open_gesture", false, 0, "none")])).toBeNull();
    });

    it("ignores signals that belong to another skill", () => {
        const s = [v("open_posture", true, 1), v("raised_voice", true, 1, "esc")];
        expect(criterionTurnScore("attention", s)).toBe(10);
    });
});

describe("gradeFor", () => {
    it("maps scores to grades", () => {
        expect(gradeFor(10)).toBe("GOOD");
        expect(gradeFor(7)).toBe("GOOD");
        expect(gradeFor(6)).toBe("SATISFACTORY");
        expect(gradeFor(5)).toBe("SATISFACTORY");
        expect(gradeFor(4)).toBe("UNSATISFACTORY");
    });
});

// ─── computeOutcome ───────────────────────────────────────────────────────────

describe("computeOutcome", () => {
    it("is de-escalated when the last clip is calmer than the first", () => {
        const o = computeOutcome([makeTurn(1, { level: 3, score: 0.5 }), makeTurn(2, { level: 1, score: 0.5 })]);
        expect(o.result).toBe("de-escalated");
        expect(o.start_level).toBe(3);
        expect(o.end_level).toBe(1);
    });

    it("is escalated when the last clip is more aggressive than the first", () => {
        const o = computeOutcome([makeTurn(1, { level: 1, score: -0.5 }), makeTurn(2, { level: 3, score: -0.5 })]);
        expect(o.result).toBe("escalated");
    });

    it("lets the average score decide when start and end levels are equal", () => {
        expect(computeOutcome([makeTurn(1, { level: 2, score: -0.4 }), makeTurn(2, { level: 2, score: 0.2 })]).result)
            .toBe("de-escalated");
        expect(computeOutcome([makeTurn(1, { level: 2, score: 0.4 }), makeTurn(2, { level: 2, score: -0.2 })]).result)
            .toBe("escalated");
    });

    it("scores (1 − average) × 5, clamped to 0–10", () => {
        expect(computeOutcome([makeTurn(1, { score: -1 })]).score).toBe(10);
        expect(computeOutcome([makeTurn(1, { score: 0 })]).score).toBe(5);
        expect(computeOutcome([makeTurn(1, { score: 1 })]).score).toBe(0);
        expect(computeOutcome([makeTurn(1, { score: -0.2 }), makeTurn(2, { score: -0.6 })]).score).toBe(7); // avg −0.4 → 7
    });
});

// ─── computeResults ───────────────────────────────────────────────────────────

describe("computeResults", () => {
    it("returns null for an empty history", () => {
        expect(computeResults("s", "sc", "nl", [])).toBeNull();
    });

    it("averages each skill over the turns with data, and grades it", () => {
        const r = computeResults("s", "sc", "nl", [
            makeTurn(1, { signals: [v("calm_voice", true), v("raised_voice", false, 1, "esc")] }),  // tone 10
            makeTurn(2, { signals: [v("calm_voice", false), v("raised_voice", true, 1, "esc")] }),  // tone 0
            makeTurn(3, { signals: [v("calm_voice", true), v("raised_voice", false, 1, "esc")] }),  // tone 10
        ])!;
        const tone = r.criteria.find(c => c.key === "tone_of_voice")!;
        expect(tone.turn_scores).toEqual([10, 0, 10]);
        expect(tone.score).toBe(7); // 6.67 → 7
        expect(tone.grade).toBe("GOOD");
        expect(r.criteria.map(c => c.key)).toEqual(["tone_of_voice", "words", "body_language", "attention"]);
    });

    it("shows NO DATA (null) for a skill no turn could measure", () => {
        const r = computeResults("s", "sc", "nl", [
            makeTurn(1, { openGestureRatio: null, signals: [v("open_gesture", false, 0.5)] }),
            makeTurn(2, { openGestureRatio: null, signals: [v("closed_gesture", true, 0.5, "esc")] }),
        ])!;
        const body = r.criteria.find(c => c.key === "body_language")!;
        expect(body.score).toBeNull();
        expect(body.grade).toBeNull();
        expect(body.turn_scores).toEqual([null, null]);
    });

    it("leaves voice and words out of a turn without speech", () => {
        const r = computeResults("s", "sc", "nl", [
            makeTurn(1, { transcript: "  ", signals: [v("calm_voice", true), v("no_empathy", true, 0, "none"), v("open_posture", true)] }),
        ])!;
        expect(r.turns[0]!.criterion_scores.tone_of_voice).toBeNull();
        expect(r.turns[0]!.criterion_scores.words).toBeNull();
        expect(r.turns[0]!.criterion_scores.attention).toBe(10);
    });

    it("leaves every skill out of a turn whose evaluation failed", () => {
        const r = computeResults("s", "sc", "nl", [
            makeTurn(1, { notable: ["no_data"], signals: [v("calm_voice", true)] }),
        ])!;
        expect(Object.values(r.turns[0]!.criterion_scores).every(s => s === null)).toBe(true);
    });

    it("sets each turn's direction from the next clip's level, and the last from its score", () => {
        const r = computeResults("s", "sc", "nl", [
            makeTurn(1, { level: 2 }),
            makeTurn(2, { level: 3 }),
            makeTurn(3, { level: 3 }),
            makeTurn(4, { level: 1, score: -0.5 }),
        ])!;
        expect(r.turns.map(t => t.direction)).toEqual(["escalated", "held", "de-escalated", "de-escalated"]);
    });

    it("handles any number of turns and keeps the turn context", () => {
        const history = Array.from({ length: 7 }, (_, i) => makeTurn(i + 1, { score: 0.1 * i }));
        const r = computeResults("s", "sc", "en", history)!;
        expect(r.turns).toHaveLength(7);
        expect(r.criteria[0]!.turn_scores).toHaveLength(7);
        expect(r.turns[3]!.actor_transcript).toBe("Actor line");
        expect(r.turns[3]!.student_transcript).toBe("Ik begrijp dat u boos bent.");
        expect(r.language).toBe("en");
    });
});
