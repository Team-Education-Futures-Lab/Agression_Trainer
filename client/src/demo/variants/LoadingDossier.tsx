// =============================================================================
// Loading screen L1 — "SUBJECT DOSSIER" (the user's pick of three variants;
// used by every loading-style screen, see screens/LoadingScreens.tsx). Based on
// the user's references (SUBJECT A-34 file, Blade Runner LAPD card): the
// system builds a file on the trainee while it loads.
//
//   • left: the subject's portrait as a 1-bit dithered cream bitmap, scanned
//     top → bottom by a red line, inside corner brackets;
//   • right: data rows (SUBJECT, SESSION, MODULES, MENTAL STATE, THREAT
//     ASSESSMENT, SIGNAL) with live values, and a live signal monitor;
//   • bottom: the title (e.g. "LOADING SYSTEM"), a 48-slot bar, a big % and
//     a scrolling hex dump; footer "PROPERTY OF …" like an ID card.
//   • message mode (queue / error screens, "test completed"): the bottom panel
//     shows console lines or a typed message instead of the bar, with an
//     optional button (RETRY / CANCEL) at its right.
//
// Preview: demo.html?preview=variants-loading&v=1
// =============================================================================

import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { C } from "../theme.ts";
import { abs, absFixed, text } from "../layout.ts";
import { Anchor, Box, ConsoleButton, Cursor, Marker, Screen } from "../ui.tsx";
import { HudSignal } from "../HudGraphics.tsx";
import homeFace from "../assets/figma/home-face.png";

const RED = "#e31616";
const SLOTS = 48;

interface LoadingDossierProps {
    /** Title in the bottom panel, e.g. "LOADING SYSTEM" or "IN QUEUE". */
    label?: string;
    /** Progress (0–17 blocks, as useProgress counts it). Ignored in message mode. */
    blocks?: number;
    /** MENTAL STATE value (default "CALIBRATING"). */
    state?: string;
    /** Something is wrong (errors): MENTAL STATE in red, SIGNAL empty. */
    alert?: boolean;
    /** Message mode: console lines ("> …") in the bottom panel instead of the bar. */
    lines?: string[];
    /** Message mode: free content (e.g. a typed message) in the bottom panel. */
    message?: ReactNode;
    /** Button at the right of the bottom panel (message mode), e.g. RETRY. */
    action?: { label: string; onClick: () => void };
}

export function LoadingDossier({ label = "LOADING SYSTEM", blocks = 0, state = "CALIBRATING", alert = false, lines, message, action }: LoadingDossierProps) {
    const messageMode = lines !== undefined || message !== undefined;
    const progress = Math.min(blocks, 17) / 17;
    const tick = useTick(110);
    const session = `0x${(0x3f2a + tick * 3).toString(16).toUpperCase().slice(-4)}`;
    const signal = alert ? 0 : messageMode ? 3 : Math.round(progress * 5);
    const rows: [string, ReactNode][] = [
        ["SUBJECT", "TRAINEE-07"],
        ["SESSION", session],
        ["MODULES", "FACE · VOICE · POSTURE"],
        ["MENTAL STATE", <span style={{ color: alert ? RED : undefined }}>{state}<Cursor w={12} h={22} color={alert ? RED : undefined} /></span>],
        ["THREAT ASSESSMENT", <span style={{ color: RED, letterSpacing: 6 }}>★★☆</span>],
        ["SIGNAL", <span style={{ letterSpacing: 3 }}>{"▮".repeat(signal) + "▯".repeat(5 - signal)}</span>],
    ];
    const hexDump = Array.from({ length: 26 }, (_, i) => ((tick * 37 + i * 2654435761) >>> 0).toString(16).toUpperCase().slice(-4)).join(" ");

    return (
        <Screen outer>
            {/* Title bar */}
            <Box x={40} y={40} w={1360} h={72} border={2} />
            <Anchor at={40}>
                <Marker x={64} y={58} w={15} h={36} />
                <p style={{ ...absFixed(94, 54), ...text(36, C.cream) }}>SUBJECT // TRAINEE-07</p>
            </Anchor>
            <Anchor at={1400}>
                <p style={{ ...absFixed(1400 - 24 - 520, 64, 520), ...text(18, C.cream60), textAlign: "right" }}>
                    AT-SYS v2.0 · 訓練プロトコル · LINK <span style={{ color: RED }}>▮▮▮▯</span>
                </p>
            </Anchor>

            {/* Portrait */}
            <Box x={40} y={132} w={560} h={560} border={2} />
            <div style={{ ...abs(70, 162, 500, 500), overflow: "hidden" }}>
                <DitherPortrait />
                <div aria-hidden style={{
                    position: "absolute", left: 0, right: 0, height: 2, background: RED,
                    boxShadow: `0 0 10px 2px rgba(227,22,22,0.8)`, animation: "at-scan 2.4s linear infinite",
                }} />
            </div>
            <Anchor at={320}>
                {[[60, 146, 1, 1], [580, 146, -1, 1], [60, 678, 1, -1], [580, 678, -1, -1]].map(([x, y, dx, dy]) => (
                    <span key={`${x}${y}`} aria-hidden style={{
                        ...absFixed(dx > 0 ? x : x - 24, dy > 0 ? y : y - 24, 24, 24),
                        borderLeft: dx > 0 ? `2px solid ${C.cream80}` : undefined, borderRight: dx < 0 ? `2px solid ${C.cream80}` : undefined,
                        borderTop: dy > 0 ? `2px solid ${C.cream80}` : undefined, borderBottom: dy < 0 ? `2px solid ${C.cream80}` : undefined,
                    }} />
                ))}
            </Anchor>
            <Anchor at={600}>
                {/* In the panel's own top-right corner, clear of the portrait's bracket at any width */}
                <p style={{ ...absFixed(600 - 52, 138), ...text(14, C.cream60), letterSpacing: 3 }}>◉◉◉</p>
            </Anchor>

            {/* Data rows */}
            {rows.map(([k, v], i) => {
                const y = 132 + i * 70;
                return (
                    <div key={k}>
                        <Box x={620} y={y} w={780} h={70} border={2} />
                        <Anchor at={620}>
                            <p style={{ ...absFixed(644, y + 20), ...text(26, C.cream) }}>{k}</p>
                        </Anchor>
                        <Anchor at={1400}>
                            <p style={{ ...absFixed(1400 - 24 - 500, y + 20, 500), ...text(26, C.cream), textAlign: "right" }}>{v}</p>
                        </Anchor>
                    </div>
                );
            })}
            <Box x={620} y={572} w={780} h={120} border={2} />
            <div style={{ ...abs(628, 580, 764, 104) }}><HudSignal /></div>

            {/* Progress */}
            <Box x={40} y={712} w={1360} h={212} border={2} />
            <Anchor at={40}>
                <Marker x={64} y={738} w={15} h={36} />
                <p style={{ ...absFixed(94, 734), ...text(36, C.cream) }}>{label}</p>
            </Anchor>
            {messageMode ? (
                <>
                    {/* Message mode: console lines / typed message, and an optional button */}
                    <div style={{
                        position: "absolute", top: 796, height: 116, left: "calc(70px * var(--kx, 1))",
                        width: `calc(1300px * var(--kx, 1) - ${action ? 320 : 0}px)`,
                        display: "flex", flexDirection: "column", gap: 10, overflow: "hidden",
                    }}>
                        {lines?.map((l, i) => (
                            <p key={i} style={{ ...text(24, C.cream80), whiteSpace: "normal" }}>
                                {`> ${l}`}{i === lines.length - 1 && <Cursor w={10} h={20} />}
                            </p>
                        ))}
                        {message}
                    </div>
                    {action && (
                        <Anchor at={1400}>
                            <ConsoleButton
                                x={1400 - 30 - 259} y={818} w={259} h={66} label={action.label} onClick={action.onClick}
                                border={2} bg={C.bg} fontSize={32} marker={{ x: 17, w: 15, h: 35 }}
                            />
                        </Anchor>
                    )}
                </>
            ) : (
                <>
                    <Anchor at={1400}>
                        <p style={{ ...absFixed(1400 - 30 - 300, 718, 300), ...text(64, RED), textAlign: "right" }}>{`${Math.round(progress * 100)}%`}</p>
                    </Anchor>
                    <div style={{ ...abs(70, 806, 1300, 36), display: "flex", gap: 4 }}>
                        {Array.from({ length: SLOTS }, (_, i) => (
                            <span key={i} style={{
                                flex: 1, boxSizing: "border-box",
                                ...(i < Math.round(progress * SLOTS) ? { background: C.cream80 } : { border: "1px solid rgba(238,238,204,0.22)" }),
                            }} />
                        ))}
                    </div>
                    <p style={{ ...abs(70, 862, 1300, 22), ...text(16, "rgba(238,238,204,0.4)"), overflow: "hidden" }}>{hexDump}</p>
                </>
            )}

            {/* Footer */}
            <p style={{ ...abs(40, 940, 1360, 24), ...text(18, "rgba(238,238,204,0.4)"), textAlign: "center" }}>
                ≡ PROPERTY OF AT-SYS · DE-ESCALATION UNIT · 訓練プロトコル ≡
            </p>
        </Screen>
    );
}

/** A counter that ticks every `ms`, for live-looking values. */
function useTick(ms: number): number {
    const [t, setT] = useState(0);
    useEffect(() => {
        const id = setInterval(() => setT(v => v + 1), ms);
        return () => clearInterval(id);
    }, [ms]);
    return t;
}

/** 4×4 ordered-dither thresholds (Bayer matrix), 0…1. */
const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5].map(v => (v + 0.5) / 16);

/** The home-page face as a 1-bit cream bitmap (ordered dither), scaled up with hard pixels. */
function DitherPortrait() {
    const ref = useRef<HTMLCanvasElement | null>(null);
    useEffect(() => {
        const canvas = ref.current;
        const ctx = canvas?.getContext("2d");
        if (!canvas || !ctx) return;
        let cancelled = false;
        const img = new Image();
        img.src = homeFace;
        img.decode().then(() => {
            if (cancelled) return;
            const w = 150;
            const h = Math.round((img.naturalHeight / img.naturalWidth) * w);
            canvas.width = w;
            canvas.height = h;
            ctx.drawImage(img, 0, 0, w, h);
            const data = ctx.getImageData(0, 0, w, h);
            const d = data.data;
            for (let y = 0; y < h; y++) {
                for (let x = 0; x < w; x++) {
                    const i = (y * w + x) * 4;
                    const lum = (0.3 * d[i] + 0.59 * d[i + 1] + 0.11 * d[i + 2]) / 255;
                    const on = d[i + 3] > 40 && lum * 1.15 > BAYER[(y % 4) * 4 + (x % 4)];
                    d[i] = 238; d[i + 1] = 238; d[i + 2] = 204; d[i + 3] = on ? 235 : 0;
                }
            }
            ctx.putImageData(data, 0, 0);
        }).catch(() => undefined);
        return () => { cancelled = true; };
    }, []);
    return (
        <canvas ref={ref} aria-hidden style={{
            position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "contain",
            imageRendering: "pixelated", filter: "drop-shadow(0 0 6px rgba(238,238,204,0.35))",
        }} />
    );
}
