import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { readFileSync } from "node:fs";
import Fastify from "fastify";
import multipart from "@fastify/multipart";
import type { ScenarioStore } from "../src/scenario-store.js";
import { scenarioRoutes } from "../src/scenario-routes.js";
import { makeScenario, makeStore } from "./scenario-fixture.js";

const ADMIN = { authorization: "Bearer admin" };
let store: ScenarioStore;
let app: ReturnType<typeof Fastify>;

beforeEach(async () => {
    store = makeStore();
    app   = Fastify();
    await app.register(multipart);
    await app.register(scenarioRoutes, {
        store, isAdmin: h => h === ADMIN.authorization, transcriptionUrl: "http://stt", internalApiKey: "k",
    });
});
afterEach(() => vi.unstubAllGlobals());

async function upload(name = "Boze klant.mp3", bytes: Uint8Array = new TextEncoder().encode("sound"), headers: object = ADMIN) {
    const form = new FormData();
    form.append("file", new File([bytes as BlobPart], name));
    const body = new Response(form);
    return app.inject({
        method: "POST", url: "/audio?language=nl",
        headers: { ...headers, "content-type": body.headers.get("content-type")! },
        payload: Buffer.from(await body.arrayBuffer()),
    });
}

const stubStt = (status: number, body: object = {}) => {
    const mock = vi.fn().mockResolvedValue(new Response(JSON.stringify(body), { status }));
    vi.stubGlobal("fetch", mock);
    return mock;
};

describe("scenario routes", () => {
    it("refuses every management route without admin rights", async () => {
        for (const [method, url] of [
            ["GET", "/scenarios"], ["GET", "/scenarios/x"], ["POST", "/scenarios"], ["PUT", "/scenarios/x"],
            ["DELETE", "/scenarios/x"], ["POST", "/scenarios/x/activate"], ["POST", "/audio"],
        ] as const) {
            expect((await app.inject({ method, url })).statusCode, `${method} ${url}`).toBe(401);
        }
    });

    it("creates, refuses a duplicate, updates, activates and deletes", async () => {
        const s = makeScenario();
        const call = (method: "POST" | "PUT" | "DELETE", url: string, payload?: object) =>
            app.inject({ method, url, headers: ADMIN, payload }).then(r => r.statusCode);

        expect(await call("POST", "/scenarios", s)).toBe(201);
        expect(await call("POST", "/scenarios", s)).toBe(409);
        expect(await call("PUT", "/scenarios/boze_klant", { ...s, title: "Nieuw" })).toBe(200);
        expect(await call("PUT", "/scenarios/other", s)).toBe(404);
        expect(await call("POST", "/scenarios/boze_klant/activate")).toBe(204);
        expect(store.listForAdmin()[0]).toMatchObject({ title: "Nieuw", active: true });
        expect(await call("DELETE", "/scenarios/boze_klant")).toBe(204);
        expect(await call("DELETE", "/scenarios/boze_klant")).toBe(404);
    });

    it("returns the list of problems for an invalid scenario", async () => {
        const res = await app.inject({ method: "POST", url: "/scenarios", headers: ADMIN, payload: { ...makeScenario(), title: "" } });
        expect(res.statusCode).toBe(400);
        expect(res.json().details).toEqual(["Title is required."]);
    });
});

describe("audio routes", () => {
    it("stores an upload and returns its transcript", async () => {
        const stt = stubStt(200, { text: "Hallo", duration_seconds: 1.5 });
        const res = await upload();
        expect(res.statusCode).toBe(201);
        expect(res.json()).toMatchObject({ transcript: "Hallo", duration_seconds: 1.5 });
        expect(stt.mock.calls[0]![0]).toBe("http://stt/transcription/file?language=nl");
        const name = res.json().audio_file;
        expect(name).toMatch(/^boze_klant-[0-9a-f]{8}\.mp3$/);
        expect(readFileSync(store.findAudio(name)!.path, "utf-8")).toBe("sound");
    });

    it("still stores the audio when transcription is down", async () => {
        stubStt(503);
        const res = await upload();
        expect(res.statusCode).toBe(201);
        expect(res.json()).toMatchObject({ transcript: null, duration_seconds: null });
    });

    it("refuses unreadable audio, other file types and files over the limit", async () => {
        stubStt(422);
        expect((await upload()).statusCode).toBe(400);
        expect((await upload("page.html")).statusCode).toBe(400);
        expect((await upload("a.mp3", new Uint8Array(51 * 1024 * 1024))).statusCode).toBe(413);
    });

    it("serves audio whole and in ranges", async () => {
        const url = `/audio/${store.addAudio("a.mp3", Buffer.from("0123456789"))}`;
        const get = (range?: string) => app.inject({ url, headers: range ? { range } : {} });
        expect(await get()).toMatchObject({ statusCode: 200, body: "0123456789" });
        const part = await get("bytes=2-4");
        expect(part).toMatchObject({ statusCode: 206, body: "234" });
        expect(part.headers["content-range"]).toBe("bytes 2-4/10");
        expect((await get("bytes=7-")).body).toBe("789");
        expect((await get("bytes=10-")).statusCode).toBe(416);
        expect((await get()).headers).toMatchObject({ "content-type": "audio/mpeg", "content-length": "10" });
        for (const bad of ["nope.mp3", "..%2Fscenarios.db", "..%2Fx.mp3"]) {
            expect((await app.inject({ url: `/audio/${bad}` })).statusCode, bad).toBe(404);
        }
    });
});
