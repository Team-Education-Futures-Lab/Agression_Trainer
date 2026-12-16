// =============================================================================
// Loading variant L3 — "TARGET LOCK" (design proposal, not wired into the flow
// yet). An Akira-style targeting HUD: loading = the system locking on.
//
//   • thin crosshair lines across the whole screen and scope rulers along the
//     top and left edges;
//   • a big reticle in the middle: turning arc segments and a dashed ring,
//     four brackets that close in as loading progresses (red once locked) and
//     a pulsing red core, with a "TGT // SIGNAL" call-out;
//   • left: input-gain meters jumping; right: a huge red %, "SIGNAL LOCK" and
//     a hex counter;
//   • bottom: the title, a katakana subtitle and a progress line with a red
//     playhead.
//
// Preview: demo.html?preview=variants-loading&v=3
// =============================================================================

import { useEffect, useState } from "react";
import { C } from "../theme.ts";
import { abs, absFixed, sx, text } from "../layout.ts";
import { Anchor, Screen } from "../ui.tsx";

const RED = "#e31616";
const CREAM = "238,238,204";
const CX = 720;
const CY = 450;
const R = 250;

export function LoadingTargetLock({ label = "LOADING SYSTEM", blocks = 0 }: { label?: string; blocks?: number }) {
    const progress = Math.min(blocks, 17) / 17;
    const locked = progress >= 1;
    const [tick, setTick] = useState(0);
    const [gains, setGains] = useState([0.4, 0.6, 0.3, 0.7, 0.5]);
    useEffect(() => {
        const id = setInterval(() => {
            setTick(t => t + 1);
            setGains(g => g.map(v => Math.max(0.08, Math.min(1, v + (Math.random() - 0.5) * 0.35))));
        }, 120);
        return () => clearInterval(id);
    }, []);

    // Brackets start wide and close in on the core as loading progresses.
    const bracketScale = 1 - 0.68 * progress;
    const half = R + 40;
    const ticks = Array.from({ length: 36 }, (_, i) => {
        const a = (i * 10 * Math.PI) / 180;
        const long = i % 9 === 0;
        return <line key={i} x1={Math.sin(a) * R} y1={-Math.cos(a) * R} x2={Math.sin(a) * (R + (long ? 18 : 9))} y2={-Math.cos(a) * (R + (long ? 18 : 9))}
                     stroke={`rgba(${CREAM},${long ? 0.8 : 0.4})`} strokeWidth={long ? 2 : 1} />;
    });
    const arcs = [0, 120, 240].map(start => {
        const a0 = ((start - 25) * Math.PI) / 180;
        const a1 = ((start + 25) * Math.PI) / 180;
        const r = R - 25;
        return <path key={start} d={`M ${Math.sin(a0) * r} ${-Math.cos(a0) * r} A ${r} ${r} 0 0 1 ${Math.sin(a1) * r} ${-Math.cos(a1) * r}`}
                     fill="none" stroke={`rgba(${CREAM},0.85)`} strokeWidth={4} />;
    });
    const bracket = (dx: number, dy: number) => {
        const d = 200;
        return <path key={`${dx}${dy}`} d={`M ${dx * d} ${dy * (d - 34)} L ${dx * d} ${dy * d} L ${dx * (d - 34)} ${dy * d}`}
                     fill="none" stroke={locked ? RED : `rgba(${CREAM},0.9)`} strokeWidth={3} vectorEffect="non-scaling-stroke" />;
    };

    return (
        <Screen outer>
            {/* Crosshair lines and scope rulers */}
            <div aria-hidden style={{ ...abs(0, CY, 1440, 1), background: `rgba(${CREAM},0.14)` }} />
            <div aria-hidden style={{ position: "absolute", left: sx(CX), top: 0, width: 1, height: 1024, background: `rgba(${CREAM},0.14)` }} />
            {Array.from({ length: 71 }, (_, i) => (
                <div key={`t${i}`} aria-hidden style={{ ...abs(20 + i * 20, 24, 1, i % 5 === 0 ? 16 : 8), background: `rgba(${CREAM},${i % 5 === 0 ? 0.6 : 0.3})` }} />
            ))}
            {Array.from({ length: 48 }, (_, i) => (
                <div key={`l${i}`} aria-hidden style={{ position: "absolute", left: 24, top: 40 + i * 20, width: i % 5 === 0 ? 16 : 8, height: 1, background: `rgba(${CREAM},${i % 5 === 0 ? 0.6 : 0.3})` }} />
            ))}

            {/* Reticle */}
            <Anchor at={CX}>
                <svg width={2 * half} height={2 * half} viewBox={`${-half} ${-half} ${2 * half} ${2 * half}`} aria-hidden
                     style={{ ...absFixed(CX - half, CY - half, 2 * half, 2 * half), overflow: "visible" }}>
                    <circle r={R} fill="none" stroke={`rgba(${CREAM},0.45)`} strokeWidth={1.5} />
                    {ticks}
                    <g style={{ animation: "at-spin 10s linear infinite", transformOrigin: "0 0" }}>{arcs}</g>
                    <g style={{ animation: "at-spin 16s linear infinite reverse", transformOrigin: "0 0" }}>
                        <circle r={R - 55} fill="none" stroke={`rgba(${CREAM},0.35)`} strokeWidth={1.5} strokeDasharray="2 9" />
                    </g>
                    <g style={{ transform: `scale(${bracketScale})`, transformOrigin: "0 0", transition: "transform 0.5s ease-out" }}>
                        {bracket(-1, -1)}{bracket(1, -1)}{bracket(-1, 1)}{bracket(1, 1)}
                    </g>
                    <rect x={-9} y={-9} width={18} height={18} fill={RED} transform="rotate(45)"
                          style={{ animation: "at-lockpulse 1s ease-in-out infinite", filter: `drop-shadow(0 0 8px rgba(227,22,22,0.9))` }} />
                    <path d={`M 120 -120 L 200 -200 L 300 -200`} fill="none" stroke={`rgba(${CREAM},0.6)`} strokeWidth={1} />
                    <text x={206} y={-210} fill={`rgba(${CREAM},0.85)`} style={{ fontFamily: "'Share Tech Mono', monospace", fontSize: 15 }}>TGT // SIGNAL NODE 07</text>
                </svg>
            </Anchor>

            {/* Left: input gain meters */}
            <Anchor at={0}>
                <p style={{ ...absFixed(84, 346), ...text(18, C.cream60) }}>INPUT GAIN</p>
                {gains.map((g, i) => (
                    <div key={i}>
                        <div style={{ ...absFixed(88 + i * 34, 390, 18, 220), border: `1px solid rgba(${CREAM},0.3)`, boxSizing: "border-box" }} />
                        <div style={{ ...absFixed(88 + i * 34 + 3, 390 + 220 - 3 - g * 214, 12, g * 214), background: g > 0.85 ? RED : C.cream80, transition: "all 0.12s" }} />
                        <p style={{ ...absFixed(90 + i * 34, 618), ...text(16, C.cream60) }}>{"ΣΔΨΦЖ"[i]}</p>
                    </div>
                ))}
            </Anchor>

            {/* Right: big % */}
            <Anchor at={1440}>
                <p style={{ ...absFixed(1440 - 80 - 340, 300, 340), ...text(112, RED), textAlign: "right", textShadow: "0 0 16px rgba(227,22,22,0.6)" }}>
                    {`${Math.round(progress * 100)}%`}
                </p>
                <p style={{ ...absFixed(1440 - 80 - 340, 432, 340), ...text(26, C.cream), textAlign: "right" }}>{locked ? "SIGNAL LOCKED" : "SIGNAL LOCK"}</p>
                <p style={{ ...absFixed(1440 - 80 - 340, 472, 340), ...text(18, C.cream60), textAlign: "right" }}>
                    {`0x${(0x00a0 + tick * 5).toString(16).toUpperCase().padStart(4, "0")} · AZ ${(41 + Math.sin(tick / 12) * 6).toFixed(1)}°`}
                </p>
            </Anchor>

            {/* Bottom: title, subtitle, progress line */}
            <p style={{ ...abs(CX - 400, 770, 800, 44), ...text(36, C.cream), textAlign: "center" }}>{label}</p>
            <p style={{ ...abs(CX - 400, 820, 800, 26), ...text(18, C.cream60), textAlign: "center" }}>
                {locked ? "シグナル捕捉完了 // LOCK CONFIRMED" : "シグナル捕捉中 // LOCKING ON"}
            </p>
            <div style={{ ...abs(120, 890, 1200, 2), background: `rgba(${CREAM},0.3)` }} />
            <div style={{ ...abs(120, 889, 1200 * progress, 4), background: RED, transition: "width 0.5s ease-out", boxShadow: "0 0 8px rgba(227,22,22,0.8)" }} />
            {Array.from({ length: 11 }, (_, i) => (
                <div key={`p${i}`} aria-hidden style={{ ...abs(120 + i * 120, 896, 1, 10), background: `rgba(${CREAM},0.4)` }} />
            ))}
        </Screen>
    );
}
