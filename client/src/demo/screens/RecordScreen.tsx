// =============================================================================
// RecordScreen — Figma "Camera Record 1–4" (415:2367, 621:625, 621:1013, 621:1401).
//
//   START RECORDING  — records the live camera + microphone locally
//                      (MediaRecorder) so the user can watch it back.
//   REVIEW RESPONSE  — plays the local recording in the camera window
//                      (optional — the user may submit without reviewing).
//   DELETE RESPONSE  — hidden for now (approved).
//   Submit >         — ends this round: calls onSubmit → sendClipEnded().
//
// Width (user requests): the camera window, the CAM/MIC strip and the two
// recording buttons stretch only HALF as much as the page (halfway between
// Figma's width and the full stretch: HalfStretch), centred in the area left
// of the guidance column (CAMERA_CENTER), with even margins either side.
//
// Surveillance-cam look (approved): the camera picture gets scanlines, grain
// and a darker edge, with a CCTV-style date/time stamp. One recording status
// at the top left (user request: the old "REC · 00:00" timer was removed and
// the timecode moved there): a blinking red "● REC" with a running timecode
// while recording, "▶ PLAYBACK" while reviewing, "STANDBY" otherwise.
//
// Note: the backend receives camera/mic data only between START and STOP
// RECORDING (onRecordingStart / onRecordingStop), and a new recording replaces
// the previous one there too. The local recording made here only powers
// "Review Response"; it is never uploaded. A browser that cannot record locally
// can still send a response, just not review it.
// =============================================================================

import { useEffect, useRef, useState } from "react";
import type { CSSProperties, ReactNode } from "react";
import { C } from "../theme.ts";
import { abs, COUNTER_GAP, insetX, sectionLine, text } from "../layout.ts";
import { Anchor, AppHeader, Box, ActionButton, Cursor, Grid, Label, Marker, Screen, SessionFooter } from "../ui.tsx";
import { useTypedList } from "../hooks.ts";
import { StaticNoise } from "../StaticNoise.tsx";
import { LiveWaveform } from "../LiveWaveform.tsx";
import recPlay from "../assets/figma/rec-play.svg";
import recBracket from "../assets/figma/rec-bracket.png";
import recCamera from "../assets/figma/rec-camera.svg";

interface RecordScreenProps {
    stream: MediaStream | null;
    /** 1-based number of this response in the session. */
    responseNumber: number;
    /** START / STOP RECORDING: what is in between is the evaluated response. */
    onRecordingStart?: () => void;
    onRecordingStop?: () => void;
    onSubmit: () => void;
}

type Mode = "idle" | "recording" | "reviewing";

const GUIDANCE = [
    "Take your time to record an answer.",
    "Stop the recording once you have finished.",
    "Review your answer and submit.",
];

const TIPS = [
    "Maintain a calm and friendly demeanor & facial expression.",
    "Avoid quick/unnecessary movements.",
    "Keep a friendly tone of voice.",
    "Listen to the complaint and try to suggest a compromise.",
];

/** Guidance lines then tips: typed out in this order on the first Record page. */
const COLUMN_TEXT = [...GUIDANCE, ...TIPS];

/**
 * Guidance column text (user request: bigger, headers left-aligned like the
 * other section headers): headers 28 px (was 24), text 22 px (was 20).
 */
const HEADER_SIZE = 28;
const BODY_SIZE = 22;
/** Height of the two header bars (user request: taller, 64 px; was 50). */
const HEADER_H = 64;
/** Top of the TIPS LIST bar: moved down 22 px (was 323) to make room for the taller RECORD YOUR RESPONSE bar. */
const TIPS_Y = 345;
/** Section header layout used across the app: marker and text this far in from the section's left edge. */
const HEADER_MARKER_X = 21;
const HEADER_TEXT_X = 53;

/** Left edge of the guidance column (Figma x); it runs from here to the page's right edge. */
const GUIDE_X = 1059;
/** Centre of the camera block in Figma (camera panel x 33 → 1027): it stays centred on this point. */
const CAMERA_CENTER = (33 + 1027) / 2;
/** Top of the CAM ON / MIC ON strip: directly under the camera panel (y 144 + 649). */
const STRIP_Y = 144 + 649;
/**
 * START RECORDING and REVIEW RESPONSE (user request): about 12 % bigger than
 * Figma's 232 × 59 / 243 × 59, and centred under the camera block so that the
 * gap between them sits exactly in its middle (CAMERA_CENTER).
 */
const REC_GAP = 20;
const REC_BUTTONS = {
    w1: 260, w2: 272, h: 66, y: 872,
    left: CAMERA_CENTER - REC_GAP / 2 - 260,
    right: CAMERA_CENTER + REC_GAP / 2,
};

/**
 * Like Anchor (ui.tsx), but its children stretch half as much as the page:
 * their stretch factor is (--kx + 1) / 2, halfway between Figma's size (1) and
 * the full stretch (--kx). Figma x `at` stays where it is on the stretched page,
 * so a block centred on `at` stays centred.
 */
function HalfStretch({ at, children }: { at: number; children: ReactNode }) {
    return (
        <div style={{
            position: "absolute", top: 0, width: 0, height: 0,
            left: `calc(${at}px * var(--kx, 1) - ${at}px * ((var(--kx, 1) + 1) / 2))`,
            "--kx-half": "calc((var(--kx, 1) + 1) / 2)",
        } as CSSProperties}>
            <div style={{ position: "absolute", left: 0, top: 0, width: 0, height: 0, "--kx": "var(--kx-half)" } as CSSProperties}>
                {children}
            </div>
        </div>
    );
}

export function RecordScreen({ stream, responseNumber, onRecordingStart, onRecordingStop, onSubmit }: RecordScreenProps) {
    // First Record page only: the guidance and tips type out (approved); later
    // ones show them at once, since the user has already read them.
    const column = useTypedList(COLUMN_TEXT, 30, responseNumber === 1);
    const micAnalyser = useMicAnalyser(stream);
    const [mode, setMode] = useState<Mode>("idle");
    const [recordingUrl, setRecordingUrl] = useState<string | null>(null);
    const [recorderUnavailable, setRecorderUnavailable] = useState(false);
    const [stopped, setStopped] = useState(false);
    const [submitted, setSubmitted] = useState(false);

    const liveEl = useRef<HTMLVideoElement | null>(null);
    const recorderRef = useRef<MediaRecorder | null>(null);
    const chunksRef = useRef<Blob[]>([]);

    // ── Live preview ──────────────────────────────────────────────────────────
    useEffect(() => {
        const el = liveEl.current;
        if (!el || !stream || mode === "reviewing") return;
        if (el.srcObject !== stream) el.srcObject = stream;
        el.play().catch(() => undefined);
    }, [stream, mode]);

    // ── Cleanup: stop the recorder and free the blob URL ──────────────────────
    useEffect(() => () => {
        if (recorderRef.current && recorderRef.current.state !== "inactive") recorderRef.current.stop();
    }, []);
    useEffect(() => () => { if (recordingUrl) URL.revokeObjectURL(recordingUrl); }, [recordingUrl]);

    const startRecording = () => {
        if (!stream) { setRecorderUnavailable(true); return; }
        onRecordingStart?.();
        setMode("recording");
        try {
            const recorder = new MediaRecorder(stream);
            chunksRef.current = [];
            recorder.ondataavailable = e => { if (e.data.size > 0) chunksRef.current.push(e.data); };
            recorder.onstop = () => {
                const blob = new Blob(chunksRef.current, { type: recorder.mimeType || "video/webm" });
                setRecordingUrl(URL.createObjectURL(blob));
            };
            recorder.start();
            recorderRef.current = recorder;
        } catch (e) {
            console.error("[RecordScreen] MediaRecorder unavailable:", e);
            setRecorderUnavailable(true);
        }
    };

    const stopRecording = () => {
        recorderRef.current?.stop();
        recorderRef.current = null;
        onRecordingStop?.();
        setStopped(true);
        setMode("idle");
    };

    const handleSubmit = () => {
        if (submitted) return;
        setSubmitted(true);
        onSubmit();
    };

    const recording = mode === "recording";
    const reviewing = mode === "reviewing";
    const hasRecording = recordingUrl !== null;
    // Submit needs a finished recording — or a browser that cannot record locally.
    const canSubmit = !submitted && !recording && (hasRecording || (recorderUnavailable && (stopped || !stream)));

    return (
        <Screen outer>
            <AppHeader
                variant="large" status={<>RESPONSE:<span style={{ marginLeft: COUNTER_GAP }}>{responseNumber}</span></>} statusSize={36}
                statusMarkerX={1100} statusTextX={1140} statusY={22}
                // The text "RESPONSE: n" (label and number as one) centred over the guidance column, like VIDEO: n (user request)
                statusCenter={(GUIDE_X + 1440) / 2} centerText
            />

            {/* Camera block (camera window + CAM/MIC strip): half-stretched, centred in its area */}
            <HalfStretch at={CAMERA_CENTER}>
            {/* ── Camera preview ─────────────────────────────────────────── */}
            <Box x={33} y={144} w={994} h={649} border={2} color={C.cream80} bg={C.bg} style={{ borderRadius: 2 }} />
            <div style={{ ...abs(33, 144, 994, 24), background: C.bg, ...sectionLine(33, 144, 994, 24) }}>
                <span style={{ ...abs(10, 4), ...text(11, C.cream80) }}>CAM FEED · LEARNER · LIVE</span>
                <Anchor at={994}><span style={{ ...abs(947, 4), ...text(11, C.white27) }}>▪▪▪</span></Anchor>
            </div>
            <Box x={33} y={166} w={994} h={625} border={1} color={C.cream80} style={{ overflow: "hidden" }} />
            <Grid x={34} y={167} w={992} h={623} cellW={49.7} cellH={44.555} line={1} color={C.gridStrong} />

            {/* Inner camera frame: same share of the camera area as in Figma (x 107 → 944) */}
                <Box x={107} y={225} w={837} h={503} border={4} color={C.cream60} bg={C.bg} style={{ overflow: "hidden" }}>
                    {reviewing && recordingUrl ? (
                        <video
                            key={recordingUrl}
                            src={recordingUrl}
                            autoPlay
                            playsInline
                            onEnded={() => setMode("idle")}
                            style={mediaStyle}
                        />
                    ) : stream ? (
                        <video ref={liveEl} muted playsInline autoPlay style={mediaStyle} />
                    ) : (
                        <img src={recCamera} alt="" width={124} height={124}
                             style={{ position: "absolute", left: "calc(50% - 62px)", top: 168, width: 124, height: 124 }} />
                    )}
                    {(stream || reviewing) && <CamOverlay />}
                    <CamStatus mode={mode} unavailable={recorderUnavailable} />
                </Box>
            {/* Corner brackets keep their size and hug the frame's corners */}
            <Anchor at={107}>
                <img src={recBracket} alt="" style={{ ...abs(130.4, 257, 50.2, 50.2), opacity: 0.7 }} />
                <img src={recBracket} alt="" style={{ ...abs(130.4, 658, 50.2, 50.2), opacity: 0.7, transform: "rotate(-90deg)" }} />
            </Anchor>
            <Anchor at={944}>
                <img src={recBracket} alt="" style={{ ...abs(879.4, 257, 50.2, 50.2), opacity: 0.7, transform: "rotate(90deg)" }} />
                <img src={recBracket} alt="" style={{ ...abs(879.4, 658, 50.2, 50.2), opacity: 0.7, transform: "rotate(180deg)" }} />
            </Anchor>

            {/* Device checks (user request): CAM ON / MIC ON centred vertically and bigger
                (24 px, was 20); at the right a wider, LIVE sound wave of the microphone that
                jumps with your voice, like the video page's VOLUME LEVELS wave */}
            {/* Glued to the bottom of the camera panel (y 144 + 649 = 793; was 811, user request) */}
            <Box x={33} y={STRIP_Y} w={994} h={65} border={2} bg={C.bg} />
            <div style={{ ...abs(33, STRIP_Y, 994, 65), display: "flex", alignItems: "center", gap: 10, padding: "0 18px", boxSizing: "border-box" }}>
                <span style={text(16, C.red)}>◎</span>
                <span style={text(24, C.cream80)}>CAM ON</span>
                <span style={{ width: 1, height: 22, background: C.white20, margin: "0 6px", flex: "none" }} />
                <span style={text(16, C.red)}>♦</span>
                <span style={text(24, C.cream80)}>MIC ON</span>
                <div style={{ marginLeft: "auto", width: "42%", height: 41, position: "relative", flex: "none" }}>
                    {/* ×4: a normal speaking voice (≈ 0.03–0.15 loudness) clearly lifts the wave */}
                    <LiveWaveform analyser={micAnalyser} sensitivity={4} />
                </div>
            </div>
            </HalfStretch>

            {/* ── Guidance column ────────────────────────────────────────────
                One full-height section like Video 1's Requirements column (approved):
                from the header line (y 88) down to the footer (y 974) and out to the
                page's right edge, with no blank space around it. Its content keeps
                Figma's spacing, moved up with the section's top (120 → 88). Submit
                sits inside it, at the bottom. */}
            <Box x={GUIDE_X} y={88} w={1440 - GUIDE_X} h={886} border={2} color={C.cream80} bg={C.bg} />
            <Box x={GUIDE_X} y={88} w={1440 - GUIDE_X} h={HEADER_H} border={2} color={C.cream80} />
            {/* Header: left-aligned like every other section header (marker 21 px and text
                53 px in from the section's left edge) and bigger (28 px, was 24), user request */}
            <Anchor at={GUIDE_X}>
                <Marker x={GUIDE_X + HEADER_MARKER_X} y={88 + (HEADER_H - 30) / 2} w={15} h={30} />
                <Label x={GUIDE_X + HEADER_TEXT_X} y={88 + (HEADER_H - 30) / 2 - 1} size={HEADER_SIZE} color={C.cream80}>RECORD YOUR RESPONSE:</Label>
            </Anchor>
            <div style={{ position: "absolute", top: 88 + HEADER_H + 21, ...insetX(GUIDE_X, 1440, 15, 6), display: "flex", flexDirection: "column", gap: 0 }}>
                {GUIDANCE.map((g, i) => column.shown[i] !== null && (
                    <div key={g} style={{ position: "relative", paddingLeft: 15 }}>
                        <span style={{ position: "absolute", left: 0, top: 6, width: 7, height: 21, background: C.cream80 }} />
                        <p style={{ ...text(BODY_SIZE, C.cream80), lineHeight: 1.45, whiteSpace: "normal" }}>
                            {column.shown[i]}
                            {column.active === i && <Cursor w={8} h={18} />}
                        </p>
                    </div>
                ))}
            </div>

            <Box x={GUIDE_X} y={TIPS_Y} w={1440 - GUIDE_X} h={HEADER_H} border={2} color={C.cream80} />
            <Anchor at={GUIDE_X}>
                <Marker x={GUIDE_X + HEADER_MARKER_X} y={TIPS_Y + (HEADER_H - 30) / 2} w={15} h={30} />
                <Label x={GUIDE_X + HEADER_TEXT_X} y={TIPS_Y + (HEADER_H - 30) / 2 - 1} size={HEADER_SIZE} color={C.cream80}>TIPS LIST:</Label>
            </Anchor>
            <div style={{ ...abs(1081, TIPS_Y + HEADER_H + 43, 334, 1), background: "rgba(105,15,35,0.27)" }} />
            <div style={{ position: "absolute", top: TIPS_Y + HEADER_H + 36, ...insetX(GUIDE_X, 1440, 13, 6), display: "flex", flexDirection: "column", gap: 34 }}>
                {TIPS.map((t, j) => {
                    const i = GUIDANCE.length + j;
                    return column.shown[i] !== null && (
                        <div key={t} style={{ display: "flex", gap: 9, alignItems: "flex-start" }}>
                            <span style={{ ...text(32, C.cream90), lineHeight: "30px", width: 16, flex: "none" }}>♦</span>
                            <p style={{ ...text(BODY_SIZE, C.cream80), lineHeight: 1.6, whiteSpace: "normal" }}>
                                {column.shown[i]}
                                {column.active === i && <Cursor w={8} h={18} />}
                            </p>
                        </div>
                    );
                })}
            </div>

            {/* Controls: recording buttons centred under the camera block, Submit centred under the column */}
            <HalfStretch at={CAMERA_CENTER}>
            {/* ── Controls ───────────────────────────────────────────────── */}
            <button
                type="button" className="at-btn"
                disabled={submitted || reviewing}
                onClick={recording ? stopRecording : startRecording}
                style={{
                    ...abs(REC_BUTTONS.left, REC_BUTTONS.y, REC_BUTTONS.w1, REC_BUTTONS.h), background: "rgba(13,13,15,0.8)", border: `3px solid ${C.cream80}`,
                    display: "flex", gap: 10, alignItems: "center", justifyContent: "center", padding: "0 20px",
                }}
            >
                {recording
                    ? <span style={{ ...text(18, C.sysRed) }}>■</span>
                    : <img src={recPlay} alt="" width={20} height={20} />}
                <span style={text(18, C.cream80)}>{recording ? "STOP RECORDING" : "START RECORDING"}</span>
            </button>

            <button
                type="button" className="at-btn"
                disabled={!hasRecording || recording || submitted}
                onClick={() => setMode(reviewing ? "idle" : "reviewing")}
                style={{
                    ...abs(REC_BUTTONS.right, REC_BUTTONS.y, REC_BUTTONS.w2, REC_BUTTONS.h), background: C.bg, border: `3px solid ${C.cream80}`,
                    display: "flex", alignItems: "center", justifyContent: "center", padding: "0 20px",
                }}
            >
                <span style={text(18, C.cream80)}>{reviewing ? "STOP REVIEW" : "REVIEW RESPONSE"}</span>
            </button>
            </HalfStretch>

            {/* Inside the guidance section, at its bottom: centred across the section
                (approved), at the same height as the main button on every other page */}
            <ActionButton
                label="Submit >" w={236} h={60} marker={{ x: 15.5, w: 13.68, h: 31.919 }} bg={C.bg}
                centerX={(GUIDE_X + 1440) / 2}
                disabled={!canSubmit} onClick={handleSubmit}
                title={canSubmit ? undefined : "Record your response first"}
            />

            <SessionFooter />
        </Screen>
    );
}

const mediaStyle: CSSProperties = {
    width: "100%", height: "100%", objectFit: "cover", display: "block", transform: "scaleX(-1)",
    // Slightly washed-out, contrasty CCTV picture.
    filter: "saturate(0.7) contrast(1.12) brightness(0.95)",
};

// ─── Live microphone level (CAM/MIC strip) ────────────────────────────────────

/**
 * A Web Audio analyser on the microphone of `stream`, for the strip's live
 * sound wave (user request). The mic is only analysed, never played back, so
 * there is no echo. The capture pipeline and the recording are not affected.
 */
function useMicAnalyser(stream: MediaStream | null): AnalyserNode | null {
    const [analyser, setAnalyser] = useState<AnalyserNode | null>(null);
    useEffect(() => {
        if (!stream || stream.getAudioTracks().length === 0) return;
        let ctx: AudioContext;
        try {
            ctx = new AudioContext();
        } catch {
            return;
        }
        let cancelled = false;
        try {
            const source = ctx.createMediaStreamSource(stream);
            const node = ctx.createAnalyser();
            node.fftSize = 1024;
            source.connect(node);
            ctx.resume().catch(() => undefined).finally(() => { if (!cancelled) setAnalyser(node); });
        } catch (e) {
            console.warn("[RecordScreen] live mic level unavailable:", e);
        }
        return () => { cancelled = true; ctx.close().catch(() => undefined); };
    }, [stream]);
    return stream ? analyser : null;
}

// ─── Surveillance-cam overlay (approved) ──────────────────────────────────────

const pad2 = (n: number) => String(n).padStart(2, "0");

/** Scanlines, grain, dark edges and a CCTV date stamp over the camera picture. */
function CamOverlay() {
    const cover: CSSProperties = { position: "absolute", inset: 0, pointerEvents: "none" };
    return (
        <>
            <div aria-hidden style={{ ...cover, background: "repeating-linear-gradient(to bottom, rgba(0,0,0,0.28) 0px, rgba(0,0,0,0.28) 1px, transparent 1px, transparent 3px)" }} />
            <StaticNoise opacity={0.1} res={300} />
            <div aria-hidden style={{ ...cover, background: "radial-gradient(ellipse at 50% 50%, transparent 55%, rgba(0,0,0,0.5) 100%)" }} />
            <div style={{ position: "absolute", left: 75, bottom: 40 }}>
                <CctvClock />
            </div>
        </>
    );
}

/**
 * The one recording status, at the top left of the camera frame (where the old
 * "REC · 00:00" timer was, inside the corner bracket).
 */
function CamStatus({ mode, unavailable }: { mode: Mode; unavailable: boolean }) {
    return (
        <div style={{ position: "absolute", top: 45, left: 38, display: "flex", alignItems: "center", gap: 8 }}>
            {unavailable ? <span style={text(18, C.cream60)}>REC · UNAVAILABLE</span>
                : mode === "recording" ? <RecTimecode />
                : <span style={text(18, C.cream60)}>{mode === "reviewing" ? "▶ PLAYBACK" : "STANDBY"}</span>}
        </div>
    );
}

/** "● REC 00:00:12:08": hours, minutes, seconds and frames (25 per second) since recording started. */
function RecTimecode() {
    const [start] = useState(() => performance.now());
    const [now, setNow] = useState(start);
    useEffect(() => {
        const id = setInterval(() => setNow(performance.now()), 40);
        return () => clearInterval(id);
    }, []);
    const ms = Math.max(0, now - start);
    const total = Math.floor(ms / 1000);
    const frames = Math.floor((ms % 1000) / 40);
    return (
        <>
            <span style={{ ...text(18, "#e31616"), animation: "at-blink 1s step-end infinite" }}>●</span>
            <span style={text(18, "#e31616")}>REC</span>
            <span style={text(18, C.cream80)}>
                {`${pad2(Math.floor(total / 3600))}:${pad2(Math.floor(total / 60) % 60)}:${pad2(total % 60)}:${pad2(frames)}`}
            </span>
        </>
    );
}

/** Live CCTV date/time stamp, e.g. "CAM 01 · 14.12.2026 10:21:33". */
function CctvClock() {
    const [now, setNow] = useState(() => new Date());
    useEffect(() => {
        const id = setInterval(() => setNow(new Date()), 1000);
        return () => clearInterval(id);
    }, []);
    const date = `${pad2(now.getDate())}.${pad2(now.getMonth() + 1)}.${now.getFullYear()}`;
    const time = `${pad2(now.getHours())}:${pad2(now.getMinutes())}:${pad2(now.getSeconds())}`;
    return <span style={text(16, C.cream60)}>{`CAM 01 · ${date} ${time}`}</span>;
}
