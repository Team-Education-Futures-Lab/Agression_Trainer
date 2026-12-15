// =============================================================================
// VideoScreen — the aggressive-encounter video pages.
//
//   First video  → Figma "Page 1 - Ver 2" (402:1310): large video window.
//   Later videos → Figma "Page 2/3/4 - Ver 2" (391:1334 …): smaller window with
//                  the HUD panels (terrain, sphere, volume levels, stats).
//
// Behaviour
//   • The face GIF and voice clip are chosen by the clip's aggression level
//     (faceVideos.ts). The GIF loops while the voice clip plays, then freezes
//     on its current frame. No file → empty grid + "NO SIGNAL".
//   • The voice clip's text (Dutch + English, per aggression level) is typed
//     out in the VIDEO TRANSCRIPT panel.
//   • RECORD ANSWER is disabled until the voice clip has finished.
//   • Rewind (bottom-right of the video window) plays the ≤ 1 s loading
//     sequence, then restarts voice + face from the beginning (no page reload,
//     so the session and earlier recordings are kept).
//   • Effects (approved): TV static "finds the signal" when the face starts;
//     the CRT glitches get stronger with the face's anger (crtState.ts); on
//     Videos 2–4 the HUD sphere rotates, the terrain slowly changes shape
//     (HudGraphics.tsx) and the CURRENT STATS bars flicker.
// =============================================================================

import { useEffect, useRef, useState } from "react";
import type { ClipData } from "@ar-training/shared";
import { C } from "../theme.ts";
import { abs, COUNTER_GAP, insetX, text } from "../layout.ts";
import { useTypewriter } from "../hooks.ts";
import { ActionButton, Anchor, AppHeader, Box, Cursor, Grid, Label, Marker, Screen, SessionFooter } from "../ui.tsx";
import { getFaceMedia } from "../faceVideos.ts";
import type { FaceMediaInfo } from "../faceVideos.ts";
import { getGifDurationMs } from "../gifDuration.ts";
import { GifPlayer } from "../GifPlayer.tsx";
import { LiveWaveform } from "../LiveWaveform.tsx";
import { setTypingSilent, setVideoPlaying } from "../typingSound.ts";
import { setGlitchLevel } from "../crtState.ts";
import { HudSphere, HudTerrain } from "../HudGraphics.tsx";
import { SignalStatic } from "../StaticNoise.tsx";
import { RewindLoadingScreen } from "./LoadingScreens.tsx";

interface VideoScreenProps {
    clip: ClipData;
    /** 1-based number of this video in the session. */
    videoNumber: number;
    onRecord: () => void;
}

export function VideoScreen({ clip, videoNumber, onRecord }: VideoScreenProps) {
    const face = getFaceMedia(clip);
    // Without a playable face there is nothing to wait for.
    const [ended, setEnded] = useState(face.visual === null);
    const [rewinding, setRewinding] = useState(false);
    const [playKey, setPlayKey] = useState(0);
    // Web Audio analyser of the playing voice clip; drives the live VOLUME LEVELS wave.
    const [analyser, setAnalyser] = useState<AnalyserNode | null>(null);

    // No typing sound on the video pages (user request), also after the voice ends.
    useEffect(() => {
        setTypingSilent(true);
        return () => setTypingSilent(false);
    }, []);

    // Screen glitches scale with the face's anger (approved): Neutral 0 … Livid 1.
    useEffect(() => {
        setGlitchLevel((face.level - 1) / 4);
        return () => setGlitchLevel(0);
    }, [face.level]);

    if (rewinding) {
        return <RewindLoadingScreen onDone={() => { setRewinding(false); setPlayKey(k => k + 1); }} />;
    }

    const large = videoNumber === 1;
    // Sound-wave drama (approved): 0 for Neutral … 1 for Livid.
    const waveIntensity = (face.level - 1) / 4;
    const L = large ? LARGE : STANDARD;

    return (
        <Screen>
            <AppHeader
                variant={large ? "large" : "small"} status={<>VIDEO:<span style={{ marginLeft: COUNTER_GAP }}>{videoNumber}</span></>} statusSize={36}
                statusMarkerX={L.status.markerX} statusTextX={L.status.textX} statusY={L.status.y}
                statusCenter={L.statusCenter} centerText={!large}
            />

            <Grid {...L.grid} />

            {/* Video window: takes the same share of the video area as in Figma (≈ 93 % of the width,
                ≈ 92 % of the height), so a gap stays around it and the grid shows through; on wide
                screens it becomes wider rather than square */}
            <Box {...L.window} border={4} color={C.cream60} style={{ overflow: "hidden", ...WINDOW_LINE }}>
                <FaceMedia key={playKey} face={face} onEnded={() => setEnded(true)} onAnalyser={setAnalyser} />
                {/* Fine scanlines over the picture: "old monitor" look (user's choice) */}
                <div aria-hidden style={FACE_SCANLINES} />
                {/* Signal-in static: the picture "tunes in" when the face starts (approved) */}
                {/* Finer static (4 blocks for every block before) that holds 150 ms and fades
                    out over 250 ms (user requests). The only place this static is used. */}
                <SignalStatic key={`signal-${playKey}`} strength={0.8} holdMs={150} fadeMs={250} res={360} />
            </Box>
            {/* Replay: on the window's bottom-right corner, as a tape-deck REW key (user's choice) */}
            <Anchor at={L.window.x + L.window.w}>
                <button
                    type="button" className="at-btn at-rew" aria-label="Replay video" title="Replay video"
                    onClick={() => setRewinding(true)}
                    style={{ ...abs(L.rewind.x, L.rewind.y, 137, 83), background: C.bg, border: "1px solid rgba(238,238,204,0.35)", padding: 0 }}
                >
                    <RewKey key={playKey} running={!ended} />
                </button>
            </Anchor>

            {/* Transcript */}
            {L.transcriptBars.map((b, i) => <Box key={i} {...b} color={C.cream60} />)}
            <Anchor at={L.leftCenter}>
                <Marker x={L.transcriptTitleX} y={735} w={15} h={27} />
                <Label x={L.transcriptTitleX + 19} y={735} size={24}>VIDEO TRANSCRIPT:</Label>
            </Anchor>
            <Box {...L.transcriptBox} border={2} color={C.cream60} />
            <Transcript key={playKey} text={face.transcript} x={L.transcriptTextX} y={L.transcriptTextY} w={L.transcriptTextW} size={L.transcriptSize} />

            {large
                ? <RequirementsPanel analyser={analyser} intensity={waveIntensity} />
                : <HudPanels analyser={analyser} intensity={waveIntensity} />}

            {/* Own Figma size; same centre point as the main button on every other page */}
            <ActionButton
                label="RECORD ANSWER >" w={354} h={87} marker={{ x: 25, w: 15, h: 35 }} labelX={64}
                disabled={!ended} onClick={onRecord}
                title={ended ? undefined : "Watch the video first"}
            />

            <SessionFooter />
        </Screen>
    );
}

// ─── Layout constants (Figma coordinates) ─────────────────────────────────────

/**
 * The video window's outline (user requests): 75 % of the shared 4 px line,
 * then 75 % of that (≈ 2.25 px). Browsers draw borders in whole pixels, so it
 * is 2 px: 1 px inside + 1 px outside the edge, centred like the other lines.
 */
const WINDOW_LINE_IN = 1;
const WINDOW_LINE_OUT = 1;
const WINDOW_LINE: React.CSSProperties = {
    borderTopWidth: WINDOW_LINE_IN, borderRightWidth: WINDOW_LINE_IN,
    borderBottomWidth: WINDOW_LINE_IN, borderLeftWidth: WINDOW_LINE_IN,
    outlineWidth: WINDOW_LINE_OUT,
};

/**
 * Video 1. The Requirements column takes 40 % of the page width (x 864 → 1440,
 * approved), so the video area is 0 → 864. The window keeps Figma's share of
 * that area (about 92 % of its width, 4 % margins), so the grid shows around it.
 */
const LARGE_SPLIT = 864;
/** Width of the CURRENT STATS section (Videos 2–4). */
const STATS_W = 277;
/**
 * "Old monitor" look of the face (user's choice):
 *   • pixelation: frames drawn 280 px wide (the GIFs are 640) and scaled up with
 *     hard edges, so each pixel shows as a ~2 px block;
 *   • a soft phosphor glow around the bright face, and a faint red / cyan fringe;
 *   • fine scanlines over the window (FACE_SCANLINES).
 */
const FACE_PIXEL_WIDTH = 280;
const FACE_MONITOR: React.CSSProperties = {
    imageRendering: "pixelated",
    filter: [
        "drop-shadow(0 0 7px rgba(255,150,100,0.45))",
        "drop-shadow(1.5px 0 0 rgba(255,40,40,0.35))",
        "drop-shadow(-1.5px 0 0 rgba(60,200,255,0.25))",
        "brightness(1.05)",
    ].join(" "),
};
const FACE_SCANLINES: React.CSSProperties = {
    position: "absolute", inset: 0, pointerEvents: "none",
    background: "repeating-linear-gradient(to bottom, rgba(0,0,0,0.32) 0px, rgba(0,0,0,0.32) 1px, transparent 1px, transparent 3px)",
};
/** Face size inside the video window: slightly smaller than the window (approved). */
const FACE_SCALE = 0.96;
/**
 * Video 1's video window, slightly slimmer than before (approved): 740 wide
 * (was 792), still centred in the 0 → 864 video area, so the grid shows a
 * little more on each side. The replay button stays on its bottom-right corner.
 */
const LARGE_WINDOW = { x: (LARGE_SPLIT - 740) / 2, y: 125, w: 740, h: 557 };
const LARGE = {
    status: { markerX: 1132, textX: 1172, y: 24 },
    grid: { x: 0, y: 88, w: LARGE_SPLIT, h: 633, cellW: 51.2, cellH: 45.125, line: 2, color: C.grid },
    window: LARGE_WINDOW,
    rewind: { x: LARGE_WINDOW.x + LARGE_WINDOW.w - 111, y: 629 },
    // Full-width transcript again: CURRENT STATS was removed from Video 1 (approved).
    transcriptBars: [{ x: 0, y: 721, w: LARGE_SPLIT, h: 54, border: 1 }],
    transcriptTitleX: 325,
    // Ends exactly on the Requirements column's line (x 864), so the lines meet as one.
    transcriptBox: { x: 0, y: 775, w: LARGE_SPLIT, h: 199 },
    // 28 px (approved) so the longest (Livid) text fits the transcript box.
    transcriptTextX: 45, transcriptTextY: 835, transcriptTextW: 800, transcriptSize: 28,
    /** Centre of the video area (transcript title). */
    leftCenter: 432,
    /** Header status: centred at 3/5 of the Requirements column's width (864 + 0.6 × 576). */
    statusCenter: LARGE_SPLIT + 0.6 * (1440 - LARGE_SPLIT),
};

const STANDARD = {
    status: { markerX: 1140, textX: 1180, y: 26 },
    grid: { x: 0, y: 88, w: 730, h: 633, cellW: 36.5, cellH: 45.125, line: 2, color: C.gridFaint },
    window: { x: 27, y: 111, w: 676, h: 586 },
    rewind: { x: 575, y: 631 },
    // The CURRENT STATS title bar is drawn by CurrentStats.
    transcriptBars: [{ x: 0, y: 721, w: 730, h: 54, border: 1 }],
    transcriptTitleX: 250,
    transcriptBox: { x: 0, y: 775, w: 730, h: 199 },
    // 24 px instead of Figma's 32 px so the longest (Livid) text fits the
    // narrower transcript box (approved).
    transcriptTextX: 41, transcriptTextY: 810, transcriptTextW: 683, transcriptSize: 24,
    leftCenter: 365,
    /** Header status: the text "VIDEO: n" (label and number as one) centred over the sphere panel (x 1125 → 1440), user requests. */
    statusCenter: (1125 + 1440) / 2,
};

// ─── Pieces ───────────────────────────────────────────────────────────────────

/**
 * The face in the video window.
 *   GIF  → the level's voice clip (MP3) plays; the GIF loops while it plays and
 *          freezes on its current frame when the clip ends → RECORD unlocks.
 *          No voice clip → the GIF plays one loop (length read from the file).
 *   MP4  → (per-clip override) plays with its own sound.
 */
function FaceMedia({ face, onEnded, onAnalyser }: {
    face: FaceMediaInfo;
    onEnded: () => void;
    /** Receives the analyser of the voice clip once it starts playing (null when gone). */
    onAnalyser: (a: AnalyserNode | null) => void;
}) {
    const videoEl = useRef<HTMLVideoElement | null>(null);
    const audioEl = useRef<HTMLAudioElement | null>(null);
    const audioGraph = useRef<{ ctx: AudioContext; analyser: AnalyserNode } | null>(null);
    const analyserCb = useRef(onAnalyser);
    useEffect(() => { analyserCb.current = onAnalyser; }, [onAnalyser]);
    const endedRef = useRef(onEnded);
    const timerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
    const doneRef = useRef(false);
    useEffect(() => { endedRef.current = onEnded; }, [onEnded]);
    const [failed, setFailed] = useState(false);
    const [talking, setTalking] = useState(true);

    // Typing clicks stay silent while the face is talking (approved).
    useEffect(() => {
        setVideoPlaying(talking && !failed && face.visual !== null);
        return () => setVideoPlaying(false);
    }, [talking, failed, face.visual]);

    const visual = face.visual;

    /** The person has finished: freeze the face and unlock RECORD ANSWER. */
    const finish = () => {
        if (doneRef.current) return;
        doneRef.current = true;
        setTalking(false);
        endedRef.current();
    };

    // Start video playback with sound; if the browser blocks it, fall back to muted.
    useEffect(() => {
        const el = videoEl.current;
        if (!el) return;
        el.currentTime = 0;
        el.play().catch(() => {
            el.muted = true;
            el.play().catch(() => endedRef.current());
        });
    }, []);

    // Stop the voice clip, timers and audio graph when leaving the page / rewinding.
    useEffect(() => () => {
        clearTimeout(timerRef.current);
        audioEl.current?.pause();
        if (audioGraph.current) {
            audioGraph.current.ctx.close().catch(() => undefined);
            audioGraph.current = null;
            analyserCb.current(null);
        }
    }, []);

    /**
     * Routes the voice clip through Web Audio so the live sound wave can read its
     * loudness. Created on first play (a user gesture has already happened), once
     * per audio element. If it fails, the voice simply plays without the wave.
     */
    const connectAnalyser = (a: HTMLAudioElement) => {
        if (audioGraph.current) return;
        try {
            const ctx = new AudioContext();
            const source = ctx.createMediaElementSource(a);
            const analyser = ctx.createAnalyser();
            analyser.fftSize = 1024;
            source.connect(analyser);
            analyser.connect(ctx.destination);
            ctx.resume().catch(() => undefined);
            audioGraph.current = { ctx, analyser };
            analyserCb.current(analyser);
        } catch (e) {
            console.warn("[VideoScreen] live sound wave unavailable:", e);
        }
    };

    /** Called when the first GIF frame is on screen. */
    const startVoice = () => {
        const a = audioEl.current;
        if (face.audio && a) {
            a.currentTime = 0;
            connectAnalyser(a);
            a.play().catch(() => finish());
            return;
        }
        if (visual?.kind === "gif") {
            getGifDurationMs(visual.src)
                .then(ms => { timerRef.current = setTimeout(finish, ms); })
                .catch(() => finish());
        }
    };

    if (!visual || failed) {
        return (
            <div style={{ position: "absolute", inset: 0, display: "flex", alignItems: "center", justifyContent: "center" }}>
                <span style={text(36, C.cream80)}>NO SIGNAL<Cursor w={14} h={30} /></span>
            </div>
        );
    }

    if (visual.kind === "gif") {
        return (
            <>
                <GifPlayer
                    src={visual.src}
                    playing={talking}
                    onStart={startVoice}
                    onError={() => { setFailed(true); finish(); }}
                    pixelWidth={FACE_PIXEL_WIDTH}
                    style={{
                        width: "100%", height: "100%", objectFit: "contain", display: "block",
                        // 4% smaller than the window (approved): the whole face, including the
                        // top of the head and the chin, stays inside the frame with a small margin.
                        transform: `scale(${FACE_SCALE})`, transformOrigin: "50% 50%",
                        ...FACE_MONITOR,
                    }}
                />
                {face.audio && (
                    <audio ref={audioEl} src={face.audio} preload="auto" onEnded={finish} onError={finish} />
                )}
            </>
        );
    }

    return (
        <video
            ref={videoEl}
            src={visual.src}
            playsInline
            preload="auto"
            onEnded={() => endedRef.current()}
            onError={() => { setFailed(true); endedRef.current(); }}
            style={{ width: "100%", height: "100%", objectFit: "contain", display: "block", filter: FACE_MONITOR.filter }}
        />
    );
}

// ─── Replay (REW) key ─────────────────────────────────────────────────────────

/** The rewind glyph, two left-pointing triangles built from square "pixels" (7 rows × 8 columns). */
const REW_PIXELS: [number, number][] = [];
for (let row = 0; row < 7; row++) {
    const d = Math.abs(row - 3);
    for (const offset of [0, 4]) for (let col = d; col < 4; col++) REW_PIXELS.push([offset + col, row]);
}
const REW_PX = 4.6;

/**
 * Tape-deck REW key (user's choice): the rewind glyph in square red pixels with
 * a glow (brighter on hover, theme.ts), corner brackets, the code "REW" and
 * the clip's running timecode (minutes:seconds:frames), which counts while the
 * face is talking and holds when it stops. Restarts with each replay.
 */
function RewKey({ running }: { running: boolean }) {
    const [ms, setMs] = useState(0);
    useEffect(() => {
        if (!running) return;
        const start = performance.now() - ms;
        const id = setInterval(() => setMs(performance.now() - start), 40);
        return () => clearInterval(id);
        // Only (re)start when running changes; `ms` is the value to continue from.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [running]);
    const s = Math.floor(ms / 1000);
    const pad = (n: number) => String(n).padStart(2, "0");
    const code = `${pad(Math.floor(s / 60))}:${pad(s % 60)}:${pad(Math.floor((ms % 1000) / 40))}`;
    const W = 135;
    const H = 81;
    const gx = (W - 8 * REW_PX) / 2;
    const bracket = (x: number, y: number, dx: number, dy: number) => (
        <path key={`${x}${y}`} d={`M ${x + dx * 11} ${y} L ${x} ${y} L ${x} ${y + dy * 11}`} fill="none" stroke="rgba(238,238,204,0.85)" strokeWidth={2} />
    );
    return (
        <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} aria-hidden style={{ position: "absolute", inset: 0, display: "block" }}>
            {bracket(5, 5, 1, 1)}{bracket(W - 5, 5, -1, 1)}{bracket(5, H - 5, 1, -1)}{bracket(W - 5, H - 5, -1, -1)}
            <g className="at-rew-glyph">
                {REW_PIXELS.map(([c, r]) => (
                    <rect key={`${c}-${r}`} x={gx + c * REW_PX} y={12 + r * REW_PX} width={REW_PX - 0.7} height={REW_PX - 0.7} fill="#e31616" />
                ))}
            </g>
            <text x={12} y={H - 11} fill="#e31616" style={{ fontFamily: "'Share Tech Mono', monospace", fontSize: 13 }}>REW</text>
            <text x={W - 12} y={H - 11} textAnchor="end" fill="rgba(238,238,204,0.8)" style={{ fontFamily: "'Share Tech Mono', monospace", fontSize: 13 }}>{code}</text>
        </svg>
    );
}

/** Left edge of the cream bars that start each transcript line (Figma x 20). */
const TRANSCRIPT_BAR_X = 20;
/** Separates the Dutch line from the English line in the transcript text (faceVideos.ts). */
const LINE_BREAK = String.fromCharCode(10);

/**
 * The voice clip's transcript, typed out. The Dutch line and the English
 * translation are separate paragraphs, each starting with its own #EEEECC bar
 * (approved), so the two languages are easy to tell apart.
 */
function Transcript({ text: full, x, y, w, size }: { text: string; x: number; y: number; w: number; size: number }) {
    const shown = useTypewriter(full, 40);
    const boxRef = useRef<HTMLDivElement | null>(null);
    // Keep the line being typed in view when the text is taller than the panel.
    useEffect(() => {
        const el = boxRef.current;
        if (el) el.scrollTop = el.scrollHeight;
    }, [shown]);
    const pad = x - TRANSCRIPT_BAR_X;
    // Line 1 = Dutch, line 2 = English; the English bar appears when its text starts typing.
    const lines = shown.split(LINE_BREAK);
    return (
        <div ref={boxRef} className="at-scroll" style={{
            ...abs(TRANSCRIPT_BAR_X, y, w + pad, 966 - y), overflowY: "auto",
            display: "flex", flexDirection: "column", gap: 10,
        }}>
            {lines.map((line, i) => (
                <div key={i} style={{ position: "relative", paddingLeft: pad }}>
                    {/* Bar as tall as one text line, so the Dutch and English bars stay visibly separate */}
                    <span style={{ position: "absolute", left: 0, top: Math.round(size * 0.08), width: 13, height: Math.round(size * 1.05), background: C.cream80 }} />
                    <p style={{ ...text(size, C.cream), whiteSpace: "pre-wrap", wordBreak: "break-word" }}>{line}</p>
                </div>
            ))}
        </div>
    );
}

/** Page 1 right column: Requirements (40 % of the page) + live VOLUME LEVELS wave. */
function RequirementsPanel({ analyser, intensity }: { analyser: AnalyserNode | null; intensity: number }) {
    const x0 = LARGE_SPLIT;
    const items = [
        "Watch the video to get the context of the aggressive encounter to get the details",
        "Analyze the problem, and proceed to recording your response to the individual",
        "Repeat this process until you have reached the end of the Simulation",
        "Review your results and analyze the offered Feedback",
    ];
    return (
        <>
            <Box x={x0} y={88} w={1440 - x0} h={80} border={1} color={C.cream80} />
            <Box x={x0} y={88} w={1440 - x0} h={886} border={2} color={C.cream70} />
            {/* Heading keeps its size at the column's left; the list uses the column's width */}
            <Anchor at={x0}>
                <Marker x={x0 + HEADER_MARKER_X} y={111} w={15} h={35} />
                <Label x={x0 + HEADER_TEXT_X} y={110} size={32}>REQUIREMENTS:</Label>
            </Anchor>
            <div style={{ position: "absolute", top: 190, ...insetX(x0, 1440, 21, 30), display: "flex", flexDirection: "column", gap: 22 }}>
                {items.map(t => (
                    <div key={t} style={{ position: "relative", paddingLeft: 21 }}>
                        <span style={{ position: "absolute", left: 0, top: 7, width: 8, height: 22, background: C.cream80 }} />
                        <p style={{ ...text(28, C.cream), lineHeight: 1.2, whiteSpace: "normal" }}>{t}</p>
                    </div>
                ))}
            </div>

            {/* VOLUME LEVELS: live sound wave of the voice clip, between the list and RECORD ANSWER.
                Header like REQUIREMENTS (user request): 32 px, marker and text on the same
                vertical lines; the bar is 12 px taller (66) to fit it */}
            <Box x={x0} y={590} w={1440 - x0} h={66} border={1} color={C.cream80} />
            <Anchor at={x0}>
                <Marker x={x0 + HEADER_MARKER_X} y={605} w={15} h={35} />
                <Label x={x0 + HEADER_TEXT_X} y={603} size={32}>VOLUME LEVELS:</Label>
            </Anchor>
            <div style={hudSlot(x0, 1440, 656, 178)}>
                <LiveWaveform analyser={analyser} intensity={intensity} />
            </div>
        </>
    );
}

/** Section headers in the right-hand columns: marker and text this far in from the section's left edge (all aligned, user request). */
const HEADER_MARKER_X = 21;
const HEADER_TEXT_X = 53;

/** Inner area of a HUD section (Figma x0 → x1, top y, height h) minus a 16 px margin. */
const HUD_PAD = 16;
function hudSlot(x0: number, x1: number, y: number, h: number): React.CSSProperties {
    return { position: "absolute", top: y + HUD_PAD, height: h - 2 * HUD_PAD, ...insetX(x0, x1, HUD_PAD, HUD_PAD) };
}

/** Pages 2–4 right column (decorative HUD panels from the prototype). */
function HudPanels({ analyser, intensity }: { analyser: AnalyserNode | null; intensity: number }) {
    return (
        <>
            <Box x={730} y={88} w={395} h={343} border={2} color={C.cream80} />
            <Box x={730} y={494} w={710} h={227} border={2} color={C.cream80} />
            <Box x={1125} y={88} w={315} h={343} border={2} color={C.cream80} />
            <Box x={730} y={88} w={710} h={886} border={2} color={C.cream70} />

            {/* Decorative HUD pictures, now animated (approved, HudGraphics.tsx): no frame; each
                fills its section as far as it can without overflowing (16 px margin), keeping
                the proportions of the Figma pictures they replace */}
            <div style={{ ...hudSlot(730, 1125, 88, 343), opacity: 0.92 }}>
                <HudTerrain />
            </div>
            <div style={hudSlot(1125, 1440, 88, 343)}>
                <HudSphere />
            </div>

            {/* Same size as on Video 1 (32 px) and on the same vertical lines as CURRENT STATS
                below it (user request) */}
            <Anchor at={730}>
                <Marker x={730 + HEADER_MARKER_X} y={445} w={15} h={35} />
                <Label x={730 + HEADER_TEXT_X} y={443} size={32}>VOLUME LEVELS:</Label>
            </Anchor>
            {/* Live sound wave of the voice clip (approved) */}
            <div style={hudSlot(730, 1440, 494, 227)}>
                <LiveWaveform analyser={analyser} intensity={intensity} />
            </div>

            <CurrentStats x0={730} showBars />
        </>
    );
}

/**
 * CURRENT STATS: title bar (y 721) and box (y 775 → 974), STATS_W wide, from x0.
 * `showBars` draws the cream stat blocks. Used on Videos 2–4 (Video 1 has no
 * CURRENT STATS section: removed again, approved).
 */
function CurrentStats({ x0, showBars = false }: { x0: number; showBars?: boolean }) {
    // Telemetry (approved): each bar flickers slightly, out of step with the others.
    const bar = (dx: number, y: number, h = 26) => (
        <Marker key={`${dx}-${y}`} x={x0 + dx} y={y} w={12} h={h} color={C.cream80}
                className="at-flicker" style={{ animationDelay: `${-((dx * 7 + y * 13) % 32) / 10}s` }} />
    );
    return (
        <>
            <Box x={x0} y={721} w={STATS_W} h={54} border={2} color={C.cream60} />
            <Box x={x0} y={775} w={STATS_W} h={199} border={2} color={C.cream80} />
            <Anchor at={x0}>
                {/* Marker and text on the same vertical lines as VOLUME LEVELS above (user request);
                    24 px so it fits its 277 px wide section */}
                <Marker x={x0 + HEADER_MARKER_X} y={734} w={15} h={30} />
                <Label x={x0 + HEADER_TEXT_X} y={735} size={24}>CURRENT STATS:</Label>
                {showBars && [bar(20, 796), bar(37, 796), bar(20, 840, 25), bar(37, 840, 25), bar(54, 840, 25), bar(20, 885), bar(20, 930)]}
            </Anchor>
        </>
    );
}
