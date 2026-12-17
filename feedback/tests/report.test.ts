import { describe, it, expect } from "vitest";
import type { FeedbackRequest, SessionResults, SignalVerdict, TurnResult } from "@ar-training/shared";
import { assembleFeedback, mergeReport, severityFor, templateReport, turnSignals } from "../src/report.js";

// ─── Fixtures ─────────────────────────────────────────────────────────────────

function v(signal: string, detected: boolean, weight = 1, side: SignalVerdict["side"] = "de", critical = false): SignalVerdict {
    return { signal, detected, weight, side, critical };
}

function makeTurn(turn_id: number, direction: TurnResult["direction"], signals: SignalVerdict[], transcript = "Ik begrijp je."): TurnResult {
    return {
        turn_id,
        clip_id:            `clip_${turn_id}`,
        aggression_level:   2,
        escalation_score:   direction === "escalated" ? 0.5 : -0.5,
        direction,
        actor_transcript:   "Dit is niet eerlijk!",
        student_transcript: transcript,
        signals,
        criterion_scores:   { tone_of_voice: 5, words: 5, body_language: null, attention: 5 },
    };
}

function makeResults(score = 7, result: "de-escalated" | "escalated" = "de-escalated"): SessionResults {
    return {
        session_id:  "s1",
        scenario_id: "scenario_01",
        language:    "nl",
        criteria: [
            { key: "tone_of_voice", score: 8,    grade: "GOOD",           turn_scores: [10, 6] },
            { key: "words",         score: 4,    grade: "UNSATISFACTORY", turn_scores: [3, 5] },
            { key: "body_language", score: null, grade: null,             turn_scores: [null, null] },
            { key: "attention",     score: 6,    grade: "SATISFACTORY",   turn_scores: [6, 6] },
        ],
        turns: [
            makeTurn(1, "escalated", [
                v("calm_voice", true, 0.9),
                v("raised_voice", true, 1, "esc", true),
                v("no_empathy", true, 0, "none"),
                v("empathy_phrase", false, 1),
            ]),
            makeTurn(2, "de-escalated", [v("calm_voice", true, 0.9), v("open_question", true, 0.8)]),
        ],
        outcome: { result, score, start_level: 3, end_level: 1, average_escalation_score: 0 },
    };
}

function makeRequest(language = "nl", results: SessionResults | null = makeResults()): FeedbackRequest {
    return {
        session_id:  "s1",
        scenario_id: "scenario_01",
        language,
        history: [1, 2].map(turn_id => ({
            turn_id,
            clip: {
                clip_id: `clip_${turn_id}`, scenario_id: "scenario_01", transcript: "Dit is niet eerlijk!",
                notable_features: [], clip_learning_objectives: [], response_warnings: [], aggression_level: 2,
                ideal_response: turn_id === 1 ? "Erken de frustratie en stel een open vraag." : null,
            },
            student_response: {
                window_id: `s1:${turn_id}`, session_id: "s1", escalation_score: 0, dominant_emotion: "neutral", confidence: 1,
                signal_summary: {
                    vocal_tension: 0.5, speech_pace: 3, gesture_activity: 0.3, open_gesture_ratio: null, head_nod_frequency: 0.4,
                    facing_ratio: 0.8, silence_ratio: 0.2, lexical_markers: [], response_tone: "neutral", notable_signals: [],
                },
                signal_breakdown: [],
            },
            student_transcript: "Ik begrijp je.",
        })),
        ...(results ? { results } : {}),
    };
}

// ─── turnSignals ──────────────────────────────────────────────────────────────

describe("turnSignals", () => {
    it("splits signals into helped, hurt and missed, critical failures first", () => {
        const s = turnSignals([
            v("calm_voice", true, 0.9),
            v("no_empathy", true, 0, "none"),
            v("raised_voice", true, 0.5, "esc", true),
            v("empathy_phrase", false, 1),
            v("fast_speech", false, 0.7, "esc"),
        ]);
        expect(s.helped).toEqual(["calm_voice"]);
        expect(s.hurt).toEqual(["raised_voice", "no_empathy"]);
        expect(s.missed).toEqual(["empathy_phrase"]);
    });
});

// ─── Template report ──────────────────────────────────────────────────────────

describe("templateReport", () => {
    it("has one entry per skill and per turn, in the scenario language", () => {
        const r = templateReport(makeRequest());
        expect(r.source).toBe("template");
        expect(r.criteria.map(c => c.key)).toEqual(["tone_of_voice", "words", "body_language", "attention"]);
        expect(r.turns.map(t => t.turn_id)).toEqual([1, 2]);
        expect(r.turns[0]!.verdict).toContain("Beurt 1");
        expect(r.turns[0]!.verdict).toContain("ESCALEERDE");
        expect(r.final[0]).toContain("SUCCESVOL");
    });

    it("names the critical failure as decisive for an escalated turn", () => {
        const t = templateReport(makeRequest("en")).turns[0]!;
        expect(t.why).toMatch(/^Decisive: raised voice/);
        expect(t.why).toContain("In your favour: calm voice");
    });

    it("uses the clip's ideal response as 'better', or the missed signals without one", () => {
        const r = templateReport(makeRequest("en"));
        expect(r.turns[0]!.better).toBe("Erken de frustratie en stel een open vraag.");
        expect(r.turns[1]!.better).toContain("The Company has no corrections");
    });

    it("says NO DATA for a skill that could not be measured", () => {
        const body = templateReport(makeRequest("en")).criteria.find(c => c.key === "body_language")!;
        expect(body.paragraphs[0]).toContain("NO DATA");
    });

    it("commends a GOOD skill and advises on a weak one", () => {
        const r = templateReport(makeRequest("en"));
        expect(r.criteria.find(c => c.key === "tone_of_voice")!.paragraphs.join(" ")).toContain("commends");
        expect(r.criteria.find(c => c.key === "words")!.paragraphs.join(" ")).toContain("The Company advises");
    });

    it("is empty without results", () => {
        const r = templateReport(makeRequest("nl", null));
        expect(r).toEqual({ criteria: [], turns: [], final: [], source: "template" });
    });
});

// ─── Merging the LLM output ───────────────────────────────────────────────────

describe("mergeReport", () => {
    it("takes the LLM's texts where they are usable and the template's elsewhere", () => {
        const r = mergeReport({
            criteria: [{ key: "words", paragraphs: ["LLM words text."] }, { key: "bogus", paragraphs: ["x"] }],
            turns:    [{ turn_id: 2, verdict: "LLM verdict", why: "LLM why", better: "LLM better" }, { turn_id: 1, verdict: "", why: "x", better: "y" }],
            final:    ["LLM final."],
        }, makeRequest("en"));
        expect(r.source).toBe("llm");
        expect(r.criteria.map(c => c.key)).toEqual(["tone_of_voice", "words", "body_language", "attention"]);
        expect(r.criteria[1]!.paragraphs).toEqual(["LLM words text."]);
        expect(r.criteria[0]!.paragraphs[0]).toContain("Tone of Voice: 8/10");
        expect(r.turns[1]).toEqual({ turn_id: 2, verdict: "LLM verdict", why: "LLM why", better: "LLM better" });
        expect(r.turns[0]!.verdict).toContain("Turn 1");   // empty verdict → template
        expect(r.final).toEqual(["LLM final."]);
    });

    it("falls back to the template completely for garbage", () => {
        expect(mergeReport("nonsense", makeRequest()).source).toBe("template");
        expect(mergeReport(null, makeRequest()).turns).toHaveLength(2);
    });
});

// ─── assembleFeedback ─────────────────────────────────────────────────────────

describe("assembleFeedback", () => {
    it("parses the LLM's JSON (also inside a code fence) and derives advice and highlights", () => {
        const raw = "```json\n" + JSON.stringify({ criteria: [], turns: [], final: ["Klaar."] }) + "\n```";
        const f = assembleFeedback(makeRequest(), raw);
        expect(f.report.source).toBe("llm");
        expect(f.report.final).toEqual(["Klaar."]);
        expect(f.highlights).toHaveLength(2);
        expect(f.advice).toContain("Klaar.");
    });

    it("keeps non-JSON text as advice, with the template report", () => {
        const f = assembleFeedback(makeRequest(), "Gewone tekst.");
        expect(f.advice).toBe("Gewone tekst.");
        expect(f.report.source).toBe("template");
        expect(f.report.turns).toHaveLength(2);
    });
});

describe("severityFor", () => {
    it("follows the outcome score", () => {
        expect(severityFor(makeRequest("nl", makeResults(8)))).toBe("low");
        expect(severityFor(makeRequest("nl", makeResults(5)))).toBe("medium");
        expect(severityFor(makeRequest("nl", makeResults(2, "escalated")))).toBe("high");
        expect(severityFor(makeRequest("nl", null))).toBe("medium");
    });
});
