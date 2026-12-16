// =============================================================================
// scenarioRoutes — Fastify plugin for scenario management and voice clips.
//
// Public:
//   GET    /audio/:file                the voice clip (played by the demo)
//   GET    /scenarios/:id/clips        clip list (tooling)
// Admin (JWT with role admin, or the legacy ADMIN_API_KEY):
//   GET    /scenarios                  overview
//   GET    /scenarios/:id              full scenario
//   POST   /scenarios                  create (409 if the id exists)
//   PUT    /scenarios/:id              replace
//   DELETE /scenarios/:id
//   POST   /scenarios/:id/activate     make it the scenario the demo plays
//   POST   /audio?language=nl          upload a voice clip and transcribe it
// =============================================================================

import { createReadStream } from "node:fs";
import type { FastifyPluginAsync, FastifyReply, FastifyRequest } from "fastify";
import type { AudioUploadResponse, Scenario } from "@ar-training/shared";
import { isAudioFileName, type ScenarioStore } from "./scenario-store.js";
import { validateScenario } from "./scenario-validation.js";

const MAX_AUDIO_BYTES       = 50 * 1024 * 1024;
const TRANSCRIBE_TIMEOUT_MS = 120_000;

export interface ScenarioRoutesOptions {
    store:            ScenarioStore;
    /** Whether this Authorization header belongs to an admin. */
    isAdmin:          (authHeader: string | undefined) => boolean;
    transcriptionUrl: string;
    internalApiKey:   string;
}

type IdParams = { Params: { scenario_id: string } };

export const scenarioRoutes: FastifyPluginAsync<ScenarioRoutesOptions> = async (fastify, opts) => {
    const { store, isAdmin, transcriptionUrl, internalApiKey } = opts;

    // Runs before the body is read, so an unauthenticated upload is refused early.
    const adminOnly = {
        onRequest: async (req: FastifyRequest, reply: FastifyReply) => {
            if (!isAdmin(req.headers["authorization"])) {
                return reply.code(401).send({ error: "unauthorized", message: "Missing or invalid admin credentials." });
            }
        },
    };

    const notFound = (reply: FastifyReply, id: string) =>
        reply.code(404).send({ error: "scenario_not_found", message: `Scenario "${id}" not found.` });

    const invalid = (reply: FastifyReply, details: string[]) =>
        reply.code(400).send({ error: "validation_error", message: details.join(" "), details });

    // ── Scenarios ─────────────────────────────────────────────────────────────

    fastify.get("/scenarios", adminOnly, async () => store.listForAdmin());

    fastify.get<IdParams>("/scenarios/:scenario_id", adminOnly, async (req, reply) =>
        store.getScenario(req.params.scenario_id) ?? notFound(reply, req.params.scenario_id));

    fastify.get<IdParams>("/scenarios/:scenario_id/clips", async (req, reply) => {
        const { scenario_id } = req.params;
        const scenario = store.getScenario(scenario_id);
        if (!scenario) return notFound(reply, scenario_id);
        return { scenario_id, entry_clip_id: scenario.entry_clip, clips: store.listClips(scenario_id) };
    });

    fastify.post<{ Body: Scenario }>("/scenarios", adminOnly, async (req, reply) => {
        const errors = validateScenario(req.body, id => store.hasAudio(id));
        if (errors.length > 0) return invalid(reply, errors);
        if (store.getScenario(req.body.scenario_id)) {
            return reply.code(409).send({
                error:   "scenario_exists",
                message: `A scenario with ID "${req.body.scenario_id}" already exists.`,
            });
        }
        store.saveScenario(req.body);
        return reply.code(201).send(req.body);
    });

    fastify.put<IdParams & { Body: Scenario }>("/scenarios/:scenario_id", adminOnly, async (req, reply) => {
        const { scenario_id } = req.params;
        if (!store.getScenario(scenario_id)) return notFound(reply, scenario_id);
        const errors = validateScenario(req.body, id => store.hasAudio(id));
        if (req.body?.scenario_id !== scenario_id) errors.unshift("The scenario ID cannot be changed.");
        if (errors.length > 0) return invalid(reply, errors);
        store.saveScenario(req.body);
        return req.body;
    });

    fastify.delete<IdParams>("/scenarios/:scenario_id", adminOnly, async (req, reply) =>
        store.deleteScenario(req.params.scenario_id)
            ? reply.code(204).send()
            : notFound(reply, req.params.scenario_id));

    fastify.post<IdParams>("/scenarios/:scenario_id/activate", adminOnly, async (req, reply) =>
        store.activateScenario(req.params.scenario_id)
            ? reply.code(204).send()
            : notFound(reply, req.params.scenario_id));

    // ── Audio ─────────────────────────────────────────────────────────────────

    fastify.post<{ Querystring: { language?: string } }>("/audio", adminOnly, async (req, reply) => {
        const file = await req.file({ limits: { fileSize: MAX_AUDIO_BYTES } });
        if (!file) return invalid(reply, ["No audio file received."]);
        // toBuffer() throws a 413 error when the file is over the limit.
        const data = await file.toBuffer();
        if (!isAudioFileName(file.filename)) {
            return invalid(reply, [`"${file.filename}" is not an mp3, m4a, wav or ogg file.`]);
        }

        // Transcription being down must not block the admin: the audio is stored
        // and the transcript can be typed by hand.
        let transcript: string | null = null;
        let duration:   number | null = null;
        try {
            const language = encodeURIComponent(req.query.language ?? "");
            const res = await fetch(`${transcriptionUrl}/transcription/file?language=${language}`, {
                method:  "POST",
                headers: { "Authorization": `Bearer ${internalApiKey}`, "Content-Type": "application/octet-stream" },
                body:    data,
                signal:  AbortSignal.timeout(TRANSCRIBE_TIMEOUT_MS),
            });
            if (res.status === 422) {
                return invalid(reply, [`"${file.filename}" could not be read as audio.`]);
            }
            if (!res.ok) throw new Error(`transcription service returned ${res.status}`);
            const body = await res.json() as { text: string; duration_seconds: number };
            transcript = body.text;
            duration   = body.duration_seconds;
        } catch (err) {
            req.log.warn({ err }, "automatic transcription failed");
        }

        const result: AudioUploadResponse = {
            audio_file:       store.addAudio(file.filename, data),
            transcript,
            duration_seconds: duration,
        };
        return reply.code(201).send(result);
    });

    fastify.get<{ Params: { file: string } }>("/audio/:file", async (req, reply) => {
        const audio = store.findAudio(req.params.file);
        if (!audio) return reply.code(404).send({ error: "audio_not_found", message: "Audio not found." });

        reply
            .type(audio.mime_type)
            .header("Accept-Ranges", "bytes")
            .header("X-Content-Type-Options", "nosniff")
            // A stored file never changes.
            .header("Cache-Control", "public, max-age=31536000, immutable");

        // Safari only plays media from servers that answer range requests.
        const { path, size } = audio;
        const range = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range ?? "");
        if (!range) return reply.header("Content-Length", size).send(createReadStream(path));

        const start = Number(range[1]);
        const end   = range[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
        if (start > end) return reply.code(416).header("Content-Range", `bytes */${size}`).send();
        return reply.code(206)
            .header("Content-Range", `bytes ${start}-${end}/${size}`)
            .header("Content-Length", end - start + 1)
            .send(createReadStream(path, { start, end }));
    });
};
