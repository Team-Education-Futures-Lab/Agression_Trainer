// =============================================================================
// Loading variant L2 — "BOOT TERMINAL" (design proposal, not wired into the
// flow yet). The whole screen is the machine starting up, like the console
// monitors in Akira / Edgerunners:
//
//   • a huge "AT//SYS" header with a red block cursor and a katakana subtitle;
//   • a fast-scrolling boot log (time · status · command + glyph code), WARN
//     lines in red;
//   • a SYSTEM CHECK list where modules flip from [ -- ] to a blinking red
//     [ .. ] to [ OK ] as loading progresses;
//   • the title, a 64-slot bar and a % along the bottom.
//
// Preview: demo.html?preview=variants-loading&v=2
// =============================================================================

import { useEffect, useState } from "react";
import { C } from "../theme.ts";
import { abs, absFixed, text } from "../layout.ts";
import { Anchor, Box, Cursor, Marker, Screen } from "../ui.tsx";

const RED = "#e31616";
const SLOTS = 64;
const MODULES = ["FACE TRACKING", "VOICE ANALYSIS", "SPEECH MODEL", "POSTURE MODEL", "CAMERA LINK", "AUDIO LINK", "SESSION SERVER", "SCENARIO DATA"];
const COMMANDS = ["MOUNT /dev/face0", "LOAD FACE_MESH v4.2", "CALIBRATE VOICE_PITCH", "SYNC POSTURE_MODEL", "HANDSHAKE NODE 07",
    "ALLOC BUFFER", "VERIFY SCENARIO_SET", "OPEN UPLINK", "CHECK MIC_GAIN", "INDEX EMOTION_MAP"];
const STATUSES = ["OK", "OK", "OK", "SYNC", "OK", "WARN", "OK", "INIT"];
const KATA = "ｱｲｳｴｵｶｷｸｹｺｻｼｽｾｿﾀﾁﾂﾃﾄﾅﾆﾇﾈﾉﾊﾋﾌﾍﾎﾏﾐﾑﾒﾓﾔﾕﾖﾗﾘﾙﾚﾛﾜ";
const LINE_H = 26;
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

export function LoadingTerminal({ label = "LOADING SYSTEM", blocks = 0 }: { label?: string; blocks?: number }) {
    const progress = Math.min(blocks, 17) / 17;
    const [lines, setLines] = useState<LogLine[]>(() => Array.from({ length: VISIBLE }, (_, i) => makeLine(i)));
    const [tick, setTick] = useState(0);
    useEffect(() => {
        const id = setInterval(() => {
            setLines(list => [...list.slice(-(VISIBLE - 1)), makeLine((list[list.length - 1]?.id ?? 0) + 1)]);
            setTick(t => t + 1);
        }, 130);
        return () => clearInterval(id);
    }, []);
    const done = Math.round(progress * MODULES.length);

    return (
        <Screen outer>
            {/* Header */}
            <Anchor at={0}>
                <p style={{ ...absFixed(60, 34), ...text(112, C.cream), letterSpacing: 4 }}>
                    AT//SYS<Cursor w={46} h={86} color={RED} style={{ marginLeft: 14 }} />
                </p>
                <p style={{ ...absFixed(66, 176), ...text(22, C.cream60) }}>アグレッション・トレーナー  //  DE-ESCALATION PROTOCOL v2.0  //  NODE 07</p>
            </Anchor>
            <Anchor at={1440}>
                <div style={{ ...absFixed(1440 - 60 - 420, 60, 420), display: "flex", flexDirection: "column", alignItems: "flex-end", gap: 8 }}>
                    <span style={text(18, C.cream60)}>{`MEM 0x${(0x3f2a0000 + tick * 4096).toString(16).toUpperCase()}`}</span>
                    <span style={text(18, C.cream60)}>{`TEMP ${(41 + Math.sin(tick / 9) * 0.8).toFixed(1)}°C · LOAD ${(40 + (tick * 7) % 55)}%`}</span>
                    <span style={text(18, C.cream60)}>UPLINK <span style={{ color: RED }}>▮▮▮▯</span></span>
                </div>
            </Anchor>

            {/* Boot log */}
            <Box x={40} y={230} w={900} h={600} border={2} />
            <div style={{ ...abs(40, 230, 900, 600), overflow: "hidden" }}>
                <div style={{ position: "absolute", left: 24, right: 24, bottom: 18 }}>
                    {lines.map(l => (
                        <div key={l.id} style={{ display: "flex", gap: 22, height: LINE_H, alignItems: "center", ...text(18, C.cream) }}>
                            <span style={{ color: "rgba(238,238,204,0.4)", width: 84, flex: "none" }}>{l.ts}</span>
                            <span style={{ color: l.status === "WARN" ? RED : C.cream60, width: 56, flex: "none" }}>{l.status}</span>
                            <span style={{ flex: "none" }}>{l.cmd}</span>
                            <span style={{ color: "rgba(238,238,204,0.45)" }}>{l.code}</span>
                        </div>
                    ))}
                </div>
            </div>

            {/* System check */}
            <Box x={960} y={230} w={440} h={600} border={2} />
            <Anchor at={960}>
                <Marker x={981} y={252} w={15} h={30} />
                <p style={{ ...absFixed(1013, 250), ...text(26, C.cream) }}>SYSTEM CHECK:</p>
                {MODULES.map((m, i) => {
                    const state = i < done ? "OK" : i === done ? ".." : "--";
                    return (
                        <p key={m} style={{ ...absFixed(985, 316 + i * 60), ...text(22, state === "--" ? "rgba(238,238,204,0.35)" : C.cream) }}>
                            <span style={{
                                color: state === ".." ? RED : undefined,
                                animation: state === ".." ? "at-blink 0.8s step-end infinite" : undefined,
                            }}>{`[ ${state} ]`}</span>{`  ${m}`}
                        </p>
                    );
                })}
            </Anchor>

            {/* Progress */}
            <Box x={40} y={850} w={1360} h={124} border={2} />
            <Anchor at={40}>
                <Marker x={64} y={870} w={15} h={32} />
                <p style={{ ...absFixed(94, 868), ...text(30, C.cream) }}>{label}</p>
            </Anchor>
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
        </Screen>
    );
}
