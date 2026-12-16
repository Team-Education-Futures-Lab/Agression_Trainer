// =============================================================================
// HomeScreen — Figma "Home Page" (450:696) plus the camera "Alert PopUp"
// (414:647) that opens after "BEGIN SIMULATION".
// =============================================================================

import { useState } from "react";
import { C } from "../theme.ts";
import { abs, LINE_GLOW, sectionLine, text } from "../layout.ts";
import { useTypewriter } from "../hooks.ts";
import { Anchor, AppHeader, Box, ConsoleButton, Cursor, Grid, Marker, Screen, SessionFooter } from "../ui.tsx";
import homeFace from "../assets/figma/home-face.png";

const INTRO_TEXT =
    "Practice responding to aggression with clarity and care. De-Escalate the Aggressive situation by following the following flow: \n\n" +
    "Listen, reflect and record your response in this test session.";

const STEPS = [
    { n: "01//", tag: "INPUT",   title: "WATCH THE SCENARIO",   body: "Listen to a short, acted encounter with a frustrated individual." },
    { n: "02//", tag: "PROCESS", title: "READ AND REFLECT",     body: "Review what was said and plan your Response." },
    { n: "03//", tag: "OUTPUT",  title: "RECORD YOUR RESPONSE", body: "Speak to the person, review your recording and submit." },
];

interface HomeScreenProps {
    /** Called when the user accepts camera access in the popup. */
    onAccept: () => void;
    /** Open with the camera popup already showing (used by the page preview). */
    initialPopupOpen?: boolean;
}

export function HomeScreen({ onAccept, initialPopupOpen = false }: HomeScreenProps) {
    const [popupOpen, setPopupOpen] = useState(initialPopupOpen);
    const intro = useTypewriter(INTRO_TEXT, 38);

    return (
        <Screen outer>
            <AppHeader status="INITIALIZING..." statusMarkerX={1080} statusTextX={1106} statusY={45} statusColor={C.white} statusCenter={1080} />

            {/* Headline + introduction: exact Figma size, centred in the left half */}
            <Anchor at={400}>
            <Marker x={54} y={163} w={17} h={41} />
            <p style={{
                ...abs(87, 160.5, 659), ...text(46, C.cream), lineHeight: 1.1, letterSpacing: -0.92,
                textShadow: "2px 0px 0px rgba(229,229,204,0.25), -2px 0px 0px rgba(229,26,26,0.2)",
            }}>
                AGGRESSION TRAINING
            </p>
            <Marker x={77} y={211.5} w={632} h={3} />

            {/* Typewriter introduction */}
            <p style={{ ...abs(84, 250, 659, 184), ...text(18, C.white80), lineHeight: 1.6, whiteSpace: "pre-wrap" }}>
                {intro}
                <Cursor w={9} h={22} />
            </p>
            </Anchor>

            {/* Encounter preview: same share of the page as in Figma; the face keeps its proportions, centred */}
            <div style={{ ...abs(800, 143, 560, 410), overflow: "hidden" }}>
                <img src={homeFace} alt="" style={{ position: "absolute", left: "calc(50% - 138.5px)", top: -4, width: 277, height: 410, objectFit: "cover" }} />
            </div>
            <Grid x={800} y={143} w={560} h={410} cellW={28} cellH={29.228} line={1} color={C.grid} />
            <Box x={800} y={143} w={560} h={410} border={2} color={C.cream90} />

            {/* Process cards: same share of the width as in Figma; text keeps its size and margins */}
            {STEPS.map((s, i) => (
                <div key={s.n} style={{
                    ...abs(80 + i * 432, 599, 416, i === 0 ? 198 : 200), background: C.bg,
                    ...sectionLine(80 + i * 432, 599, 416, i === 0 ? 198 : 200),
                    boxShadow: `${LINE_GLOW}, inset 0px 0px 12px 0px rgba(62,23,69,0.3)`,
                }}>
                    <div style={{ position: "absolute", left: 22, top: 22, display: "flex", gap: 8, alignItems: "center" }}>
                        <span style={text(11, C.cream)}>{s.n}</span>
                        <span style={text(13, C.white27)}>{s.tag}</span>
                    </div>
                    <p style={{ position: "absolute", left: 22, top: 51, right: 22, ...text(17, C.cream), lineHeight: 1.2 }}>
                        {`${s.title}:`}
                        {i === 2 && <span style={{ ...text(18, C.white27), marginLeft: 6 }}>◉</span>}
                    </p>
                    <div style={{ position: "absolute", left: 22, top: 85, right: 22, height: 2, background: C.maroon }} />
                    <p style={{ position: "absolute", left: 22, top: 112, right: 22, ...text(16, C.cream60), lineHeight: 1.55, whiteSpace: "normal" }}>
                        {s.body}
                    </p>
                </div>
            ))}

            <Anchor at={709}>
                <ConsoleButton
                    x={501} y={854} w={416} h={74} label="BEGIN SIMULATION" fontSize={36}
                    marker={{ x: 32, w: 18, h: 37 }} labelX={69} onClick={() => setPopupOpen(true)}
                />
            </Anchor>

            <SessionFooter />

            {/* Camera access request (redesigned, Akira console look): the page behind is
                darkened; the panel keeps its exact size, centred on the page */}
            {popupOpen && <div aria-hidden style={{ ...abs(0, 0, 1440, 1024), background: "rgba(4,4,6,0.72)" }} />}
            {popupOpen && <Anchor at={720}><CameraPopup onCancel={() => setPopupOpen(false)} onAccept={onAccept} /></Anchor>}
        </Screen>
    );
}

// ─── Camera permission popup ──────────────────────────────────────────────────
//
// Redesigned in the app's Akira-style console look (user's request; the
// message and the two choices are unchanged):
//   • the page behind is darkened; targeting-bracket corners frame the panel;
//   • a dark-red ACCESS REQUEST header strip with hazard hatching and a code;
//   • left: the record window's camera icon (thinner lines) in viewfinder brackets (blinking
//     red ● REC, CAM-01 / MIC-01 on standby);
//   • right: the question, typed out (as before), and short readouts (22 px);
//   • "Yes." as the primary button, "Not yet." as the quieter one.

const POPUP_TEXT = "The following sequence requires access to your camera to record your response.\nDo you accept?";
const PW = 1073;
const PH = 480;
const PX = 720 - PW / 2;
const PY = (1024 - PH) / 2;
const HEADER_H = 56;

function CameraPopup({ onCancel, onAccept }: { onCancel: () => void; onAccept: () => void }) {
    // The question types out when the popup opens (approved).
    const question = useTypewriter(POPUP_TEXT, 35);
    const readouts: [string, string][] = [
        ["DEVICES", "CAMERA · MICROPHONE"],
        ["PURPOSE", "RECORD + ANALYSE YOUR RESPONSE"],
        ["STATUS", "AWAITING AUTHORISATION"],
    ];
    const corner = (x: number, y: number, dx: number, dy: number) => (
        <span key={`${x}${y}`} aria-hidden style={{
            position: "absolute", left: dx > 0 ? x : x - 30, top: dy > 0 ? y : y - 30, width: 30, height: 30,
            borderLeft: dx > 0 ? `3px solid ${C.cream}` : undefined, borderRight: dx < 0 ? `3px solid ${C.cream}` : undefined,
            borderTop: dy > 0 ? `3px solid ${C.cream}` : undefined, borderBottom: dy < 0 ? `3px solid ${C.cream}` : undefined,
            filter: "drop-shadow(0 0 5px rgba(238,238,204,0.5))",
        }} />
    );
    return (
        <>
            {/* Targeting brackets just outside the panel's corners */}
            {corner(PX - 14, PY - 14, 1, 1)}{corner(PX + PW + 14, PY - 14, -1, 1)}
            {corner(PX - 14, PY + PH + 14, 1, -1)}{corner(PX + PW + 14, PY + PH + 14, -1, -1)}

            <div role="dialog" aria-modal="true" aria-label="Camera access request"
                 style={{ position: "absolute", left: PX, top: PY, width: PW, height: PH, background: C.bg, ...sectionLine(PX, PY, PW, PH) }}>
                {/* Header strip */}
                <div style={{
                    position: "absolute", left: 0, top: 0, right: 0, height: HEADER_H, background: C.red,
                    backgroundImage: "repeating-linear-gradient(-45deg, rgba(0,0,0,0.28) 0 7px, transparent 7px 14px)",
                    backgroundSize: "38% 100%", backgroundRepeat: "no-repeat", backgroundPosition: "right",
                    display: "flex", alignItems: "center", justifyContent: "space-between", padding: "0 24px",
                }}>
                    <span style={text(28, C.cream)}>⚠ ACCESS REQUEST</span>
                    <span style={text(16, C.cream80)}>CAM-01 // 権限要求</span>
                </div>

                {/* Left: camera viewfinder */}
                <CameraViewfinder />

                {/* Right: question + readouts */}
                <p style={{ position: "absolute", left: 300, top: HEADER_H + 36, width: PW - 340, ...text(28, C.cream), whiteSpace: "pre-wrap", lineHeight: 1.35 }}>
                    {question}
                    {question.length < POPUP_TEXT.length && <Cursor w={12} h={26} />}
                </p>
                <div style={{ position: "absolute", left: 300, top: HEADER_H + 178, width: PW - 340, display: "flex", flexDirection: "column", gap: 10 }}>
                    {readouts.map(([k, v]) => (
                        <div key={k} style={{ display: "flex", alignItems: "baseline", gap: 12, ...text(22, C.cream60) }}>
                            <span style={{ flex: "none" }}>{k}</span>
                            <span style={{ flex: 1, borderBottom: "1px dotted rgba(238,238,204,0.35)", transform: "translateY(-5px)" }} />
                            <span style={{ flex: "none", color: k === "STATUS" ? C.cream : undefined }}>{v}</span>
                        </div>
                    ))}
                </div>

                {/* Footer: code line + choices */}
                <p style={{ position: "absolute", left: 28, bottom: 30, ...text(14, "rgba(238,238,204,0.4)") }}>
                    AUTH 0x3F2A · 認証待ち<Cursor w={7} h={12} color="rgba(238,238,204,0.5)" />
                </p>
                <ConsoleButton
                    x={PW - 40 - 230 - 24 - 230} y={PH - 66 - 28} w={230} h={66} label="Not yet." onClick={onCancel}
                    border={2} borderColor="rgba(238,238,204,0.65)" bg={C.bg} labelColor={C.cream60} marker={{ x: 17, w: 15, h: 35 }}
                />
                <ConsoleButton
                    x={PW - 40 - 230} y={PH - 66 - 28} w={230} h={66} label="Yes." onClick={onAccept}
                    border={3} borderColor={C.cream} bg={C.bg} labelColor={C.cream} marker={{ x: 17, w: 15, h: 35 }}
                />
            </div>
        </>
    );
}

/** Size of the camera icon in the popup (the record window shows the same icon at 124). */
const CAM_ICON = 132;
/** Line thickness of the popup's camera icon, in its 124-unit grid (rec-camera.svg draws 10.3; thinner on request). */
const CAM_LINE = 7;

/**
 * The record window's camera icon (rec-camera.svg) redrawn as lines, so its
 * line thickness can be set (the file is a filled outline). Same shape, on the
 * same 124-unit grid: body with rounded corners and the raised top, and the
 * lens ring.
 */
function CameraIcon({ size }: { size: number }) {
    const r = 5; // body corner radius (centre line)
    const body = `M 20.67 ${36.17 + r} A ${r} ${r} 0 0 1 ${20.67 + r} 36.17 H 33.58 L 43.92 25.83 H 80.08 L 90.42 36.17 H ${103.33 - r}
        A ${r} ${r} 0 0 1 103.33 ${36.17 + r} V ${98.17 - r} A ${r} ${r} 0 0 1 ${103.33 - r} 98.17 H ${20.67 + r}
        A ${r} ${r} 0 0 1 20.67 ${98.17 - r} Z`;
    return (
        <svg width={size} height={size} viewBox="0 0 124 124" aria-hidden style={{ display: "block", overflow: "visible" }}>
            <g fill="none" stroke="rgba(238,238,204,0.85)" strokeWidth={CAM_LINE} strokeLinejoin="round">
                <path d={body} />
                <circle cx={62} cy={62} r={15.5} />
            </g>
        </svg>
    );
}

/**
 * Camera for the popup (user request: a simple icon, like the one the camera
 * recording window shows when there is no picture). It is that same icon, with
 * thinner lines (CameraIcon), kept simple: cream with a phosphor glow and a
 * faint red/cyan edge like the other glowing elements, inside viewfinder
 * corner brackets with a blinking ● REC, and the device standby lines under it.
 */
function CameraViewfinder() {
    const W = 220;
    const H = 170;
    const stroke = "rgba(238,238,204,0.85)";
    const b = (x: number, y: number, dx: number, dy: number) => (
        <path key={`${x}${y}`} d={`M ${x + dx * 22} ${y} L ${x} ${y} L ${x} ${y + dy * 22}`} fill="none" stroke={stroke} strokeWidth={2.5} />
    );
    return (
        <div style={{ position: "absolute", left: 40, top: HEADER_H + 40 }}>
            <div style={{ position: "relative", width: W, height: H }}>
                <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} aria-hidden style={{ display: "block", overflow: "visible" }}>
                    <g style={{ filter: "drop-shadow(0 0 5px rgba(238,238,204,0.35))" }}>
                        {b(2, 2, 1, 1)}{b(W - 2, 2, -1, 1)}{b(2, H - 2, 1, -1)}{b(W - 2, H - 2, -1, -1)}
                    </g>
                    <g style={{ animation: "at-blink 1s step-end infinite" }}>
                        <circle cx={22} cy={22} r={6} fill="#e31616" />
                        <text x={34} y={27} fill="#e31616" style={{ fontFamily: "'Share Tech Mono', monospace", fontSize: 14 }}>REC</text>
                    </g>
                </svg>
                <div style={{
                    position: "absolute", left: W / 2 - CAM_ICON / 2, top: H / 2 + 3 - CAM_ICON / 2,
                    filter: "drop-shadow(-1.5px 0 0 rgba(60,200,255,0.35)) drop-shadow(1.5px 0 0 rgba(255,40,40,0.35)) drop-shadow(0 0 6px rgba(238,238,204,0.5))",
                }}>
                    <CameraIcon size={CAM_ICON} />
                </div>
            </div>
            <p style={{ marginTop: 14, ...text(18, C.cream60), lineHeight: 1.5, whiteSpace: "pre" }}>{"CAM-01 · STANDBY\nMIC-01 · STANDBY"}</p>
        </div>
    );
}
