// =============================================================================
// DetailsScreen — Figma "Details Page - Ver 2" (1st–4th: 450:735, 490:1454,
// 450:1246, 497:635), one page per TURN (docs/results_feedback.md).
//
//   • Left: one row per turn: the clip's aggression level and where the
//     conversation went after it (▲ escalated / ▼ de-escalated / ■ held).
//     Up to four turns keep the Figma row sizes; more turns share the same
//     height, so the list never scrolls.
//   • The selected turn's row is highlighted and "opens" into the Turn
//     Breakdown panel on the right: what the actor said, what you said, the
//     signals that helped / hurt / were missed, and The Company's why and
//     better (from the Feedback LLM; "processing" until it arrives).
//   • MORE on any other row switches to that turn's page.
//   • <BACK returns to the Results page.
//   • TRY AGAIN > is on the last turn's page only, until the user has viewed
//     every turn — then it appears on every page.
// The two decorative bottom panels are animated (user request): a console log
// and a scrolling signal monitor (HudGraphics.tsx).
// =============================================================================

import { C } from "../theme.ts";
import { abs, insetX, SECTION_COLOR, SECTION_LINE, sectionLine, sxOff, text } from "../layout.ts";
import {
    Anchor, AppHeader, BACK_TAB_W, BackButton, Box, ActionButton, ConsoleButton, FingerprintPanel, Label, Marker, Screen,
    SessionFooter, TypedParagraphs,
} from "../ui.tsx";
import type { FeedbackReport, SessionResults, TurnResult } from "@ar-training/shared";
import { DIRECTION_ICON, DIRECTION_TEXT, signalLabel, splitSignals } from "../resultsData.ts";
import { useEffect } from "react";
import { REVIEW_GLITCH_EVERY, REVIEW_GLITCH_LEVEL, setGlitchLevel } from "../crtState.ts";
import { HudConsole, HudSignal } from "../HudGraphics.tsx";

interface DetailsScreenProps {
    results: SessionResults;
    /** Null while the Feedback LLM is still writing (or when it failed). */
    report: FeedbackReport | null;
    feedbackFailed: boolean;
    /** Index into results.turns. */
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

/** Figma's four rows (header bar + row), used for up to four turns. */
const HEADER_Y = [142, 303, 460, 621];
const ROW_Y = [198, 357, 516, 678];
const ROW_H = [105, 105, 105, 98];
/** The rows' area: from under the column headers to the decorative panels. */
const LIST_TOP = 142;
const LIST_BOTTOM = 776;

interface RowLayout { headerY: number; headerH: number; rowY: number; rowH: number; font: number }

/** Figma's positions for up to four turns; more turns share the list's height evenly. */
function rowLayouts(n: number): RowLayout[] {
    if (n <= 4) {
        return Array.from({ length: n }, (_, i) => ({
            headerY: HEADER_Y[i]!, headerH: 57, rowY: ROW_Y[i]!, rowH: ROW_H[i]!, font: 40,
        }));
    }
    const unit = (LIST_BOTTOM - LIST_TOP) / n;
    const headerH = 40;
    const rowH = unit - headerH;
    const font = Math.max(22, Math.min(40, Math.floor(rowH * 0.45)));
    return Array.from({ length: n }, (_, i) => ({
        headerY: LIST_TOP + i * unit, headerH, rowY: LIST_TOP + i * unit + headerH, rowH, font,
    }));
}

/** The Turn Breakdown text for one turn. */
function turnParagraphs(t: TurnResult, report: FeedbackReport | null, feedbackFailed: boolean): string[] {
    const text = report?.turns.find(r => r.turn_id === t.turn_id);
    const { helped, hurt, missed } = splitSignals(t.signals);
    const names = (list: typeof helped) => list
        .map(v => `${signalLabel(v.signal)}${v.critical ? " [CRITICAL]" : ""}`).join(", ");
    const out = [
        text?.verdict ?? `Turn ${t.turn_id}: the situation ${DIRECTION_TEXT[t.direction]}.`,
        `VIDEO TRANSCRIPT: "${t.actor_transcript}"`,
        t.student_transcript.trim() ? `YOUR RESPONSE: "${t.student_transcript.trim()}"` : "YOUR RESPONSE: (NO SPEECH DETECTED)",
    ];
    if (helped.length) out.push(`+ IN YOUR FAVOUR: ${names(helped)}.`);
    if (hurt.length) out.push(`- AGAINST YOU: ${names(hurt)}.`);
    if (missed.length) out.push(`○ MISSED: ${names(missed)}.`);
    if (text) {
        out.push(`WHY: ${text.why}`, `BETTER: ${text.better}`);
    } else if (!feedbackFailed) {
        out.push("THE COMPANY IS PROCESSING ITS EVALUATION OF THIS TURN...");
    }
    return out;
}

function directionColor(d: TurnResult["direction"]): string {
    return d === "escalated" ? C.sysRed : C.cream;
}

export function DetailsScreen({ results, report, feedbackFailed, index, onSelect, onBack, showTryAgain, onTryAgain }: DetailsScreenProps) {
    // Screen glitches noticeable here too (user request): a medium level.
    useEffect(() => {
        setGlitchLevel(REVIEW_GLITCH_LEVEL, REVIEW_GLITCH_EVERY);
        return () => setGlitchLevel(0);
    }, []);
    const turns = results.turns;
    const layouts = rowLayouts(turns.length);
    const turn = turns[index] ?? turns[0]!;
    const active = layouts[index] ?? layouts[0]!;
    const paragraphs = turnParagraphs(turn, report, feedbackFailed);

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
                <Label x={BACK_TAB_W + 53} y={101} size={24}>Turn By Turn:</Label>
            </Anchor>
            <Anchor at={1085}>
                <Marker x={952} y={102} w={15} h={27} />
                <Label x={981} y={101} size={24}>Turn Breakdown:</Label>
            </Anchor>

            {/* Right panel, with an opening where the active row connects to it */}
            <Box x={730} y={88} w={710} h={886} border={2} color={C.cream70} />
            {/* Covers the column line beside the selected row, so the row opens into the panel.
                Wide enough to hide the line's glow too: a narrower cover left the glow on
                either side as a faint outline (user request). */}
            <div style={{
                position: "absolute", left: sxOff(730, -COVER_HALF), width: 2 * COVER_HALF,
                top: active.rowY + SECTION_LINE / 2, height: active.rowH - SECTION_LINE, background: C.bg,
            }} />

            {/* Turn rows */}
            {turns.map((t, i) => {
                const isActive = i === index;
                const { headerY, headerH, rowY, rowH, font } = layouts[i]!;
                const headerFont = headerH >= 57 ? 24 : 20;
                const btnH = Math.min(53, rowH - 12);
                return (
                    <div key={t.turn_id}>
                        <Box x={0} y={headerY} w={730} h={headerH} border={1} color={C.cream60} />
                        <Anchor at={0}>
                            <Marker x={31} y={headerY + (headerH - 25) / 2} w={13} h={25} />
                            <Label x={51} y={headerY + (headerH - headerFont * 1.2) / 2} size={headerFont}>{`Turn ${t.turn_id}:`}</Label>
                        </Anchor>

                        <div style={{
                            // Ends exactly on the column line (x 730), like every panel on this page;
                            // the selected row reaches across the (covered) line into the panel.
                            ...abs(0, rowY, 730, rowH),
                            ...(isActive ? { width: `calc(730px * var(--kx, 1) + ${SECTION_LINE}px)` } : {}),
                            // Shared section line; the selected row stays open on the right.
                            // Its top / bottom / left lines are real borders, grown by half a line
                            // so they sit centred on the row's edges like every other line, and
                            // its glow is clipped exactly at the open right edge: shadows there
                            // left a faint 1 px line (user request).
                            ...(isActive ? {
                                top: rowY - SECTION_LINE / 2, height: rowH + SECTION_LINE,
                                borderStyle: "solid", borderColor: SECTION_COLOR, borderWidth: SECTION_LINE, borderRight: "none",
                                boxShadow: ROW_GLOW.join(", "),
                                // 2 px in from the right edge, so not even an anti-aliased pixel of
                                // glow shows there (that part of the row lies over the cover anyway).
                                clipPath: "inset(-12px 2px -12px -12px)",
                            } : sectionLine(0, rowY, 730, rowH)),
                        }} />
                        {/* The clip's aggression level */}
                        <Anchor at={0}>
                            <div style={{ ...abs(isActive ? 48 : 31, rowY, 300, rowH), display: "flex", alignItems: "center" }}>
                                <span style={text(font, C.cream)}>{`AGGR. LV ${t.aggression_level}`}</span>
                            </div>
                        </Anchor>

                        {/* Where it went (and MORE) keep their size at the row's right end */}
                        <Anchor at={732}>
                        {isActive ? (
                            <div style={{ ...abs(400, rowY, 312, rowH), display: "flex", alignItems: "center", justifyContent: "flex-end", gap: 16 }}>
                                <span style={{ width: Math.round(font * 0.65), height: Math.round(font * 1.3), background: C.cream80, flex: "none" }} />
                                <span style={text(font, directionColor(t.direction))}>{`${DIRECTION_ICON[t.direction]} ${DIRECTION_TEXT[t.direction]}`}</span>
                            </div>
                        ) : (
                            <>
                                <div style={{ ...abs(130, rowY, 455, rowH), display: "flex", alignItems: "center", justifyContent: "flex-end" }}>
                                    <span style={text(font, directionColor(t.direction))}>{`${DIRECTION_ICON[t.direction]} ${DIRECTION_TEXT[t.direction]}`}</span>
                                </div>
                                <ConsoleButton
                                    x={601} y={rowY + (rowH - btnH) / 2} w={113} h={btnH} label="MORE" fontSize={btnH >= 45 ? 28 : 22}
                                    border={2} borderColor={C.cream60} marker={{ x: 12, w: 12, h: Math.min(26, btnH - 16) }} labelX={35}
                                    onClick={() => onSelect(i)}
                                />
                            </>
                        )}
                        </Anchor>
                    </div>
                );
            })}

            {/* Turn breakdown: retyped when the turn changes or The Company's text arrives */}
            <div key={`${index}-${report ? "report" : "pending"}`} className="at-scroll" style={{ position: "absolute", top: 166, height: 600, ...insetX(730, 1440, 34, 10), overflowY: "auto", paddingLeft: 23, boxSizing: "border-box" }}>
                <TypedParagraphs paragraphs={paragraphs} size={24} msPerChar={12} markerW={11} markerH={27} gap={22} />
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
