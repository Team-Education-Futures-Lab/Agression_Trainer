// =============================================================================
// Loading screen L2 — "BOOT TERMINAL" (the user's pick; used by every
// loading-style screen, see screens/LoadingScreens.tsx). The whole screen is
// the machine starting up, like the console monitors in Akira / Edgerunners:
//
//   • a huge "AT//SYS" header and a katakana subtitle, typed out quickly
//     (no block cursor after it: it did not line up, user request);
//   • a boot log (time · status · command + glyph code) typed out quickly
//     from the top line down, WARN lines in red; once the panel is full it
//     scrolls up (user request);
//   • a SYSTEM CHECK list whose modules go from empty brackets [    ] to
//     [ OK ] one by one as loading progresses (user request);
//   • the bar fills block by block: pass `progress` (0…1) from
//     useFillProgress (hooks.ts) rather than the old 5-step `blocks`;
//   • a status block top-right (memory, temperature, uplink, STATUS);
//   • the title, a 64-slot bar and a red % along the bottom.
//   • message mode (queue / error screens, "test completed"): the bottom
//     panel shows console lines or a typed message instead of the bar, with an
//     optional button (RETRY / CANCEL) at its right.
//
// Preview: demo.html?preview=variants-loading&v=2
// =============================================================================

import { useEffect, useState } from "react";
import type { ReactNode } from "react";
import { C } from "../theme.ts";
import { abs, absFixed, text } from "../layout.ts";
import { Anchor, Box, ConsoleButton, Cursor, Marker, Screen } from "../ui.tsx";

const RED = "#e31616";
const SLOTS = 64;
const MODULES = ["FACE TRACKING", "VOICE ANALYSIS", "SPEECH MODEL", "POSTURE MODEL", "CAMERA LINK", "AUDIO LINK", "SESSION SERVER", "SCENARIO DATA"];
const COMMANDS = ["MOUNT /dev/face0", "LOAD FACE_MESH v4.2", "CALIBRATE VOICE_PITCH", "SYNC POSTURE_MODEL", "HANDSHAKE NODE 07",
    "ALLOC BUFFER", "VERIFY SCENARIO_SET", "OPEN UPLINK", "CHECK MIC_GAIN", "INDEX EMOTION_MAP"];
const STATUSES = ["OK", "OK", "OK", "SYNC", "OK", "WARN", "OK", "INIT"];
const KATA = "ｱｲｳｴｵｶｷｸｹｺｻｼｽｾｿﾀﾁﾂﾃﾄﾅﾆﾇﾈﾉﾊﾋﾌﾍﾎﾏﾐﾑﾒﾓﾔﾕﾖﾗﾘﾙﾚﾛﾜ";
const HEADER = "AT//SYS";
const SUBTITLE = "アグレッション・トレーナー  //  DE-ESCALATION PROTOCOL v2.0  //  NODE 07";
/** Typing speed: characters added every TYPE_MS (≈ 190 characters a second). */
const TYPE_MS = 16;
const TYPE_STEP = 3;
const LINE_H = 26;
/** Log lines that fit the panel; after that the log scrolls. */
const VISIBLE = 21;

interface LogLine { id: number; ts: string; status: string; cmd: string; code: string }

const pick = <T,>(list: readonly T[] | string) => list[Math.floor(Math.random() * list.length)];

function makeLine(id: number): LogLine {
    const hex = Math.floor(Math.random() * 0xffff).toString(16).toUpperCase().padStart(4, "0");
    return {
        id,
        ts: (id * 0.037 + Math.random() * 0.01).toFixed(3).padStart(7, "0"),
        status: pick(STATUSES) as string,
        cmd: pick(COMMANDS) as string,
        code: `0x${hex} ${pick(KATA)}${pick(KATA)}`,
    };
}

/** The four columns of a log line, each cut to what has been typed so far (`n` characters in total). */
function partial(l: LogLine, n: number): [string, string, string, string] {
    const parts = [l.ts, l.status, l.cmd, l.code];
    const out: string[] = [];
    let left = n;
    for (const p of parts) {
        out.push(p.slice(0, Math.max(0, left)));
        left -= p.length;
    }
    return out as [string, string, string, string];
}
const lineLength = (l: LogLine) => l.ts.length + l.status.length + l.cmd.length + l.code.length;

interface TypingState { chars: number; lines: LogLine[]; current: LogLine; typed: number }

interface LoadingTerminalProps {
    /** Title in the bottom panel, e.g. "LOADING SYSTEM" or "IN QUEUE". */
    label?: string;
    /** Progress 0…1 (from useFillProgress). Ignored in message mode. */
    progress?: number;
    /** Older 5-step progress (0–17 blocks, useProgress); used when `progress` is not given. */
    blocks?: number;
    /** STATUS value in the top-right block (default "CALIBRATING"). */
    state?: string;
    /** Something is wrong (errors): STATUS in red, the failing module shows [FAIL]. */
    alert?: boolean;
    /** Message mode: how many SYSTEM CHECK modules are [ OK ] (default: all). */
    checks?: number;
    /** Message mode: console lines ("> …") in the bottom panel instead of the bar. */
    lines?: string[];
    /** Message mode: free content (e.g. a typed message) in the bottom panel. */
    message?: ReactNode;
    /** Button at the right of the bottom panel (message mode), e.g. RETRY. */
    action?: { label: string; onClick: () => void };
}

export function LoadingTerminal({
    label = "LOADING SYSTEM", progress: progressIn, blocks = 0, state = "CALIBRATING", alert = false, checks, lines, message, action,
}: LoadingTerminalProps) {
    const messageMode = lines !== undefined || message !== undefined;
    const progress = Math.min(1, Math.max(0, progressIn ?? Math.min(blocks, 17) / 17));

    // Typing: first the header + subtitle, then the boot log, line after line from the top.
    const headerLength = HEADER.length + SUBTITLE.length;
    const [typing, setTyping] = useState<TypingState>(() => ({ chars: 0, lines: [], current: makeLine(0), typed: 0 }));
    useEffect(() => {
        const id = setInterval(() => {
            setTyping(t => {
                if (t.chars < headerLength) return { ...t, chars: t.chars + TYPE_STEP };
                const typed = t.typed + TYPE_STEP;
                if (typed < lineLength(t.current)) return { ...t, typed };
                // Line finished: keep it, start the next one (the oldest scrolls away once full).
                return { ...t, lines: [...t.lines, t.current].slice(-(VISIBLE - 1)), current: makeLine(t.current.id + 1), typed: 0 };
            });
        }, TYPE_MS);
        return () => clearInterval(id);
    }, [headerLength]);
    const header = HEADER.slice(0, typing.chars);
    const subtitle = SUBTITLE.slice(0, Math.max(0, typing.chars - HEADER.length));
    const headerDone = typing.chars >= headerLength;

    // Slow ticker for the status block readouts.
    const [tick, setTick] = useState(0);
    useEffect(() => {
        const id = setInterval(() => setTick(t => t + 1), 200);
        return () => clearInterval(id);
    }, []);

    // One module at a time: module k turns OK once the bar passes k / 8.
    const done = messageMode ? (checks ?? MODULES.length) : Math.floor(progress * MODULES.length);

    const logRow = (l: LogLine, n: number, active: boolean) => {
        const [ts, status, cmd, code] = partial(l, n);
        return (
            <div key={l.id} style={{ display: "flex", gap: 22, height: LINE_H, alignItems: "center", ...text(18, C.cream) }}>
                <span style={{ color: "rgba(238,238,204,0.4)", width: 84, flex: "none" }}>{ts}</span>
                <span style={{ color: l.status === "WARN" ? RED : C.cream60, width: 56, flex: "none" }}>{status}</span>
                <span style={{ flex: "none" }}>{cmd}</span>
                <span style={{ color: "rgba(238,238,204,0.45)" }}>{code}{active && <Cursor w={9} h={16} />}</span>
            </div>
        );
    };

    return (
        <Screen outer>
            {/* Header (typed) */}
            <Anchor at={0}>
                <p style={{ ...absFixed(60, 34), ...text(112, C.cream), letterSpacing: 4 }}>
                    {header}
                </p>
                <p style={{ ...absFixed(66, 176), ...text(22, C.cream60) }}>{subtitle}</p>
            </Anchor>
            <Anchor at={1440}>
                <div style={{ ...absFixed(1440 - 60 - 420, 52, 420), display: "flex", flexDirection: "column", alignItems: "flex-end", gap: 8 }}>
                    <span style={text(18, C.cream60)}>{`MEM 0x${(0x3f2a0000 + tick * 4096).toString(16).toUpperCase()}`}</span>
                    <span style={text(18, C.cream60)}>{`TEMP ${(41 + Math.sin(tick / 9) * 0.8).toFixed(1)}°C · LOAD ${40 + ((tick * 7) % 55)}%`}</span>
                    <span style={text(18, C.cream60)}>UPLINK <span style={{ color: RED }}>{alert ? "▯▯▯▯" : "▮▮▮▯"}</span></span>
                    <span style={text(18, alert ? RED : C.cream)}>{`STATUS: ${state}`}</span>
                </div>
            </Anchor>

            {/* Boot log: typed from the top line down, then scrolling */}
            <Box x={40} y={230} w={900} h={600} border={2} />
            <div style={{ ...abs(40, 230, 900, 600), overflow: "hidden" }}>
                <div style={{ position: "absolute", left: 24, right: 24, top: 18 }}>
                    {typing.lines.map(l => logRow(l, Infinity, false))}
                    {headerDone && logRow(typing.current, typing.typed, true)}
                </div>
            </div>

            {/* System check: [    ] → [ OK ] */}
            <Box x={960} y={230} w={440} h={600} border={2} />
            <Anchor at={960}>
                <Marker x={981} y={252} w={15} h={30} />
                <p style={{ ...absFixed(1013, 250), ...text(26, C.cream) }}>SYSTEM CHECK:</p>
                {MODULES.map((m, i) => {
                    const ok = i < done;
                    const failed = alert && i === done;
                    return (
                        <p key={m} style={{ ...absFixed(985, 316 + i * 60), ...text(22, ok || failed ? C.cream : "rgba(238,238,204,0.35)"), whiteSpace: "pre" }}>
                            <span style={{ color: failed ? RED : undefined }}>{ok ? "[ OK ]" : failed ? "[FAIL]" : "[    ]"}</span>{`  ${m}`}
                        </p>
                    );
                })}
            </Anchor>

            {/* Bottom panel: progress, or the message / console lines with a button */}
            <Box x={40} y={850} w={1360} h={124} border={2} />
            <Anchor at={40}>
                <Marker x={64} y={870} w={15} h={32} />
                <p style={{ ...absFixed(94, 868), ...text(30, alert ? RED : C.cream) }}>{label}</p>
            </Anchor>
            {messageMode ? (
                <>
                    <div style={{
                        position: "absolute", top: 910, height: 58, left: "calc(94px * var(--kx, 1))",
                        width: `calc(1276px * var(--kx, 1) - ${action ? 320 : 0}px)`,
                        display: "flex", flexDirection: "column", gap: 4, overflow: "hidden",
                    }}>
                        {lines?.map((l, i) => (
                            <p key={i} style={{ ...text(20, C.cream80), whiteSpace: "normal" }}>
                                {`> ${l}`}{i === lines.length - 1 && <Cursor w={9} h={18} />}
                            </p>
                        ))}
                        {message}
                    </div>
                    {action && (
                        <Anchor at={1400}>
                            <ConsoleButton
                                x={1400 - 30 - 259} y={879} w={259} h={66} label={action.label} onClick={action.onClick}
                                border={2} bg={C.bg} fontSize={32} marker={{ x: 17, w: 15, h: 35 }}
                            />
                        </Anchor>
                    )}
                </>
            ) : (
                <>
                    <Anchor at={1400}>
                        <p style={{ ...absFixed(1400 - 30 - 260, 864, 260), ...text(44, RED), textAlign: "right" }}>{`${Math.round(progress * 100)}%`}</p>
                    </Anchor>
                    <div style={{ ...abs(70, 922, 1300, 28), display: "flex", gap: 3 }}>
                        {Array.from({ length: SLOTS }, (_, i) => (
                            <span key={i} style={{
                                flex: 1, boxSizing: "border-box",
                                ...(i < Math.round(progress * SLOTS) ? { background: C.cream80 } : { border: "1px solid rgba(238,238,204,0.2)" }),
                            }} />
                        ))}
                    </div>
                </>
            )}
        </Screen>
    );
}
