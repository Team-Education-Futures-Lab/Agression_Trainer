// =============================================================================
// DetailsScreen — Figma "Details Page - Ver 2" (1st–4th: 450:735, 490:1454,
// 450:1246, 497:635). One page per criterion.
//
//   • The selected criterion's row is highlighted and "opens" into the
//     Detailed Stat Breakdown panel on the right.
//   • MORE on any other row switches to that criterion's page.
//   • <BACK returns to the Results page.
//   • TRY AGAIN > is on the last (Overall Effectiveness) page only, until the
//     user has viewed all four pages — then it appears on every page.
//
// Scores, grades and the criterion texts are SAMPLE DATA (resultsData.ts). The
// Detailed Stat Breakdown shows only the criterion's own text from the
// prototype (approved): the AI debrief is shown on the Results page only.
// The two decorative bottom panels are animated (user request): a console log
// and a scrolling signal monitor (HudGraphics.tsx).
// =============================================================================

import { C } from "../theme.ts";
import { abs, insetX, SECTION_COLOR, SECTION_LINE, sectionLine, sxOff, text } from "../layout.ts";
import {
    Anchor, AppHeader, BACK_TAB_W, BackButton, Box, ActionButton, ConsoleButton, FingerprintPanel, Label, Marker, Screen,
    SessionFooter, TypedParagraphs,
} from "../ui.tsx";
import { CRITERIA } from "../resultsData.ts";
import { useEffect } from "react";
import { REVIEW_GLITCH_EVERY, REVIEW_GLITCH_LEVEL, setGlitchLevel } from "../crtState.ts";
import { HudConsole, HudSignal } from "../HudGraphics.tsx";

interface DetailsScreenProps {
    /** 0–3, index into CRITERIA. */
    index: number;
    onSelect: (index: number) => void;
    onBack: () => void;
    showTryAgain: boolean;
    onTryAgain: () => void;
}

/**
 * The selected row's glow: outside its top, bottom and left lines only. No inner
 * glow: that bled onto the row's open right edge as a faint line (user request).
 */
const ROW_GLOW = [
    "0 -4px 6px -2px rgba(238,238,204,0.4)", "0 4px 6px -2px rgba(238,238,204,0.4)", "-4px 0 6px -2px rgba(238,238,204,0.4)",
];

/** Half width of the cover over the column line beside the selected row: the line (2 px each side) + its 6 px glow + 2 px spare. */
const COVER_HALF = SECTION_LINE / 2 + 6 + 2;

const HEADER_Y = [142, 303, 460, 621];
const ROW_Y = [198, 357, 516, 678];
const ROW_H = [105, 105, 105, 98];

export function DetailsScreen({ index, onSelect, onBack, showTryAgain, onTryAgain }: DetailsScreenProps) {
    // Screen glitches noticeable here too (user request): a medium level.
    useEffect(() => {
        setGlitchLevel(REVIEW_GLITCH_LEVEL, REVIEW_GLITCH_EVERY);
        return () => setGlitchLevel(0);
    }, []);
    const criterion = CRITERIA[index];
    const paragraphs = criterion.detail;

    return (
        <Screen>
            <AppHeader status="REVIEW YOUR RESULTS" statusMarkerX={1052} statusTextX={1088} statusY={27} statusCenter={1085} />

            {/* Column headers */}
            <Box x={0} y={88} w={730} h={54} border={1} color={C.cream60} />
            <Box x={730} y={88} w={710} h={54} border={1} color={C.cream60} />
            {/* The left title starts right after the BACK tab (user's choice), with the usual
                21 / 53 px marker / text offsets; the tag stays at the bar's right end */}
            <Anchor at={0}>
                <Marker x={BACK_TAB_W + 21} y={102} w={15} h={27} />
                <Label x={BACK_TAB_W + 53} y={101} size={24}>Individual Stats Breakdown:</Label>
            </Anchor>
            <Anchor at={730}>
                <Label x={588} y={108} size={16} color={C.sysRed}>[SAMPLE DATA]</Label>
            </Anchor>
            <Anchor at={1085}>
                <Marker x={926} y={102} w={15} h={27} />
                <Label x={955} y={101} size={24}>Detailed Stat Breakdown:</Label>
            </Anchor>

            {/* Right panel, with an opening where the active row connects to it */}
            <Box x={730} y={88} w={710} h={886} border={2} color={C.cream70} />
            {/* Covers the column line beside the selected row, so the row opens into the panel.
                Wide enough to hide the line's glow too: a narrower cover left the glow on
                either side as a faint outline (user request). */}
            <div style={{
                position: "absolute", left: sxOff(730, -COVER_HALF), width: 2 * COVER_HALF,
                top: ROW_Y[index] + SECTION_LINE / 2, height: ROW_H[index] - SECTION_LINE, background: C.bg,
            }} />

            {/* Criteria rows */}
            {CRITERIA.map((c, i) => {
                const active = i === index;
                const rowY = ROW_Y[i];
                const rowH = ROW_H[i];
                return (
                    <div key={c.label}>
                        <Box x={0} y={HEADER_Y[i]} w={730} h={57} border={1} color={C.cream60} />
                        <Anchor at={0}>
                            <Marker x={31} y={HEADER_Y[i] + 15} w={13} h={25} />
                            <Label x={51} y={HEADER_Y[i] + 15} size={24}>{`${c.label}:`}</Label>
                        </Anchor>

                        <div style={{
                            // Ends exactly on the column line (x 730), like every panel on this page;
                            // the selected row reaches across the (covered) line into the panel.
                            ...abs(0, rowY, 730, rowH),
                            ...(active ? { width: `calc(730px * var(--kx, 1) + ${SECTION_LINE}px)` } : {}),
                            // Shared section line; the selected row stays open on the right.
                            // Its top / bottom / left lines are real borders, grown by half a line
                            // so they sit centred on the row's edges like every other line, and
                            // its glow is clipped exactly at the open right edge: shadows there
                            // left a faint 1 px line (user request).
                            ...(active ? {
                                top: rowY - SECTION_LINE / 2, height: rowH + SECTION_LINE,
                                borderStyle: "solid", borderColor: SECTION_COLOR, borderWidth: SECTION_LINE, borderRight: "none",
                                boxShadow: ROW_GLOW.join(", "),
                                // 2 px in from the right edge, so not even an anti-aliased pixel of
                                // glow shows there (that part of the row lies over the cover anyway).
                                clipPath: "inset(-12px 2px -12px -12px)",
                            } : sectionLine(0, rowY, 730, rowH)),
                        }} />
                        <Anchor at={0}>
                            <Label x={active ? 48 : 31} y={rowY + 30} size={40}>{`${c.score}/10`}</Label>
                        </Anchor>

                        {/* Grade (and MORE) keep their Figma size at the row's right end */}
                        <Anchor at={732}>
                        {active ? (
                            <div style={{ ...abs(400, rowY + 27, 312, 52), display: "flex", alignItems: "center", justifyContent: "flex-end", gap: 20 }}>
                                <span style={{ width: 26, height: 52, background: C.cream80, flex: "none" }} />
                                <span style={text(40, C.cream)}>{c.grade}</span>
                            </div>
                        ) : (
                            <>
                                <div style={{ ...abs(130, rowY + 27, 455, 52), display: "flex", alignItems: "center", justifyContent: "flex-end" }}>
                                    <span style={text(40, C.cream)}>{c.grade}</span>
                                </div>
                                <ConsoleButton
                                    x={601} y={rowY + (rowH - 53) / 2} w={113} h={53} label="MORE" fontSize={28}
                                    border={2} borderColor={C.cream60} marker={{ x: 12, w: 12, h: 26 }} labelX={35}
                                    onClick={() => onSelect(i)}
                                />
                            </>
                        )}
                        </Anchor>
                    </div>
                );
            })}

            {/* Detailed stat breakdown */}
            <div key={index} className="at-scroll" style={{ position: "absolute", top: 166, height: 600, ...insetX(730, 1440, 34, 10), overflowY: "auto", paddingLeft: 23, boxSizing: "border-box" }}>
                <TypedParagraphs paragraphs={paragraphs} size={28} markerW={11} markerH={29} gap={34} />
            </div>

            {/* Decorative bottom panels */}
            <Box x={0} y={773} w={730} h={201} border={2} color={C.cream60} />
            <Box x={730} y={773} w={710} h={201} border={2} color={C.cream60} />
            {/* Decorative image boxes take the same share of the panel as in Figma; the pictures
                inside keep their proportions (console log at its Figma crop, signal fills its box) */}
            <Box x={18} y={786} w={363} h={179} border={2} color={C.cream60} />
            {/* Animated (user request, HudGraphics.tsx): console lines typed fast at the bottom and
                scrolling up; the signal monitor scrolling right → left. Pictures kept in assets. */}
            <div style={{ ...abs(24, 797, 352, 163), overflow: "hidden" }}>
                <HudConsole />
            </div>
            <Box x={389} y={786} w={324} h={179} border={2} color={C.cream60} style={{ overflow: "hidden" }}>
                <div style={{ position: "absolute", inset: 6 }}>
                    <HudSignal />
                </div>
            </Box>
            <FingerprintPanel />

            {showTryAgain && (
                // Own Figma size; same centre point as the main button on every other page
                <ActionButton
                    label="TRY AGAIN >" w={300} h={74} marker={{ x: 21, w: 15, h: 35 }} labelX={64}
                    onClick={onTryAgain}
                />
            )}

            <BackButton onClick={onBack} />
            <SessionFooter />
        </Screen>
    );
}
