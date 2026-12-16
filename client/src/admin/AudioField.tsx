// =============================================================================
// AudioField — choose a voice clip. It is uploaded and transcribed right away;
// the result fills the clip's transcript and duration.
// =============================================================================

import { useRef, useState } from "react";
import { st } from "./builder-types.ts";
import type { ClipForm } from "./builder-types.ts";
import { errorLines } from "./api.ts";
import type { ScenarioApi } from "./api.ts";
import { clipAudioUrl } from "../config.ts";

export interface AudioFieldProps {
    clip:         ClipForm;
    language:     string;
    api:          ScenarioApi;
    onChange:     (patch: Partial<ClipForm>) => void;
    /** Saving is blocked while an upload is running. */
    onUploading:  (busy: boolean) => void;
}

export function AudioField({ clip, language, api, onChange, onUploading }: AudioFieldProps) {
    const inputRef = useRef<HTMLInputElement | null>(null);
    const [busy,    setBusy]    = useState(false);
    const [message, setMessage] = useState("");
    const src = clipAudioUrl(clip.audio_file && `audio/${clip.audio_file}`);

    const upload = async (file: File) => {
        setBusy(true);
        onUploading(true);
        setMessage("");
        try {
            const result = await api.uploadAudio(file, language);
            onChange({
                audio_file: result.audio_file,
                // New audio means a new text, so the old transcript is replaced and its
                // translation no longer applies.
                ...(result.transcript !== null ? { transcript: result.transcript, translation: "" } : {}),
                ...(result.duration_seconds !== null ? { clip_duration_seconds: String(result.duration_seconds) } : {}),
            });
            if (result.transcript === null) {
                setMessage("Uploaded, but automatic transcription is not available right now. Type the transcript and duration yourself.");
            }
        } catch (err) {
            setMessage(errorLines(err).join(" "));
        } finally {
            setBusy(false);
            onUploading(false);
        }
    };

    return (
        <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
            <div style={{ display: "flex", gap: "8px", alignItems: "center" }}>
                <button style={st.btn} disabled={busy} onClick={() => inputRef.current?.click()}>
                    {busy ? "Uploading and transcribing…" : src ? "Replace audio" : "Upload audio"}
                </button>
                <input
                    ref={inputRef}
                    type="file"
                    accept=".mp3,.m4a,.wav,.ogg"
                    style={{ display: "none" }}
                    onChange={e => {
                        const file = e.target.files?.[0];
                        e.target.value = ""; // so the same file can be chosen again
                        if (file) void upload(file);
                    }}
                />
                {src
                    ? <audio key={src} controls preload="none" src={src} style={{ height: "32px" }} />
                    : <span style={st.hint}>No audio yet</span>}
            </div>
            {message && <span role="alert" style={{ fontSize: "12px", color: "#e6a817" }}>{message}</span>}
        </div>
    );
}
