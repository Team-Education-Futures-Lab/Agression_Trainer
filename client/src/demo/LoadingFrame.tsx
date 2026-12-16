// =============================================================================
// LoadingFrame — the console "LOADING SYSTEM" frame (Figma "Loading Screen A").
// The progress bar is stepped by useProgress() in hooks.ts
// (Figma frames A1…A5 show 2, 5, 9, 13 and 17 blocks).
//
// No TV static here (user request: too much visual clutter on top of the page
// switch); the signal-in static only plays in the video windows.
//
// "Signal acquisition" redesign (user's choice, Akira-style console):
//   • centre: a radar reticle with a red sweep turning over concentric rings,
//     red blips flaring up and fading (SignalRadar);
//   • the progress bar shows all 17 slots (empty ones as faint outlines), with
//     a % readout and an "ACQUIRING SIGNAL" status line + live hex counter;
//   • live telemetry in the frame's corners and serial-code strips along its
//     left and right edges (Telemetry).
// =============================================================================

import { useEffect, useState } from "react";
import type { CSSProperties, ReactNode } from "react";
import { C } from "./theme.ts";
import { abs, absFixed, sectionLine, sxOff, text } from "./layout.ts";
import { Anchor, Cursor, Screen } from "./ui.tsx";
import cornerTl from "./assets/figma/corner-tl.svg";
import cornerTr from "./assets/figma/corner-tr.svg";
import cornerBl from "./assets/figma/corner-bl.svg";
import cornerBr from "./assets/figma/corner-br.svg";
import barLeft from "./assets/figma/bar-left.svg";
import barMiddle from "./assets/figma/bar-middle.svg";
import barRight from "./assets/figma/bar-right.svg";

const MAX_BLOCKS = 17;
/**
 * Everything in the middle (radar, title, bar, status) sits this much lower than
 * Figma's title line (519), so the group is balanced in the console box.
 */
export const CONTENT_DY = 60;

const BLOCK_X = 549;
const BLOCK_STRIDE = 20.98;
/** Half the width of a full 17-block bar. */
const BAR_HALF = ((MAX_BLOCKS - 1) * BLOCK_STRIDE + 14.349) / 2;

const cornerBox = (left: string, top: number, w: number, h: number): CSSProperties => ({
    position: "absolute", left, top, width: w, height: h,
    display: "flex", alignItems: "center", justifyContent: "center",
});

interface LoadingFrameProps {
    /** Centre title, e.g. "LOADING SYSTEM". Omit to show only `children`. */
    label?: string;
    /** Number of progress blocks (0–17). */
    blocks?: number;
    /** Left edge of the progress bar (Results Loading A5 starts at 544). */
    blockX?: number;
    /** Show the radar reticle (off while a message is typed in the middle). */
    radar?: boolean;
    children?: ReactNode;
}

export function LoadingFrame({ label, blocks = 0, blockX = BLOCK_X, radar = true, children }: LoadingFrameProps) {
    const progress = blocks > 0;
    const percent = Math.round((Math.min(blocks, MAX_BLOCKS) / MAX_BLOCKS) * 100);
    return (
        <Screen>
            {/* Outer 3 px frame and inner console box */}
            <div style={{ ...abs(0, 0, 1440, 1024), ...sectionLine(0, 0, 1440, 1024) }} />
            <div style={{ ...abs(74, 113, 1290, 852), ...sectionLine(74, 113, 1290, 852) }} />

            {/* Corner brackets — exact size, anchored to the inner box (x 74 → 1364) */}
            <img src={cornerTl} alt="" width={116} height={115}
                 style={{ position: "absolute", left: sxOff(74, 45), top: 153, width: 116, height: 115 }} />
            <div style={{ ...cornerBox(sxOff(74, 45), 801.37, 116.279, 115.151) }}>
                <img src={cornerBl} alt="" width={115} height={116} style={{ width: 115.151, height: 116.279, transform: "rotate(-90deg)", flex: "none" }} />
            </div>
            <div style={{ ...cornerBox(sxOff(1364, -160.35), 153, 115.349, 115.367) }}>
                <img src={cornerTr} alt="" width={115} height={115} style={{ width: 115.367, height: 115.349, transform: "rotate(90deg)", flex: "none" }} />
            </div>
            <div style={{ ...cornerBox(sxOff(1364, -160.35), 801.37, 115.351, 115.151) }}>
                <img src={cornerBr} alt="" width={115} height={115} style={{ width: 115.351, height: 115.151, transform: "rotate(180deg)", flex: "none" }} />
            </div>

            {/* Red top bars — the end pieces keep their shape, the middle bar stretches */}
            <img src={barLeft} alt="" width={62} height={42} style={{ position: "absolute", left: sxOff(74, 0), top: 34, width: 62, height: 42 }} />
            <img src={barMiddle} alt="" width={1167} height={42}
                 style={{ position: "absolute", left: sxOff(74, 62), top: 34, width: `calc(1290px * var(--kx, 1) - 123px)`, height: 42 }} />
            <img src={barRight} alt="" width={61} height={42} style={{ position: "absolute", left: sxOff(1364, -61), top: 34, width: 61, height: 42 }} />

            <Telemetry />
            {radar && <SignalRadar />}

            {label && (
                <p style={{ ...abs(721 - 300, 519 + CONTENT_DY, 600, 40), ...text(36, C.white), textAlign: "center" }}>{label}</p>
            )}

            {/* Progress bar — all 17 slots (empty ones as faint outlines); blocks keep their
                size; the full bar is centred under the title, with the % to its right */}
            {progress && Array.from({ length: MAX_BLOCKS }, (_, i) => (
                <div key={i} style={{
                    position: "absolute", top: 586 + CONTENT_DY, width: 14.349, height: 31.919, boxSizing: "border-box",
                    left: sxOff(blockX + BAR_HALF, -BAR_HALF + i * BLOCK_STRIDE),
                    ...(i < blocks ? { background: C.cream80 } : { border: "1px solid rgba(238,238,204,0.22)" }),
                }} />
            ))}
            {progress && (
                <>
                    <span style={{
                        position: "absolute", top: 584 + CONTENT_DY, left: sxOff(blockX + BAR_HALF, BAR_HALF + 20),
                        ...text(28, C.cream),
                    }}>{`${percent}%`}</span>
                    <StatusLine x={blockX + BAR_HALF} />
                </>
            )}

            {children}
        </Screen>
    );
}

// ─── Status line under the bar ────────────────────────────────────────────────

/** "> ACQUIRING SIGNAL · 0x00A3 ▮" with a hex counter that keeps climbing. */
function StatusLine({ x }: { x: number }) {
    const [count, setCount] = useState(0x00a0);
    useEffect(() => {
        const id = setInterval(() => setCount(c => (c + 1 + Math.floor(Math.random() * 6)) & 0xffff), 90);
        return () => clearInterval(id);
    }, []);
    return (
        <p style={{ ...abs(x - 300, 636 + CONTENT_DY, 600, 26), ...text(18, C.cream60), textAlign: "center" }}>
            {`> ACQUIRING SIGNAL · 0x${count.toString(16).toUpperCase().padStart(4, "0")}`}
            <Cursor w={9} h={16} />
        </p>
    );
}

// ─── Radar reticle ────────────────────────────────────────────────────────────

/** Radar size (page px) and centre: above the title, centred on the page. */
const RADAR = 300;
const RADAR_R = 132;
const RADAR_TOP = 196 + CONTENT_DY;
const RED = "227,22,22";
const CREAM = "238,238,204";

interface Blip { id: number; x: number; y: number }

/**
 * Radar reticle (exact size, centred): bearing ticks turning slowly, rings and a
 * crosshair in cream, a red sweep turning every 2.6 s, and red blips that flare
 * up at random points and fade, like contacts being found.
 */
function SignalRadar() {
    const [blips, setBlips] = useState<Blip[]>([]);
    useEffect(() => {
        let n = 0;
        const id = setInterval(() => {
            const a = Math.random() * Math.PI * 2;
            const r = 25 + Math.random() * (RADAR_R - 35);
            const blip = { id: n++, x: Math.cos(a) * r, y: Math.sin(a) * r };
            setBlips(list => [...list.slice(-5), blip]);
        }, 650);
        return () => clearInterval(id);
    }, []);

    const ticks = Array.from({ length: 72 }, (_, i) => {
        const a = (i * 5 * Math.PI) / 180;
        const long = i % 6 === 0;
        const r1 = RADAR_R + 6;
        const r2 = RADAR_R + (long ? 18 : 11);
        return <line key={i} x1={Math.sin(a) * r1} y1={-Math.cos(a) * r1} x2={Math.sin(a) * r2} y2={-Math.cos(a) * r2}
                     stroke={`rgba(${CREAM},${long ? 0.7 : 0.35})`} strokeWidth={long ? 1.5 : 1} />;
    });
    const half = RADAR / 2;
    return (
        <Anchor at={721}>
            <div aria-hidden style={{ ...absFixed(721 - half, RADAR_TOP, RADAR, RADAR), pointerEvents: "none" }}>
                {/* Red sweep: a fading trail behind a bright leading edge */}
                <div style={{
                    position: "absolute", left: half - RADAR_R, top: half - RADAR_R, width: 2 * RADAR_R, height: 2 * RADAR_R,
                    borderRadius: "50%", animation: "at-spin 2.6s linear infinite",
                    background: `conic-gradient(from 0deg, rgba(${RED},0) 0deg, rgba(${RED},0) 280deg, rgba(${RED},0.42) 358deg, rgba(255,60,40,0.95) 360deg)`,
                }} />
                <svg width={RADAR} height={RADAR} viewBox={`${-half} ${-half} ${RADAR} ${RADAR}`} style={{ position: "absolute", inset: 0, overflow: "visible" }}>
                    <g style={{ animation: "at-spin 40s linear infinite reverse", transformOrigin: "0 0" }}>{ticks}</g>
                    <circle r={RADAR_R} fill="none" stroke={`rgba(${CREAM},0.8)`} strokeWidth={1.5} />
                    <circle r={RADAR_R * 0.68} fill="none" stroke={`rgba(${CREAM},0.35)`} strokeWidth={1} strokeDasharray="3 5" />
                    <circle r={RADAR_R * 0.36} fill="none" stroke={`rgba(${CREAM},0.35)`} strokeWidth={1} />
                    {[[-1, 0], [1, 0], [0, -1], [0, 1]].map(([dx, dy]) => (
                        <line key={`${dx}${dy}`} x1={dx * 12} y1={dy * 12} x2={dx * RADAR_R} y2={dy * RADAR_R}
                              stroke={`rgba(${CREAM},0.3)`} strokeWidth={1} />
                    ))}
                    {(["000", "090", "180", "270"] as const).map((label, i) => {
                        const a = (i * Math.PI) / 2;
                        const r = RADAR_R + 30;
                        return <text key={label} x={Math.sin(a) * r} y={-Math.cos(a) * r + 4} textAnchor="middle"
                                     fill={`rgba(${CREAM},0.45)`} style={{ fontFamily: "'Share Tech Mono', monospace", fontSize: 11 }}>{label}</text>;
                    })}
                </svg>
                {/* Contacts */}
                {blips.map(b => (
                    <span key={b.id} style={{
                        position: "absolute", left: half + b.x - 3, top: half + b.y - 3, width: 6, height: 6,
                        background: `rgb(${RED})`, boxShadow: `0 0 8px rgba(${RED},0.9)`,
                        animation: "at-blip 1.8s ease-out forwards",
                    }} />
                ))}
                {/* Centre */}
                <span className="at-pulse" style={{ position: "absolute", left: half - 4, top: half - 4, width: 8, height: 8, background: `rgb(${RED})` }} />
            </div>
        </Anchor>
    );
}

// ─── Telemetry and serial strips ──────────────────────────────────────────────

/** Pseudo-random 0…1 for a tick number, so readouts jump like live data. */
const jitter = (n: number) => {
    const v = Math.sin(n * 12.9898) * 43758.5453;
    return v - Math.floor(v);
};

const SERIAL = "SERIAL 0005559845 AA  ···  AT-07  ···  LINK ▮▮▮▯  ···  ﾘﾂΞ-4F  ···  CH 03  ···  0x3F2A";

/**
 * Live readouts in the four corners of the console box (exact size, hugging its
 * edges) and vertical serial-code strips along its left and right sides.
 */
function Telemetry() {
    const [t, setT] = useState(0);
    useEffect(() => {
        const id = setInterval(() => setT(v => v + 1), 140);
        return () => clearInterval(id);
    }, []);
    const small = (color: string): CSSProperties => ({ ...text(14, color), whiteSpace: "nowrap" });
    const hex = (0x3f2a + t * 7).toString(16).toUpperCase().slice(-4);
    const az = (41 + 6 * Math.sin(t * 0.05)).toFixed(1);
    const sync = (0.8 + 0.18 * jitter(t)).toFixed(3);
    const freq = (88.4 + 0.08 * Math.sin(t * 0.3)).toFixed(2);
    const gain = (jitter(t + 7) * 9.99).toFixed(2);
    const strip: CSSProperties = {
        ...text(12, "rgba(238,238,204,0.35)"), writingMode: "vertical-rl", whiteSpace: "nowrap", letterSpacing: 2,
        position: "absolute", top: 300, height: 480, overflow: "hidden",
    };
    return (
        <>
            <Anchor at={74}>
                <span style={{ ...absFixed(74 + 46, 124), ...small(C.cream60) }}>{`AT-SYS //0x${hex} · FREQ ${freq} MHZ`}</span>
                <span style={{ ...absFixed(74 + 46, 934), ...small("rgba(238,238,204,0.45)") }}>{`SN 0005559845 AA · GAIN ${gain} DB`}</span>
                <span style={{ ...strip, left: 74 + 14, transform: "rotate(180deg)" }}>{SERIAL}</span>
            </Anchor>
            <Anchor at={1364}>
                <span style={{ ...absFixed(1364 - 46 - 460, 124, 460), ...small(C.cream60), textAlign: "right" }}>{`NODE 07 · AZ ${az}° · SYNC ${sync}`}</span>
                <span style={{ ...absFixed(1364 - 46 - 460, 934, 460), ...small(`rgba(${RED},0.8)`), textAlign: "right" }}>{`ﾘﾂΞ-4F // ${t % 2 ? "▮" : "▯"} REC CH 03`}</span>
                <span style={{ ...strip, left: 1364 - 28 }}>{SERIAL}</span>
            </Anchor>
        </>
    );
}
