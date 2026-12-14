// =============================================================================
// HomeScreen — Figma "Home Page" (450:696) plus the camera "Alert PopUp"
// (414:647) that opens after "BEGIN SIMULATION".
// =============================================================================

import { useState } from "react";
import { C } from "../theme.ts";
import { abs, LINE_GLOW, sectionLine, sxOff, text } from "../layout.ts";
import { useTypewriter } from "../hooks.ts";
import { Anchor, AppHeader, Box, ConsoleButton, Cursor, Grid, Marker, Screen, SessionFooter } from "../ui.tsx";
import homeFace from "../assets/figma/home-face.png";
import popupWarning from "../assets/figma/popup-warning.png";
import popupBarLeft from "../assets/figma/popup-bar-left.svg";
import popupBarMiddle from "../assets/figma/popup-bar-middle.svg";
import popupBarRight from "../assets/figma/popup-bar-right.svg";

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

            {/* The popup keeps its exact Figma size, centred on the page */}
            {popupOpen && <Anchor at={720}><CameraPopup onCancel={() => setPopupOpen(false)} onAccept={onAccept} /></Anchor>}
        </Screen>
    );
}

// ─── Camera permission popup (Figma "Alert PopUp") ────────────────────────────

const POPUP_TEXT = "The following sequence requires access to your camera to record your response.\nDo you accept?";

function CameraPopup({ onCancel, onAccept }: { onCancel: () => void; onAccept: () => void }) {
    const X = (1440 - 1073) / 2;
    const Y = (1024 - 448) / 2;
    // The question types out when the popup opens (approved).
    const question = useTypewriter(POPUP_TEXT, 35);
    return (
        <div role="dialog" aria-modal="true" style={{ ...abs(X, Y, 1073, 448), background: C.bg, ...sectionLine(X, Y, 1073, 448) }}>
            {/* Children are positioned inside the 3 px border, so subtract it from the Figma offsets. */}
            {/* Red bar: end pieces keep their shape, the middle stretches */}
            <img src={popupBarLeft} alt="" width={44} height={35} style={{ position: "absolute", left: sxOff(74, 0), top: 26, width: 44, height: 34.833 }} />
            <img src={popupBarMiddle} alt="" width={831} height={35}
                 style={{ position: "absolute", left: sxOff(74, 44), top: 26, width: "calc(919px * var(--kx, 1) - 88px)", height: 35 }} />
            <img src={popupBarRight} alt="" width={44} height={35} style={{ position: "absolute", left: sxOff(993, -44), top: 26, width: 44, height: 35 }} />
            <img src={popupWarning} alt="" style={{ position: "absolute", left: "calc(50% - 65px)", top: 61, width: 130, height: 114, objectFit: "contain", opacity: 0.8 }} />
            {/* Question at 28 px (Figma 32; slightly smaller, user request), in the
                app's cream #EEEECC like the rest of the text (user request; Figma white). */}
            <p style={{ ...abs(536.5 - 3 - 459.5, 183, 919, 107), ...text(28, C.cream), whiteSpace: "pre-wrap", textAlign: "center" }}>
                {question}
                {question.length < POPUP_TEXT.length && <Cursor w={12} h={26} />}
            </p>
            <ConsoleButton
                x={210} y={318} w={259} h={66} label="Not yet." onClick={onCancel}
                border={2} bg={C.bg} labelColor={C.cream} marker={{ x: 17, w: 15, h: 35 }}
            />
            <ConsoleButton
                x={599} y={318} w={259} h={66} label="Yes." onClick={onAccept}
                border={2} bg={C.bg} labelColor={C.cream} marker={{ x: 17, w: 15, h: 35 }}
            />
        </div>
    );
}
