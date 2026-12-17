import type { FeedbackRequest, Feedback } from "@ar-training/shared";
import type { FeedbackGeneratorInterface } from "./interfaces.js";
import type { FeedbackConfig } from "./config.js";
import { assembleFeedback, CRITERION_LABELS, SIGNOFFS, turnSignals } from "./report.js";

// ─── OllamaFeedbackGenerator ─────────────────────────────────────────────────
//
// Production implementation. Formats the session's results and history into a
// prompt, calls Ollama's streaming generate endpoint, and assembles a Feedback
// object from the complete generated text.
//
// The LLM writes only the texts of the results report (per skill, per turn,
// final verdict) as JSON, constrained by a JSON schema. Scores come from the
// App container's deterministic results; anything the LLM leaves out or gets
// wrong is filled from the template report (report.ts).
//
// The system prompt is generic — it describes the tool's purpose and output
// format without assuming any specific professional role. Per-scenario context
// is injected through the user prompt via coaching_context, learning_objectives,
// target_audience, and the per-clip ideal_response / response_warnings fields.
// This allows the same Feedback container to serve scenarios across different
// professions without code changes.
// ─────────────────────────────────────────────────────────────────────────────

const FALLBACK_COACHING_CONTEXT =
    "De student oefent het de-escaleren van een agressieve of boze persoon in een professionele context.";

interface OllamaRequest {
    model:  string;
    prompt: string;
    stream: boolean;
    system: string;
    /** Reasoning phase on/off for thinking-capable models — see OLLAMA_THINK. */
    think:  boolean;
    /** JSON schema the answer must follow (Ollama structured outputs). */
    format: object;
}

/** The shape of the report the LLM must produce. */
const REPORT_SCHEMA = {
    type: "object",
    properties: {
        criteria: {
            type: "array",
            items: {
                type: "object",
                properties: {
                    key:        { type: "string", enum: ["tone_of_voice", "words", "body_language", "attention"] },
                    paragraphs: { type: "array", items: { type: "string" } },
                },
                required: ["key", "paragraphs"],
            },
        },
        turns: {
            type: "array",
            items: {
                type: "object",
                properties: {
                    turn_id: { type: "integer" },
                    verdict: { type: "string" },
                    why:     { type: "string" },
                    better:  { type: "string" },
                },
                required: ["turn_id", "verdict", "why", "better"],
            },
        },
        final: { type: "array", items: { type: "string" } },
    },
    required: ["criteria", "turns", "final"],
};

interface OllamaStreamChunk {
    response: string;
    done:     boolean;
}

export class OllamaFeedbackGenerator implements FeedbackGeneratorInterface {
    private readonly ollamaHost: string;
    private readonly model:      string;
    private readonly timeoutMs:  number;
    private readonly think:      boolean;

    constructor(cfg: FeedbackConfig) {
        this.ollamaHost = cfg.ollamaHost;
        this.model      = cfg.ollamaModel;
        this.timeoutMs  = cfg.ollamaTimeoutMs;
        this.think      = cfg.ollamaThink;
    }

    // ── Public API ────────────────────────────────────────────────────────────

    async generate(req: FeedbackRequest): Promise<Feedback> {
        const tokens: string[] = [];
        for await (const token of this.generateStream(req)) {
            tokens.push(token);
        }
        return assembleFeedback(req, tokens.join(""));
    }

    async *generateStream(req: FeedbackRequest): AsyncGenerator<string> {
        const body: OllamaRequest = {
            model:  this.model,
            prompt: this._buildPrompt(req),
            stream: true,
            system: this._systemPrompt(req.language),
            think:  this.think,
            format: REPORT_SCHEMA,
        };

        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), this.timeoutMs);

        let res: Response;
        try {
            res = await fetch(`${this.ollamaHost}/api/generate`, {
                method:  "POST",
                headers: { "Content-Type": "application/json" },
                body:    JSON.stringify(body),
                signal:  controller.signal,
            });
        } finally {
            clearTimeout(timer);
        }

        if (!res.ok || !res.body) {
            throw new Error(`Ollama returned ${res.status}`);
        }

        const decoder = new TextDecoder();
        let buf = "";

        for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
            buf += decoder.decode(chunk, { stream: true });
            const lines = buf.split("\n");
            buf = lines.pop() ?? "";

            for (const line of lines) {
                const trimmed = line.trim();
                if (!trimmed) continue;
                try {
                    const parsed = JSON.parse(trimmed) as OllamaStreamChunk;
                    if (parsed.response) yield parsed.response;
                    if (parsed.done) return;
                } catch {
                    // Malformed chunk — skip
                }
            }
        }
    }

    // ── Private helpers ───────────────────────────────────────────────────────

    /**
     * System prompt: "The Company" persona and the output format. Generic:
     * role-specific framing comes from the user prompt (coaching_context,
     * learning objectives, per-clip ideal_response / response_warnings).
     */
    private _systemPrompt(language: string): string {
        const lang = language.toLowerCase().startsWith("nl") ? "nl" : "en";
        return (
            `You write the debrief for a de-escalation training tool used in vocational education ` +
            `(healthcare, security, defence). Trainees respond on camera to an aggressive person ` +
            `in a simulated scenario; their response decides whether the situation escalates or calms down.\n` +
            `\n` +
            `VOICE\n` +
            `You are "The Company": the stern, impersonal corporate system of a dystopian console interface. ` +
            `Refer to yourself in the third person ("The Company commends…", "The Company advises…"). ` +
            `Short, clipped sentences. Address the trainee directly. ` +
            `Underneath the persona the content must be real, specific coaching: name what the trainee ` +
            `actually said and did, and give concrete advice. Never mock or humiliate the trainee.\n` +
            `\n` +
            `LANGUAGE\n` +
            `Write every text in the language with code "${language}". ` +
            `In Dutch, The Company is "Het Bedrijf" and addresses the trainee with "je".\n` +
            `\n` +
            `FACTS\n` +
            `The prompt gives the computed results: a 0–10 score and grade per skill, the outcome of the ` +
            `conversation, and per turn the signals that were detected (helped / hurt) or missed. ` +
            `These are facts. Never change, recompute or invent scores, grades or signals. ` +
            `Base each explanation on the signals and on the trainee's words. ` +
            `When a turn has an ideal response or behaviours to avoid, use them as the benchmark. ` +
            `When learning objectives are given, connect your advice to them.\n` +
            `\n` +
            `OUTPUT\n` +
            `Respond with one JSON object, no markdown:\n` +
            `{\n` +
            `  "criteria": [ { "key": "<skill key>", "paragraphs": ["<2–4 short paragraphs>"] } ],\n` +
            `  "turns":    [ { "turn_id": <n>, "verdict": "<one line>", "why": "<1–3 sentences>", "better": "<1–2 sentences>" } ],\n` +
            `  "final":    ["<3–5 short paragraphs>"]\n` +
            `}\n` +
            `- criteria: one entry per skill key in the prompt. Explain the score from the signals, ` +
            `then give one concrete tip. When the skill has NO DATA, say it could not be measured.\n` +
            `- turns: one entry per turn. verdict = one short sentence starting with the turn label, ` +
            `e.g. "${lang === "nl" ? "Beurt 2: de situatie DE-ESCALEERDE." : "Turn 2: the situation DE-ESCALATED."}" ` +
            `why = which of the trainee's words or signals decided that (quote their words when useful). ` +
            `better = what a stronger response would have been, based on the ideal response.\n` +
            `- final: the overall verdict. Start with the outcome, name the strongest skill and the one to ` +
            `work on, and end with exactly "${SIGNOFFS[lang].good}" (outcome de-escalated) or ` +
            `"${SIGNOFFS[lang].bad}" (outcome escalated).\n` +
            `In all texts, call skills by their name (given in the prompt), never by their key, and ` +
            `describe signals in plain words, never with their snake_case names.`
        );
    }

    private _buildPrompt(req: FeedbackRequest): string {
        const context = req.coaching_context?.trim() || FALLBACK_COACHING_CONTEXT;
        const results = req.results;
        const lines: string[] = [`Context: ${context}`];

        if (req.learning_objectives?.length) {
            lines.push(`Learning objectives: ${req.learning_objectives.join(", ")}`);
        }
        if (req.target_audience) {
            lines.push(`Target audience: ${req.target_audience}`);
        }

        if (results) {
            const o = results.outcome;
            lines.push(
                "",
                `OUTCOME: ${o.result.toUpperCase()} (aggression level ${o.start_level} → ${o.end_level}), ` +
                `overall effectiveness ${o.score}/10.`,
                "",
                "SKILLS (key: score, grade):",
            );
            const names = CRITERION_LABELS[req.language.toLowerCase().startsWith("nl") ? "nl" : "en"];
            for (const c of results.criteria) {
                const name = `${c.key} (name: "${names[c.key]}")`;
                lines.push(c.score === null
                    ? `- ${name}: NO DATA`
                    : `- ${name}: ${c.score}/10, ${c.grade}`);
            }
        }

        lines.push("", `TURNS (${req.history.length}):`);
        for (const turn of req.history) {
            const tr = results?.turns.find(t => t.turn_id === turn.turn_id);
            lines.push("", `--- Turn ${turn.turn_id} ---`);
            lines.push(`Actor (aggression level ${turn.clip.aggression_level}): ${turn.clip.transcript}`);
            if (turn.clip.ideal_response) {
                lines.push(`Ideal response: ${turn.clip.ideal_response}`);
            }
            if (turn.clip.response_warnings?.length) {
                lines.push(`Behaviours to avoid: ${turn.clip.response_warnings.join("; ")}`);
            }
            if (turn.clip.clip_learning_objectives?.length) {
                lines.push(`Competencies tested: ${turn.clip.clip_learning_objectives.join(", ")}`);
            }
            lines.push(`Trainee said: ${turn.student_transcript || "(no speech detected)"}`);
            if (tr) {
                const s = turnSignals(tr.signals);
                lines.push(`Result: the situation ${tr.direction.toUpperCase()} (escalation score ${tr.escalation_score.toFixed(2)}).`);
                const crit = tr.signals.filter(v => v.detected && v.critical).map(v => v.signal);
                if (crit.length) lines.push(`Critical failures: ${crit.join(", ")}`);
                lines.push(`Helped: ${s.helped.join(", ") || "none"}`);
                lines.push(`Hurt: ${s.hurt.join(", ") || "none"}`);
                if (s.missed.length) lines.push(`Missed (expected but not shown): ${s.missed.join(", ")}`);
            } else {
                lines.push(`Escalation score: ${turn.student_response.escalation_score.toFixed(2)}`);
            }
        }

        lines.push("", "Write the debrief as the JSON object described.");
        return lines.join("\n");
    }
}
