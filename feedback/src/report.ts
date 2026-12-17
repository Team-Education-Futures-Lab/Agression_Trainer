import type {
    CriterionKey,
    CriterionResult,
    Feedback,
    FeedbackReport,
    FeedbackRequest,
    SessionResults,
    SignalVerdict,
    TurnResult,
} from "@ar-training/shared";

// ─── Results report ──────────────────────────────────────────────────────────
//
// The texts for the results pages (docs/results_feedback.md):
//   - per skill:  why it got its score, plus tips
//   - per turn:   a verdict, why the conversation went this way, what was better
//   - final:      the overall verdict
//
// The LLM writes these in "The Company" voice from the deterministic results.
// This module parses its output and fills anything missing or broken with
// texts built from the signals (the template report), so the results pages
// always have content. The stub generator uses the template report directly.
// ─────────────────────────────────────────────────────────────────────────────

export const CRITERION_KEYS: CriterionKey[] = ["tone_of_voice", "words", "body_language", "attention"];

type Lang = "nl" | "en";

function lang(code: string): Lang {
    return code.toLowerCase().startsWith("nl") ? "nl" : "en";
}

/** Plain-language names of the evaluation signals. */
export const SIGNAL_LABELS: Record<Lang, Record<string, string>> = {
    en: {
        calm_voice:          "calm voice",
        raised_voice:        "raised voice",
        measured_pace:       "calm speaking pace",
        fast_speech:         "speaking fast",
        appropriate_silence: "well-timed pauses",
        long_silence:        "long silences",
        empathy_phrase:      "acknowledging the emotion",
        open_question:       "asking an open question",
        validation:          "recognising their point of view",
        no_empathy:          "no acknowledgement of the emotion",
        positive_tone:       "friendly wording",
        negative_tone:       "negative wording",
        open_gesture:        "open hands",
        closed_gesture:      "closed hands",
        open_posture:        "facing the person",
        turning_away:        "turning away",
        active_listening:    "nodding (active listening)",
    },
    nl: {
        calm_voice:          "rustige stem",
        raised_voice:        "verheffen van de stem",
        measured_pace:       "rustig spreektempo",
        fast_speech:         "snel praten",
        appropriate_silence: "goed getimede pauzes",
        long_silence:        "lange stiltes",
        empathy_phrase:      "benoemen van de emotie",
        open_question:       "stellen van een open vraag",
        validation:          "erkennen van hun standpunt",
        no_empathy:          "geen erkenning van de emotie",
        positive_tone:       "vriendelijke woordkeus",
        negative_tone:       "negatieve woordkeus",
        open_gesture:        "open handen",
        closed_gesture:      "gesloten handen",
        open_posture:        "naar de persoon toe gekeerd",
        turning_away:        "wegdraaien",
        active_listening:    "knikken (actief luisteren)",
    },
};

export const CRITERION_LABELS: Record<Lang, Record<CriterionKey, string>> = {
    en: { tone_of_voice: "Tone of Voice", words: "Words", body_language: "Body Language", attention: "Attention" },
    nl: { tone_of_voice: "Stem", words: "Woorden", body_language: "Lichaamstaal", attention: "Aandacht" },
};

/** One standing tip per skill, used when the skill needs work. */
const CRITERION_TIPS: Record<Lang, Record<CriterionKey, string>> = {
    en: {
        tone_of_voice: "Keep your voice low and steady and slow down, especially when they get louder.",
        words:         "Name the emotion you see (\"I can see this makes you angry\") and ask an open question.",
        body_language: "Keep your hands visible and open, and avoid fast or sharp movements.",
        attention:     "Keep facing the person and show that you are listening, for example by nodding.",
    },
    nl: {
        tone_of_voice: "Houd je stem laag en rustig en vertraag, juist als de ander harder gaat praten.",
        words:         "Benoem de emotie die je ziet (\"Ik zie dat je hier boos over bent\") en stel een open vraag.",
        body_language: "Houd je handen zichtbaar en open, en vermijd snelle of scherpe bewegingen.",
        attention:     "Blijf naar de persoon toe gekeerd en laat zien dat je luistert, bijvoorbeeld door te knikken.",
    },
};

const T = {
    en: {
        noData:       (c: string) => `${c}: NO DATA. The Company could not measure this skill during your attempt.`,
        score:        (c: string, s: number, g: string) => `${c}: ${s}/10, ${g}.`,
        helped:       (l: string) => `In your favour: ${l}.`,
        hurt:         (l: string) => `Against you: ${l}.`,
        commend:      "The Company commends your efforts.",
        advise:       (tip: string) => `The Company advises: ${tip}`,
        dir:          { escalated: "the situation ESCALATED", "de-escalated": "the situation DE-ESCALATED", held: "the situation HELD" },
        verdict:      (n: number, d: string) => `Turn ${n}: ${d}.`,
        decisive:     (l: string) => `Decisive: ${l}.`,
        nothing:      "The Company registered no clear signals in this response.",
        noSpeech:     "The Company registered no speech in this response.",
        better:       (l: string) => `Next time, show: ${l}.`,
        keepItUp:     "Keep this approach. The Company has no corrections.",
        outcomeGood:  (s: number) => `You have SUCCESSFULLY de-escalated the hostile encounter. Overall effectiveness: ${s}/10.`,
        outcomeBad:   (s: number) => `The hostile encounter ESCALATED under your watch. Overall effectiveness: ${s}/10.`,
        strongest:    (c: string) => `Your strongest skill: ${c}.`,
        weakest:      (c: string) => `Requires attention: ${c}.`,
        reviewTurns:  "Review each turn to see what made the situation rise or fall.",
        signOffGood:  "GOOD JOB!",
        signOffBad:   "GOOD LUCK NEXT TIME!",
        join:         " and ",
    },
    nl: {
        noData:       (c: string) => `${c}: GEEN DATA. Het Bedrijf kon deze vaardigheid tijdens je poging niet meten.`,
        score:        (c: string, s: number, g: string) => `${c}: ${s}/10, ${g}.`,
        helped:       (l: string) => `In je voordeel: ${l}.`,
        hurt:         (l: string) => `In je nadeel: ${l}.`,
        commend:      "Het Bedrijf prijst je inzet.",
        advise:       (tip: string) => `Het Bedrijf adviseert: ${tip}`,
        dir:          { escalated: "de situatie ESCALEERDE", "de-escalated": "de situatie DE-ESCALEERDE", held: "de situatie BLEEF GELIJK" },
        verdict:      (n: number, d: string) => `Beurt ${n}: ${d}.`,
        decisive:     (l: string) => `Doorslaggevend: ${l}.`,
        nothing:      "Het Bedrijf registreerde geen duidelijke signalen in deze reactie.",
        noSpeech:     "Het Bedrijf registreerde geen spraak in deze reactie.",
        better:       (l: string) => `Laat de volgende keer zien: ${l}.`,
        keepItUp:     "Houd deze aanpak vast. Het Bedrijf heeft geen correcties.",
        outcomeGood:  (s: number) => `Je hebt de vijandige situatie SUCCESVOL gede-escaleerd. Totale effectiviteit: ${s}/10.`,
        outcomeBad:   (s: number) => `De vijandige situatie ESCALEERDE onder jouw toezicht. Totale effectiviteit: ${s}/10.`,
        strongest:    (c: string) => `Je sterkste vaardigheid: ${c}.`,
        weakest:      (c: string) => `Vraagt aandacht: ${c}.`,
        reviewTurns:  "Bekijk elke beurt om te zien waardoor de situatie opliep of afnam.",
        signOffGood:  "GOED GEDAAN!",
        signOffBad:   "SUCCES DE VOLGENDE KEER!",
        join:         " en ",
    },
};

/** The final verdict's last line, by outcome. */
export const SIGNOFFS: Record<Lang, { good: string; bad: string }> = {
    en: { good: T.en.signOffGood, bad: T.en.signOffBad },
    nl: { good: T.nl.signOffGood, bad: T.nl.signOffBad },
};

/** Polarity of each signal: does it count for (+1) or against (−1) the trainee? */
const POSITIVE_SIGNALS = new Set([
    "calm_voice", "measured_pace", "appropriate_silence", "empathy_phrase", "open_question",
    "validation", "positive_tone", "open_gesture", "open_posture", "active_listening",
]);
const NEGATIVE_SIGNALS = new Set([
    "raised_voice", "fast_speech", "long_silence", "no_empathy", "negative_tone", "closed_gesture", "turning_away",
]);

const CRITERION_SIGNALS: Record<CriterionKey, string[]> = {
    tone_of_voice: ["calm_voice", "measured_pace", "appropriate_silence", "raised_voice", "fast_speech", "long_silence"],
    words:         ["empathy_phrase", "open_question", "validation", "positive_tone", "no_empathy", "negative_tone"],
    body_language: ["open_gesture", "closed_gesture"],
    attention:     ["open_posture", "active_listening", "turning_away"],
};

function label(l: Lang, signal: string): string {
    return SIGNAL_LABELS[l][signal] ?? signal.replace(/_/g, " ");
}

function list(l: Lang, signals: string[]): string {
    const labels = [...new Set(signals)].map(s => label(l, s));
    if (labels.length <= 1) return labels.join("");
    return `${labels.slice(0, -1).join(", ")}${T[l].join}${labels[labels.length - 1]}`;
}

/** What helped and what hurt in one turn, heaviest first; critical failures lead. */
export function turnSignals(signals: SignalVerdict[]): { helped: string[]; hurt: string[]; missed: string[] } {
    const byWeight = [...signals].sort((a, b) => Number(b.critical) - Number(a.critical) || b.weight - a.weight);
    return {
        helped: byWeight.filter(v => v.detected && POSITIVE_SIGNALS.has(v.signal)).map(v => v.signal),
        hurt:   byWeight.filter(v => v.detected && NEGATIVE_SIGNALS.has(v.signal)).map(v => v.signal),
        missed: byWeight.filter(v => !v.detected && v.side === "de" && POSITIVE_SIGNALS.has(v.signal)).map(v => v.signal),
    };
}

// ─── Template report ─────────────────────────────────────────────────────────

function templateCriterion(l: Lang, c: CriterionResult, turns: TurnResult[]): string[] {
    const name = CRITERION_LABELS[l][c.key];
    if (c.score === null || c.grade === null) return [T[l].noData(name)];
    const relevant = new Set(CRITERION_SIGNALS[c.key]);
    const helped: string[] = [], hurt: string[] = [];
    turns.forEach((t, i) => {
        if (c.turn_scores[i] === null) return;
        const s = turnSignals(t.signals.filter(v => relevant.has(v.signal)));
        helped.push(...s.helped);
        hurt.push(...s.hurt);
    });
    const out = [T[l].score(name, c.score, c.grade)];
    if (helped.length) out.push(T[l].helped(list(l, helped)));
    if (hurt.length) out.push(T[l].hurt(list(l, hurt)));
    out.push(c.grade === "GOOD" ? T[l].commend : T[l].advise(CRITERION_TIPS[l][c.key]));
    return out;
}

function templateTurn(l: Lang, t: TurnResult, idealResponse: string | null): FeedbackReport["turns"][number] {
    const s = turnSignals(t.signals);
    const parts: string[] = [];
    if (!t.student_transcript.trim()) parts.push(T[l].noSpeech);
    // Escalated turns: what hurt is decisive. Otherwise: what helped.
    const decisive = t.direction === "escalated" ? (s.hurt.length ? s.hurt : s.missed) : s.helped;
    const other    = t.direction === "escalated" ? s.helped : s.hurt;
    if (decisive.length) parts.push(T[l].decisive(list(l, decisive.slice(0, 3))));
    if (other.length) parts.push(t.direction === "escalated" ? T[l].helped(list(l, other.slice(0, 3))) : T[l].hurt(list(l, other.slice(0, 3))));
    if (!parts.length) parts.push(T[l].nothing);
    const better = idealResponse?.trim()
        || (s.missed.length ? T[l].better(list(l, s.missed.slice(0, 3))) : T[l].keepItUp);
    return {
        turn_id: t.turn_id,
        verdict: T[l].verdict(t.turn_id, T[l].dir[t.direction]),
        why:     parts.join(" "),
        better,
    };
}

function templateFinal(l: Lang, r: SessionResults): string[] {
    const good = r.outcome.result === "de-escalated";
    const out = [good ? T[l].outcomeGood(r.outcome.score) : T[l].outcomeBad(r.outcome.score)];
    const scored = r.criteria.filter((c): c is CriterionResult & { score: number } => c.score !== null);
    if (scored.length) {
        const best  = scored.reduce((a, b) => (b.score > a.score ? b : a));
        const worst = scored.reduce((a, b) => (b.score < a.score ? b : a));
        out.push(T[l].strongest(`${CRITERION_LABELS[l][best.key]} (${best.score}/10)`));
        if (worst.key !== best.key && worst.score < 7) {
            out.push(T[l].weakest(`${CRITERION_LABELS[l][worst.key]} (${worst.score}/10)`));
        }
    }
    out.push(T[l].reviewTurns);
    out.push(good ? T[l].signOffGood : T[l].signOffBad);
    return out;
}

/** The report built from the signals alone: the fallback when the LLM fails. */
export function templateReport(req: FeedbackRequest): FeedbackReport {
    const r = req.results;
    if (!r) return { criteria: [], turns: [], final: [], source: "template" };
    const l = lang(req.language);
    const ideal = new Map(req.history.map(t => [t.turn_id, t.clip.ideal_response]));
    return {
        criteria: r.criteria.map(c => ({ key: c.key, paragraphs: templateCriterion(l, c, r.turns) })),
        turns:    r.turns.map(t => templateTurn(l, t, ideal.get(t.turn_id) ?? null)),
        final:    templateFinal(l, r),
        source:   "template",
    };
}

// ─── Parsing the LLM output ──────────────────────────────────────────────────

const isStr = (v: unknown): v is string => typeof v === "string" && v.trim().length > 0;
const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter(isStr).map(s => s.trim()) : []);

/**
 * Merges the LLM's report with the template report: every skill and every
 * turn gets the LLM's text when it gave a usable one, the template's text
 * otherwise. source is "llm" when at least the final verdict came from the LLM.
 */
export function mergeReport(raw: unknown, req: FeedbackRequest): FeedbackReport {
    const fallback = templateReport(req);
    const obj = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;

    const llmCriteria = new Map<string, string[]>();
    for (const c of Array.isArray(obj["criteria"]) ? obj["criteria"] : []) {
        const e = (c ?? {}) as Record<string, unknown>;
        const paras = strings(e["paragraphs"]);
        if (isStr(e["key"]) && paras.length) llmCriteria.set(e["key"], paras);
    }
    const llmTurns = new Map<number, { verdict: string; why: string; better: string }>();
    for (const t of Array.isArray(obj["turns"]) ? obj["turns"] : []) {
        const e = (t ?? {}) as Record<string, unknown>;
        const id = Number(e["turn_id"]);
        if (Number.isFinite(id) && isStr(e["verdict"]) && isStr(e["why"]) && isStr(e["better"])) {
            llmTurns.set(id, { verdict: e["verdict"].trim(), why: e["why"].trim(), better: e["better"].trim() });
        }
    }
    const final = strings(obj["final"]);

    return {
        criteria: fallback.criteria.map(c => ({ key: c.key, paragraphs: llmCriteria.get(c.key) ?? c.paragraphs })),
        turns:    fallback.turns.map(t => ({ turn_id: t.turn_id, ...(llmTurns.get(t.turn_id) ?? t) })),
        final:    final.length ? final : fallback.final,
        source:   final.length ? "llm" : "template",
    };
}

/** low / medium / high escalation risk, from the outcome score. */
export function severityFor(req: FeedbackRequest): Feedback["severity"] {
    const score = req.results?.outcome.score;
    if (score === undefined) return "medium";
    return score >= 7 ? "low" : score >= 5 ? "medium" : "high";
}

/**
 * The complete Feedback from the generator's raw text. The text is expected
 * to be the report as JSON; anything else falls back to the template report
 * (and, when it is not JSON at all, the text itself becomes `advice`).
 * `advice` and `highlights` (debug page) are derived from the report.
 */
export function assembleFeedback(req: FeedbackRequest, rawText: string): Feedback {
    const cleaned = rawText.replace(/```json|```/g, "").trim();
    let parsed: unknown = null;
    try { parsed = JSON.parse(cleaned); } catch { /* not JSON: template report */ }

    const report = mergeReport(parsed, req);
    const advice = parsed === null && cleaned
        ? cleaned
        : [
            ...report.turns.map(t => `${t.verdict} ${t.why} ${t.better}`),
            ...report.criteria.map(c => c.paragraphs.join(" ")),
            report.final.join(" "),
        ].filter(Boolean).join("\n\n");

    return {
        session_id: req.session_id,
        advice,
        severity:   severityFor(req),
        highlights: report.turns.map(t => `${t.verdict} ${t.why}`),
        report,
    };
}
