// =============================================================================
// ScenarioManager — scenario list and editor (admin panel after login).
//
// List:   all scenarios in the database; edit, delete, or choose which one the
//         demo plays. Exactly one scenario is in the demo at a time.
// Editor: one scenario with its clips. Nothing is stored until Save, except
//         uploaded audio files (unused ones are cleaned up by the server).
// All validation happens on the server; its messages are shown as a list.
// =============================================================================

import { useCallback, useEffect, useMemo, useState } from "react";
import type { ScenarioListItem } from "@ar-training/shared";
import { LANGUAGES, st } from "./builder-types.ts";
import type { ClipForm } from "./builder-types.ts";
import { FieldRow, Section } from "./FieldRow.tsx";
import { TagInput } from "./TagInput.tsx";
import { ClipCard } from "./ClipCard.tsx";
import { errorLines, scenarioApi } from "./api.ts";
import type { ScenarioApi } from "./api.ts";
import {
    emptyClip, emptyScenario, fromForm, nextClipId, renameClip, slugify, toForm,
} from "./scenario-form.ts";
import type { ScenarioForm } from "./scenario-form.ts";

export interface ScenarioManagerProps {
    authToken: string;
    username:  string;
    onLogout:  () => void;
}

export function ScenarioManager({ authToken, username, onLogout }: ScenarioManagerProps) {
    const api = useMemo(() => scenarioApi(authToken), [authToken]);
    const [items,   setItems]   = useState<ScenarioListItem[] | null>(null);
    const [editing, setEditing] = useState<{ form: ScenarioForm; isNew: boolean } | null>(null);
    const [errors,  setErrors]  = useState<string[]>([]);

    const refresh = useCallback(() => {
        api.list().then(setItems, err => setErrors(errorLines(err)));
    }, [api]);
    useEffect(refresh, [refresh]);

    /** Runs a list action, then reloads the list. */
    const run = async (action: () => Promise<unknown>) => {
        setErrors([]);
        try { await action(); } catch (err) { setErrors(errorLines(err)); }
        refresh();
    };

    const remove = (item: ScenarioListItem) => {
        if (window.confirm(`Delete "${item.title}"? This cannot be undone.`)) void run(() => api.remove(item.scenario_id));
    };

    return (
        <div style={st.root}>
            <div style={st.statusBar}>
                <span style={st.appTitle}>AR Training — Scenarios</span>
                <div style={{ display: "flex", gap: "8px", alignItems: "center" }}>
                    <span style={{ fontSize: "11px", color: "#888" }}>
                        Logged in as <strong style={{ color: "#aaa" }}>{username}</strong>
                    </span>
                    <button style={{ ...st.btn, ...st.btnDanger, fontSize: "11px" }} onClick={onLogout}>Log out</button>
                </div>
            </div>

            <div style={st.body}>
                {editing ? (
                    <ScenarioEditor
                        api={api}
                        initial={editing.form}
                        isNew={editing.isNew}
                        onClose={() => { setEditing(null); setErrors([]); refresh(); }}
                    />
                ) : (
                    <>
                        <ErrorList errors={errors} />
                        <div>
                            <button style={{ ...st.btn, ...st.btnPrimary }} onClick={() => setEditing({ form: emptyScenario(), isNew: true })}>
                                + New scenario
                            </button>
                        </div>
                        <div style={st.list}>
                            {items === null && errors.length === 0 && <span style={st.hint}>Loading…</span>}
                            {items?.length === 0 && <span style={st.hint}>There are no scenarios yet.</span>}
                            {items?.map(item => (
                                <div key={item.scenario_id} style={st.listRow}>
                                    <div style={{ flex: 1 }}>
                                        <div style={{ fontSize: "13px" }}>{item.title}</div>
                                        <div style={{ fontSize: "11px", color: "#888" }}>
                                            {item.scenario_id} · {item.clip_count} clips · changed {item.updated_at} UTC
                                        </div>
                                    </div>
                                    {item.clips_without_audio > 0 && (
                                        <span style={{ ...st.badge, ...st.badgeWarn }}>{item.clips_without_audio} without audio</span>
                                    )}
                                    {item.active
                                        ? <span style={st.badge}>In the demo</span>
                                        : <button style={st.btn} onClick={() => void run(() => api.activate(item.scenario_id))}>Use in demo</button>}
                                    <button
                                        style={{ ...st.btn, ...st.btnPrimary }}
                                        onClick={() => void run(async () =>
                                            setEditing({ form: toForm(await api.get(item.scenario_id)), isNew: false }))}
                                    >
                                        Edit
                                    </button>
                                    <button style={{ ...st.btn, ...st.btnDanger }} onClick={() => remove(item)}>Delete</button>
                                </div>
                            ))}
                        </div>
                    </>
                )}
            </div>
        </div>
    );
}

function ErrorList({ errors }: { errors: string[] }) {
    if (errors.length === 0) return null;
    return <div role="alert" style={st.errorBox}>{errors.map(e => <div key={e}>• {e}</div>)}</div>;
}

// ─── Editor ───────────────────────────────────────────────────────────────────

interface ScenarioEditorProps {
    api:     ScenarioApi;
    initial: ScenarioForm;
    isNew:   boolean;
    onClose: () => void;
}

function ScenarioEditor({ api, initial, isNew: initiallyNew, onClose }: ScenarioEditorProps) {
    const [form,      setForm]      = useState(initial);
    const [savedForm, setSavedForm] = useState(initial);
    const [isNew,     setIsNew]     = useState(initiallyNew);
    const [errors,    setErrors]    = useState<string[]>([]);
    const [saving,    setSaving]    = useState(false);
    const [uploads,   setUploads]   = useState(0);

    const dirty = form !== savedForm;
    const patch = (p: Partial<ScenarioForm>) => setForm(f => ({ ...f, ...p }));

    const patchClip = (id: string, p: Partial<ClipForm>) =>
        setForm(f => ({ ...f, clips: f.clips.map(c => c.id === id ? { ...c, ...p } : c) }));

    const moveClip = (index: number, dir: -1 | 1) => setForm(f => {
        const clips = [...f.clips];
        [clips[index], clips[index + dir]] = [clips[index + dir]!, clips[index]!];
        return { ...f, clips };
    });

    // The ID follows the title until the admin types an ID of their own.
    const setTitle = (title: string) => setForm(f => ({
        ...f, title,
        scenario_id: isNew && f.scenario_id === slugify(f.title) ? slugify(title) : f.scenario_id,
    }));

    const save = async () => {
        setErrors([]);
        setSaving(true);
        try {
            await (isNew ? api.create : api.update)(fromForm(form));
            setIsNew(false);
            setSavedForm(form);
        } catch (err) {
            setErrors(errorLines(err));
        } finally {
            setSaving(false);
        }
    };

    const close = () => {
        if (!dirty || window.confirm("Discard your unsaved changes?")) onClose();
    };

    const clipIds = form.clips.map(c => c.clip_id).filter(Boolean);

    return (
        <>
            <div><button style={st.btn} onClick={close} disabled={saving}>← All scenarios</button></div>

            <Section label="Scenario">
                <FieldRow label="Title *" docKey="title">
                    <input style={{ ...st.input, width: "400px" }} value={form.title} onChange={e => setTitle(e.target.value)} placeholder="e.g. Boze klant" />
                </FieldRow>
                <FieldRow label="Scenario ID *" docKey="scenario_id">
                    <input style={st.input} value={form.scenario_id} disabled={!isNew} onChange={e => patch({ scenario_id: e.target.value })} />
                </FieldRow>
                <FieldRow label="Description" docKey="description">
                    <textarea style={{ ...st.textarea, width: "500px" }} value={form.description} onChange={e => patch({ description: e.target.value })} rows={3} />
                </FieldRow>
                <FieldRow label="Language *" docKey="language">
                    <select style={st.input} value={form.language} onChange={e => patch({ language: e.target.value })}>
                        {LANGUAGES.map(l => <option key={l.code} value={l.code}>{l.name}</option>)}
                    </select>
                </FieldRow>
                <FieldRow label="First clip *" docKey="entry_clip">
                    <select style={st.input} value={form.entry_clip} onChange={e => patch({ entry_clip: e.target.value })}>
                        {!clipIds.includes(form.entry_clip) && <option value={form.entry_clip}>— choose a clip —</option>}
                        {clipIds.map((id, i) => <option key={i} value={id}>{id}</option>)}
                    </select>
                </FieldRow>
                <FieldRow label="Coaching context" docKey="coaching_context">
                    <textarea style={{ ...st.textarea, width: "500px" }} value={form.coaching_context ?? ""} onChange={e => patch({ coaching_context: e.target.value })} placeholder="Optional. The professional role and situation the trainee is practising." rows={3} />
                </FieldRow>
                <FieldRow label="Learning objectives" docKey="learning_objectives">
                    <TagInput tags={form.learning_objectives} onChange={v => patch({ learning_objectives: v })} placeholder="Type and press Enter" />
                </FieldRow>
                <FieldRow label="Target audience" docKey="target_audience">
                    <input style={{ ...st.input, width: "340px" }} value={form.target_audience ?? ""} onChange={e => patch({ target_audience: e.target.value })} placeholder="e.g. MBO niveau 3-4, zorg en welzijn" />
                </FieldRow>
            </Section>

            <Section label="Clips">
                {form.clips.map((clip, i) => (
                    <ClipCard
                        key={clip.id}
                        clip={clip}
                        index={i}
                        total={form.clips.length}
                        allClipIds={clipIds}
                        language={form.language}
                        api={api}
                        onChange={p => patchClip(clip.id, p)}
                        onRename={clipId => setForm(f => renameClip(f, clip.id, clipId))}
                        onUploading={busy => setUploads(n => n + (busy ? 1 : -1))}
                        onRemove={() => patch({ clips: form.clips.filter(c => c.id !== clip.id) })}
                        onMoveUp={() => moveClip(i, -1)}
                        onMoveDown={() => moveClip(i, 1)}
                    />
                ))}
                <div>
                    <button style={st.btn} onClick={() => patch({ clips: [...form.clips, emptyClip(nextClipId(form.clips))] })}>+ Add clip</button>
                </div>
            </Section>

            <ErrorList errors={errors} />
            <div style={{ display: "flex", gap: "12px", alignItems: "center" }}>
                <button
                    style={{ ...st.btn, ...st.btnPrimary, fontSize: "13px", padding: "8px 20px" }}
                    onClick={() => void save()}
                    disabled={saving || uploads > 0}
                >
                    {saving ? "Saving…" : "Save scenario"}
                </button>
                <span role="status" style={{ fontSize: "12px", color: dirty ? "#e6a817" : "#6fcf6f" }}>
                    {uploads > 0 ? "Waiting for the upload…" : dirty ? "Unsaved changes" : isNew ? "" : "All changes saved"}
                </span>
            </div>
        </>
    );
}
