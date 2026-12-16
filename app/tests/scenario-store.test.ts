import { describe, it, expect, beforeEach } from "vitest";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import type { ScenarioStore } from "../src/scenario-store.js";
import { importScenarioFiles, aggressionLevelFromFeatures } from "../src/scenario-import.js";
import { validateScenario } from "../src/scenario-validation.js";
import { makeClip, makeScenario, makeStore } from "./scenario-fixture.js";

let store: ScenarioStore;
beforeEach(() => { store = makeStore(); });

describe("ScenarioStore", () => {
    it("round-trips a scenario and exposes its clips with an audio URL", () => {
        const audio = store.addAudio("a.mp3", Buffer.from("abc"));
        const scenario = makeScenario("s", { clips: [makeClip("clip_01", { audio_file: audio, translation: "Hello" }), makeClip("clip_02")] });
        store.saveScenario(scenario);

        expect(store.getScenario("s")).toEqual(scenario);
        expect(store.getClip("s", "clip_01")).toMatchObject({ scenario_id: "s", audio_url: `audio/${audio}`, translation: "Hello", aggression_level: 3 });
        expect(store.getClip("s", "clip_02")?.audio_url).toBeNull();
        expect(store.getClip("s", "nope")).toBeNull();
    });

    it("lists the active scenario first and keeps it active when it is edited", () => {
        store.saveScenario(makeScenario("a"));
        store.saveScenario(makeScenario("b"));
        store.activateScenario("b");
        store.saveScenario(makeScenario("b", { title: "Nieuw" }));
        expect(store.listScenarios().map(s => s.scenario_id)).toEqual(["b", "a"]);
        expect(store.listForAdmin().map(s => s.active)).toEqual([true, false]);
        expect(store.activateScenario("unknown")).toBe(false);
        expect(store.listForAdmin()[0]).toMatchObject({ title: "Nieuw", active: true });
    });

    it("prunes only old audio that no scenario uses", () => {
        const used   = store.addAudio("a.mp3", Buffer.from("1"));
        const unused = store.addAudio("a.mp3", Buffer.from("2"));
        store.saveScenario(makeScenario("s", { clips: [makeClip("clip_01", { audio_file: used })] }));

        expect(store.pruneUnusedAudio()).toBe(0);
        expect(store.pruneUnusedAudio(Date.now() + 2 * 24 * 60 * 60 * 1000)).toBe(1);
        expect([used, unused].map(f => store.hasAudio(f))).toEqual([true, false]);
    });
});

describe("validateScenario", () => {
    const check = (s: unknown) => validateScenario(s, () => false);

    it("accepts a valid scenario", () => expect(check(makeScenario())).toEqual([]));

    it.each([
        ["gap in branches", { branch_conditions: [{ min_score: -1, max_score: 0, next_clip: null }, { min_score: 0.1, max_score: 1.01, next_clip: null }] }, /cover every score/],
        ["score 1.0 not covered", { branch_conditions: [{ min_score: -1, max_score: 1, next_clip: null }] }, /cover every score/],
        ["unknown next clip", { branch_conditions: [{ min_score: -1, max_score: 1.01, next_clip: "x" }] }, /"x" does not exist/],
        ["a language without phrase lists", {}, /nl .* or en/, { language: "de" }],
        ["level 5", { aggression_level: 5 }, /aggression level/],
        ["missing audio file", { audio_file: "gone.mp3" }, /upload it again/],
        ["no duration", { clip_duration_seconds: null }, /duration/],
    ])("rejects %s", (_name, clip, message, scenario = {}) => {
        const errors = check(makeScenario("s", { ...scenario, clips: [makeClip("clip_01", clip as never)] }));
        expect(errors).toHaveLength(1);
        expect(errors[0]).toMatch(message);
    });

    it("survives nonsense input", () => {
        expect(check(null)).toHaveLength(1);
        expect(check({ clips: [{}] }).length).toBeGreaterThan(1);
    });
});

describe("importScenarioFiles", () => {
    function writeScenario(root: string, id: string, file: string) {
        mkdirSync(join(root, id));
        const { clip_id: _c, audio_file: _a, translation: _t, aggression_level: _l, ...clip } = makeClip("clip_01");
        writeFileSync(join(root, id, "metadata.json"), JSON.stringify({
            ...makeScenario(id), clips: { clip_01: { ...clip, file, notable_features: ["raised_voice"] } },
        }));
    }

    it("imports once, stores audio, skips broken ones and activates one with sound", () => {
        const root = mkdtempSync(join(tmpdir(), "scenarios-"));
        writeScenario(root, "a_video", "old.mp4");
        writeScenario(root, "b_audio", "voice.mp3");
        writeFileSync(join(root, "b_audio", "voice.mp3"), "sound");
        mkdirSync(join(root, "c_broken"));
        writeFileSync(join(root, "c_broken", "metadata.json"), "{");

        importScenarioFiles(store, root, () => {});
        expect(store.listScenarios().map(s => s.scenario_id)).toEqual(["b_audio", "a_video"]);
        const clip = store.getScenario("b_audio")!.clips[0]!;
        expect(clip.aggression_level).toBe(2);
        expect(readFileSync(store.findAudio(clip.audio_file!)!.path, "utf-8")).toBe("sound");
        expect(store.getScenario("a_video")!.clips[0]!.audio_file).toBeNull();

        // A deleted scenario must not come back on the next start.
        store.deleteScenario("a_video");
        importScenarioFiles(store, root, () => {});
        expect(store.getScenario("a_video")).toBeNull();
    });

    it("derives the level from the actor's features", () => {
        expect(aggressionLevelFromFeatures(["calm_voice"])).toBe(1);
        expect(aggressionLevelFromFeatures(["raised_voice", "aggressive_posture", "pointing_gesture", "crying"])).toBe(4);
    });
});
