// =============================================================================
// ScenarioStore — scenarios in SQLite, voice clips as files.
//
//   DATA_DIR/scenarios.db   one row per scenario; the whole scenario is one JSON
//                           document, because it is always read and written whole.
//   DATA_DIR/audio/         the voice clips as ordinary files. A clip in the
//                           database holds its file's name (audio_file).
//
// An audio file never changes once stored: replacing a clip's audio adds a new
// file. Audio that no scenario refers to is deleted on startup.
//
// Reads go straight to SQLite (no in-memory copy), so an edit in the admin
// panel applies to the next clip that is requested, without a restart.
// =============================================================================

import Database from "better-sqlite3";
import type { Database as DatabaseType } from "better-sqlite3";
import { randomUUID } from "node:crypto";
import { mkdirSync, readdirSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { basename, extname, join } from "node:path";
import type {
    ClipMetadata, Scenario, ScenarioListItem, ScenarioSummary,
} from "@ar-training/shared";

export interface StoredAudio {
    path:      string;
    mime_type: string;
    size:      number;
}

const AUDIO_TYPES: Record<string, string> = {
    ".mp3": "audio/mpeg", ".m4a": "audio/mp4", ".wav": "audio/wav", ".ogg": "audio/ogg",
};

export const isAudioFileName = (name: string) => extname(name).toLowerCase() in AUDIO_TYPES;

interface ScenarioRow {
    data:       string;
    active:     0 | 1;
    updated_at: string;
}

export class ScenarioStore {
    private readonly db:       DatabaseType;
    private readonly audioDir: string;

    constructor(dbPath: string, audioDir: string) {
        this.audioDir = audioDir;
        mkdirSync(audioDir, { recursive: true });
        this.db = new Database(dbPath);
        this.db.pragma("journal_mode = WAL");
        this.db.exec(`
            CREATE TABLE IF NOT EXISTS scenarios (
                scenario_id TEXT PRIMARY KEY,
                data        TEXT NOT NULL,
                active      INTEGER NOT NULL DEFAULT 0,
                updated_at  TEXT NOT NULL DEFAULT (datetime('now'))
            );
        `);
    }

    // ── Scenarios ─────────────────────────────────────────────────────────────

    getScenario(scenarioId: string): Scenario | null {
        const row = this.db
            .prepare<[string], Pick<ScenarioRow, "data">>("SELECT data FROM scenarios WHERE scenario_id = ?")
            .get(scenarioId);
        return row ? JSON.parse(row.data) as Scenario : null;
    }

    /** Inserts or fully replaces a scenario. The caller validates it first. */
    saveScenario(scenario: Scenario): void {
        this.db.prepare(`
            INSERT INTO scenarios (scenario_id, data) VALUES (?, ?)
            ON CONFLICT (scenario_id) DO UPDATE SET data = excluded.data, updated_at = datetime('now')
        `).run(scenario.scenario_id, JSON.stringify(scenario));
    }

    /** Returns false if the scenario was not found. */
    deleteScenario(scenarioId: string): boolean {
        return this.db.prepare("DELETE FROM scenarios WHERE scenario_id = ?").run(scenarioId).changes > 0;
    }

    /** Makes this the one scenario the demo plays. Returns false if it was not found. */
    activateScenario(scenarioId: string): boolean {
        if (!this.getScenario(scenarioId)) return false;
        this.db.prepare("UPDATE scenarios SET active = (scenario_id = ?)").run(scenarioId);
        return true;
    }

    /** Overview for the admin panel, active scenario first. */
    listForAdmin(): ScenarioListItem[] {
        return this.rows().map(({ data, active, updated_at }) => {
            const s = JSON.parse(data) as Scenario;
            return {
                scenario_id:         s.scenario_id,
                title:               s.title,
                active:              active === 1,
                clip_count:          s.clips.length,
                clips_without_audio: s.clips.filter(c => c.audio_file === null).length,
                updated_at,
            };
        });
    }

    /** For `scenarios_list`. The active scenario comes first: the demo plays the first one. */
    listScenarios(): ScenarioSummary[] {
        return this.rows().map(({ data }) => {
            const s = JSON.parse(data) as Scenario;
            return {
                scenario_id:   s.scenario_id,
                title:         s.title,
                description:   s.description,
                language:      s.language,
                entry_clip_id: s.entry_clip,
            };
        });
    }

    private rows(): ScenarioRow[] {
        return this.db.prepare<[], ScenarioRow>(
            "SELECT data, active, updated_at FROM scenarios ORDER BY active DESC, scenario_id",
        ).all();
    }

    // ── Clips ─────────────────────────────────────────────────────────────────

    getClip(scenarioId: string, clipId: string): ClipMetadata | null {
        return this.listClips(scenarioId).find(c => c.clip_id === clipId) ?? null;
    }

    /** All clips of a scenario in authored order; empty if it does not exist. */
    listClips(scenarioId: string): ClipMetadata[] {
        return (this.getScenario(scenarioId)?.clips ?? []).map(({ audio_file, ...clip }) => ({
            ...clip,
            scenario_id: scenarioId,
            audio_url:   audio_file === null ? null : `audio/${audio_file}`,
        }));
    }

    // ── Audio ─────────────────────────────────────────────────────────────────

    /**
     * Writes an audio file and returns its name: the original name made safe,
     * plus a short random part so a new upload never overwrites an existing file.
     * `originalName` must pass isAudioFileName().
     */
    addAudio(originalName: string, data: Buffer): string {
        const ext  = extname(originalName).toLowerCase();
        const base = basename(originalName, extname(originalName)).toLowerCase()
            .replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 60) || "clip";
        const name = `${base}-${randomUUID().slice(0, 8)}${ext}`;
        writeFileSync(join(this.audioDir, name), data, { flag: "wx" });
        return name;
    }

    /** Full path, type and size of a stored file, or null if there is no such file. */
    findAudio(name: string): StoredAudio | null {
        const mimeType = AUDIO_TYPES[extname(name)];
        // The pattern has no slashes, so a name can never point outside the folder.
        if (!mimeType || !/^[a-z0-9_-]+\.[a-z0-9]+$/.test(name)) return null;
        const path = join(this.audioDir, name);
        const size = statSync(path, { throwIfNoEntry: false })?.size;
        return size === undefined ? null : { path, mime_type: mimeType, size };
    }

    hasAudio(name: string): boolean {
        return this.findAudio(name) !== null;
    }

    /**
     * Deletes audio that no scenario refers to (replaced, or uploaded but never
     * saved). Files from the last day are kept: someone may still be editing.
     */
    pruneUnusedAudio(now = Date.now()): number {
        const used = new Set(this.rows().flatMap(r =>
            (JSON.parse(r.data) as Scenario).clips.map(c => c.audio_file)));
        const unused = readdirSync(this.audioDir).filter(name =>
            !used.has(name) && this.hasAudio(name)
            && now - statSync(join(this.audioDir, name)).mtimeMs > 24 * 60 * 60 * 1000);
        for (const name of unused) unlinkSync(join(this.audioDir, name));
        return unused.length;
    }

    // ── One-time import flag ──────────────────────────────────────────────────

    /** True until markImported() is called; see scenario-import.ts. */
    needsImport(): boolean {
        return this.db.pragma("user_version", { simple: true }) === 0;
    }

    markImported(): void {
        this.db.pragma("user_version = 1");
    }
}
