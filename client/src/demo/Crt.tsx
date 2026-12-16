// =============================================================================
// Crt — the old CRT-monitor look over every page (approved). Wrapped around the
// current screen by Stage.tsx, so the real app and the page preview both get it.
//
//   • Screen overlay   faint scanlines, a dark tube vignette, a slow bright band
//                      rolling down and a faint irregular flicker.
//   • Glitch bursts    every 8–15 s a short (~0.1 s) glitch: horizontal tears
//                      plus a red/blue colour split (Akira / VHS style). On the
//                      video pages they come more often and hit harder the
//                      angrier the face (crtState.ts, set by VideoScreen).
//   • Page switch      like an old TV: the old page collapses into a bright
//                      horizontal line, then the new page expands from it.
//   • Phosphor glow    soft halo on all text (CSS in theme.ts, class "at-crt").
//
// Everything here is decoration: it never blocks clicks and never changes the
// flow. The effects always run, also when the system asks for reduced motion
// (Windows "Animation effects" off), because they are part of the design.
// =============================================================================

import { isValidElement, useEffect, useRef, useState } from "react";
import type { CSSProperties, ReactNode } from "react";
import { getGlitchEvery, getGlitchLevel } from "./crtState.ts";

/** Page switch timing: collapse of the old page, then expansion of the new one (user requests: 1.5× faster, twice; was 170 + 280 ms). */
const OFF_MS = 75;
const ON_MS = 125;

interface Shown { type: unknown; key: string | null; node: ReactNode }

/** Which page a screen element is: its component plus its React key. */
function identity(node: ReactNode): { type: unknown; key: string | null } {
    return isValidElement(node) ? { type: node.type, key: node.key } : { type: null, key: null };
}

export function CrtScreen({ children }: { children: ReactNode }) {
    const id = identity(children);
    const [shown, setShown] = useState<Shown>({ ...id, node: children });
    const [phase, setPhase] = useState<"on" | "off" | "idle">("on");
    // The newest page, read when the old page has finished collapsing.
    const pending = useRef<Shown>(shown);
    useEffect(() => { pending.current = { ...id, node: children }; });

    const samePage = id.type === shown.type && id.key === shown.key;
    if (samePage) {
        if (children !== shown.node) setShown({ ...id, node: children });
    } else if (phase !== "off") {
        setPhase("off");
    }

    useEffect(() => {
        if (phase === "off") {
            const t = setTimeout(() => { setShown(pending.current); setPhase("on"); }, OFF_MS);
            return () => clearTimeout(t);
        }
        if (phase === "on") {
            const t = setTimeout(() => setPhase("idle"), ON_MS);
            return () => clearTimeout(t);
        }
    }, [phase]);

    // While the old page collapses it stays on screen (and is not clickable).
    const page = samePage ? children : shown.node;
    const switching = phase !== "idle";

    return (
        <div className="at-crt" style={{ position: "absolute", inset: 0, overflow: "hidden" }}>
            <div style={{
                position: "absolute", inset: 0, transformOrigin: "50% 50%",
                animation: phase === "off" ? `at-crt-off ${OFF_MS}ms ease-in forwards`
                    : phase === "on" ? `at-crt-on ${ON_MS}ms ease-out both` : undefined,
                pointerEvents: switching ? "none" : undefined,
            }}>
                <GlitchLayer>{page}</GlitchLayer>
            </div>
            {switching && (
                <div key={phase} aria-hidden style={{
                    position: "absolute", left: 0, right: 0, top: "calc(50% - 1px)", height: 2,
                    background: "#eeeecc", boxShadow: "0 0 14px 4px rgba(238,238,204,0.65)", pointerEvents: "none",
                    animation: phase === "off" ? `at-crt-line-off ${OFF_MS}ms ease-in forwards` : `at-crt-line-on ${ON_MS}ms ease-out forwards`,
                }} />
            )}
            <CrtOverlay />
        </div>
    );
}

// ─── Screen overlay ───────────────────────────────────────────────────────────

const layer: CSSProperties = { position: "absolute", inset: 0, pointerEvents: "none" };

function CrtOverlay() {
    return (
        <div aria-hidden style={layer}>
            {/* Scanlines: a dark line every 3 px */}
            <div style={{ ...layer, background: "repeating-linear-gradient(to bottom, rgba(0,0,0,0.2) 0px, rgba(0,0,0,0.2) 1px, transparent 1px, transparent 3px)" }} />
            {/* Bright band rolling down: one thin (56 px) band every 7 s (user requests:
                rarer again, about like the first version's 9 s, but kept thin) */}
            <div style={{
                position: "absolute", left: 0, right: 0, top: 0, height: 56, pointerEvents: "none",
                background: "linear-gradient(to bottom, transparent, rgba(238,238,204,0.04) 50%, transparent)",
                animation: "at-roll 7s linear infinite",
            }} />
            {/* Faint irregular flicker */}
            <div style={{ ...layer, background: "rgba(238,238,204,0.03)", animation: "at-flicker-tube 5.3s steps(1, end) infinite" }} />
            {/* Darker tube edges */}
            <div style={{ ...layer, background: "radial-gradient(ellipse at 50% 50%, transparent 62%, rgba(0,0,0,0.38) 100%)" }} />
        </div>
    );
}

// ─── Glitch bursts ────────────────────────────────────────────────────────────

interface GlitchFrame { seed: number; tear: number; split: number; dx: number }

/** How often the screen glitches, in ms: calm 8–15 s … livid 2.5–5 s, unless the page set its own rhythm. */
function glitchInterval(level: number, f: number): number {
    const every = getGlitchEvery();
    const min = every ? every[0] : 8000 - 5500 * level;
    const max = every ? every[1] : 15000 - 10000 * level;
    return min + f * (max - min);
}

function GlitchLayer({ children }: { children: ReactNode }) {
    const [frame, setFrame] = useState<GlitchFrame | null>(null);

    useEffect(() => {
        const timers: ReturnType<typeof setTimeout>[] = [];
        let elapsed = 0;
        let f = Math.random();

        const burst = () => {
            const level = getGlitchLevel();
            const frames = 2 + Math.round(2 * level) + (Math.random() < 0.4 ? 1 : 0);
            let t = 0;
            for (let i = 0; i < frames; i++) {
                const g: GlitchFrame = {
                    seed: 1 + Math.floor(Math.random() * 999),
                    // Much milder than before (user request): small tears, a thin colour
                    // split and only a slight sideways shake, even for the angriest faces.
                    tear: (6 + 10 * level) * (0.6 + Math.random() * 0.8),
                    split: 1 + 1.5 * level + Math.random(),
                    dx: (Math.random() - 0.5) * (1.5 + 2.5 * level),
                };
                timers.push(setTimeout(() => setFrame(g), t));
                // Each glitch frame lasts 22–45 ms (twice as fast as before, user request).
                t += 22 + Math.random() * 23;
                // A short gap between some frames makes the glitch stutter.
                if (Math.random() < 0.35) { timers.push(setTimeout(() => setFrame(null), t)); t += 15; }
            }
            timers.push(setTimeout(() => setFrame(null), t));
        };

        // Checked every 250 ms with the CURRENT level, so entering an angry video
        // page speeds the glitches up right away.
        const tick = setInterval(() => {
            elapsed += 250;
            if (elapsed >= glitchInterval(getGlitchLevel(), f)) {
                elapsed = 0;
                f = Math.random();
                burst();
            }
        }, 250);
        return () => { clearInterval(tick); timers.forEach(clearTimeout); };
    }, []);

    return (
        <>
            <svg aria-hidden width="0" height="0" style={{ position: "absolute" }}>
                <filter id="at-glitch" x="-5%" y="0%" width="110%" height="100%" colorInterpolationFilters="sRGB">
                    {/* Horizontal bands of noise → a few bands shift left/right (tears) */}
                    <feTurbulence type="fractalNoise" baseFrequency="0 0.016" numOctaves={1} seed={frame?.seed ?? 1} result="noise" />
                    <feComponentTransfer in="noise" result="bands">
                        <feFuncR type="discrete" tableValues="0.5 0.5 0.5 0.5 0.15 0.5 0.5 0.5 0.9 0.5 0.5 0.5 0.3 0.5 0.5" />
                        <feFuncG type="table" tableValues="0.5 0.5" />
                        <feFuncB type="table" tableValues="0.5 0.5" />
                        <feFuncA type="table" tableValues="1 1" />
                    </feComponentTransfer>
                    <feDisplacementMap in="SourceGraphic" in2="bands" scale={frame?.tear ?? 0} xChannelSelector="R" yChannelSelector="G" result="torn" />
                    {/* Red/blue colour split */}
                    <feColorMatrix in="torn" type="matrix" values="1 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 1 0" result="red" />
                    <feOffset in="red" dx={frame?.split ?? 0} dy="0" result="redShift" />
                    <feColorMatrix in="torn" type="matrix" values="0 0 0 0 0  0 1 0 0 0  0 0 0 0 0  0 0 0 1 0" result="green" />
                    <feColorMatrix in="torn" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 1 0 0  0 0 0 1 0" result="blue" />
                    <feOffset in="blue" dx={-(frame?.split ?? 0)} dy="0" result="blueShift" />
                    <feBlend in="redShift" in2="green" mode="screen" result="redGreen" />
                    <feBlend in="redGreen" in2="blueShift" mode="screen" />
                </filter>
            </svg>
            <div style={{
                position: "absolute", inset: 0,
                filter: frame ? "url(#at-glitch)" : undefined,
                transform: frame ? `translateX(${frame.dx}px)` : undefined,
            }}>
                {children}
            </div>
        </>
    );
}
