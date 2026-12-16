// =============================================================================
// ResultsScreen — Figma "Page Results - Ver 2" (414:657).
//
//   Your Results Chart     — one column per criterion (Tone of Voice, Facial
//                            Expression, Body Language, Effectiveness), same
//                            order and scores as the Raw Stats row (SAMPLE DATA).
//   Final Result Breakdown — the prototype's text (SAMPLE DATA, RESULT_BREAKDOWN),
//                            typed out; it replaces the AI feedback (approved).
//   Raw Stats Performance  — the four criteria (SAMPLE DATA, see resultsData.ts).
//   GET DETAILS >          — "places" the fingerprint pixel by pixel in the
//                            empty fingerprint box, then opens the Details
//                            pages (approved).
//
// Build-up (approved): the chart's grade blocks power on one by one from the
// bottom, column after column, and each Raw Stats score counts up with them.
//
// No "<BACK" here: the user cannot return to earlier videos (approved).
// =============================================================================

import { useEffect, useState } from "react";
import { C } from "../theme.ts";
import { abs, insetX, LINE_GLOW, SECTION_COLOR, SECTION_LINE, sxOff, text } from "../layout.ts";
import {
    Anchor, AppHeader, Box, ActionButton, FingerprintPanel, Grid, Label, Marker, PULSE, Screen,
    SessionFooter, TypedParagraphs,
} from "../ui.tsx";
import { CRITERIA, RESULT_BREAKDOWN } from "../resultsData.ts";
import { REVIEW_GLITCH_EVERY, REVIEW_GLITCH_LEVEL, setGlitchLevel } from "../crtState.ts";

interface ResultsScreenProps {
    onDetails: () => void;
}

/**
 * Chart columns, one per criterion, in CRITERIA order. Slimmer than Figma's
 * 88–92 (approved): all 78 wide, each centred where its Figma column was
 * (centres 100, 276.5, 454, 632), so they hug the slimmer grade blocks.
 */
const COL_W = 78;
const COLUMNS = [100, 276.5, 454, 632].map(centre => ({ x: centre - COL_W / 2, w: COL_W }));
const COL_Y = 188;
const COL_H = 492;
/** Column outline and cell divider width: 3 px, a bit thicker than Figma's 2 (approved). */
const COL_BORDER = 3;
const DIVIDER = 3;
const CELL_H = (COL_H - 2 * COL_BORDER) / 10;
/**
 * Empty space between a grade block and its cell's outline: the same on all
 * four sides and in every column (approved). Exact pixels: it does not stretch
 * with the screen width, so the block always sits centred in its cell. The
 * blocks are slim because the columns themselves are slim (COL_W).
 */
const SEG_PAD = 6;
/** Scale numbers next to each column ("10-" … "1-"): size and gap to the column. */
const SCALE_SIZE = 24;
const SCALE_W = 48;
const SCALE_GAP = 4;

/** Raw Stats cells: x 0 → 183 → 365 → 548 → 730, so the last one ends exactly on the column line. */
const RAW_W = [183, 182, 183, 182];

/** Build-up timing: first block after the page has switched on, then one block per step, columns staggered. */
const BUILD_START_MS = 350;
const BUILD_STEP_MS = 110;
const BUILD_COLUMN_MS = 200;
/** When the block for `level` in column `col` appears (the score shows `level` at the same moment). */
const blockDelay = (col: number, level: number) => BUILD_START_MS + col * BUILD_COLUMN_MS + (level - 1) * BUILD_STEP_MS;

/** 1–2 dark red · 3–4 red · 5–6 light red · 7–8 cream · 9–10 bright cream. */
function segmentColor(level: number): string {
    if (level <= 2) return C.seg1;
    if (level <= 4) return C.seg2;
    if (level <= 6) return C.seg3;
    if (level <= 8) return C.seg4;
    return C.seg5;
}

export function ResultsScreen({ onDetails }: ResultsScreenProps) {
    // GET DETAILS first prints the fingerprint; Details opens when it is done.
    const [printing, setPrinting] = useState(false);
    // Screen glitches noticeable here too (user request): a medium level.
    useEffect(() => {
        setGlitchLevel(REVIEW_GLITCH_LEVEL, REVIEW_GLITCH_EVERY);
        return () => setGlitchLevel(0);
    }, []);
    return (
        <Screen>
            <AppHeader status="REVIEW YOUR RESULTS" statusMarkerX={1052} statusTextX={1088} statusY={27} statusCenter={1085} />

            {/* ── Chart ──────────────────────────────────────────────────── */}
            <Box x={0} y={88} w={730} h={54} border={2} color={C.cream60} />
            {/* Section titles stay centred in their bar; the tag stays at the bar's right end */}
            <Anchor at={366}>
                <Marker x={238} y={102} w={15} h={27} />
                <Label x={267} y={101} size={24}>Your Results Chart:</Label>
            </Anchor>
            <Anchor at={732}>
                <Label x={588} y={108} size={16} color={C.sysRed}>[SAMPLE DATA]</Label>
            </Anchor>

            <Grid x={0} y={166} w={730} h={555} cellW={36.5} cellH={39.564} line={2} color={C.gridFaint} />
            <Box x={13} y={158} w={698} h={536} border={4} color={C.cream60} />
            {[183, 365, 548].map(x => <div key={x} style={{ ...abs(x - SECTION_LINE / 2, 161, SECTION_LINE, 533), background: SECTION_COLOR, boxShadow: LINE_GLOW }} />)}

            {/* Columns take the same share of their slot as in Figma; their bars widen with them */}
            {COLUMNS.map((col, i) => (
                <ChartColumn key={i} x={col.x} w={col.w} level={CRITERIA[i]?.score ?? 0} col={i} />
            ))}

            {/* ── Raw stats (SAMPLE DATA) ────────────────────────────────── */}
            <Box x={0} y={721} w={730} h={57} border={2} color={C.cream80} />
            <Anchor at={365}>
                <Marker x={201} y={735} w={15} h={27} />
                <Label x={230} y={734} size={24}>Raw Stats Performance:</Label>
            </Anchor>
            <Anchor at={730}>
                <Label x={588} y={741} size={16} color={C.sysRed}>[SAMPLE DATA]</Label>
            </Anchor>
            {CRITERIA.map((c, i) => {
                const x = [0, 183, 365, 548][i];
                return (
                    <div key={c.short}>
                        <Box x={x} y={775} w={RAW_W[i]} h={199} border={1} color={C.cream60} />
                        {/* Name (marker + text) centred in the cell, bigger: 24 px (was 20) */}
                        <div style={{ ...abs(x, 784, RAW_W[i], 46), display: "flex", alignItems: "center", justifyContent: "center", gap: 7 }}>
                            <span className={PULSE} style={{ width: 11, height: 24, background: C.red, flex: "none" }} />
                            <span style={text(24, C.cream)}>{c.short}:</span>
                        </div>
                        {/* Score: bigger (56 px, was 40), centred in the space under the name */}
                        <div style={{ ...abs(x, 826, RAW_W[i], 148), display: "flex", alignItems: "center", justifyContent: "center" }}>
                            <CountUp to={c.score} col={i} />
                        </div>
                    </div>
                );
            })}

            {/* ── Final result breakdown (AI debrief) ────────────────────── */}
            <Box x={730} y={88} w={710} h={54} border={2} color={C.cream60} />
            <Anchor at={1085}>
                <Marker x={926} y={102} w={15} h={27} />
                <Label x={955} y={101} size={24}>Final Result Breakdown:</Label>
            </Anchor>
            <Box x={730} y={88} w={710} h={886} border={2} color={C.cream70} />
            <div className="at-scroll" style={{ position: "absolute", top: 192, height: 515, ...insetX(730, 1440, 35, 15), overflowY: "auto", paddingLeft: 21, boxSizing: "border-box" }}>
                <TypedParagraphs paragraphs={RESULT_BREAKDOWN} size={24} markerW={11} markerH={29} gap={30} />
            </div>

            {/* ── Details call-to-action ─────────────────────────────────── */}
            <Box x={730} y={721} w={710} h={57} border={2} color={C.cream80} />
            {/* Renamed to "Review details" (approved); marker + text centred in the bar */}
            <div style={{ ...abs(730, 721, 710, 57), display: "flex", alignItems: "center", justifyContent: "center", gap: 14 }}>
                <span className={PULSE} style={{ width: 15, height: 27, background: C.red, flex: "none" }} />
                <span style={text(26, C.cream)}>Review details:</span>
            </div>
            {/* Empty until GET DETAILS: then the fingerprint is placed, and Details opens */}
            <FingerprintPanel mode={printing ? "printing" : "empty"} onPrinted={onDetails} />
            {/* Own Figma size; same centre point as the main button on every other page */}
            <ActionButton
                label="GET DETAILS >" w={300} h={74} marker={{ x: 18, w: 15, h: 35 }} labelX={52}
                disabled={printing} onClick={() => setPrinting(true)}
            />

            <SessionFooter />
        </Screen>
    );
}

/** Raw Stats score that counts up in step with its chart column's blocks. */
function CountUp({ to, col }: { to: number; col: number }) {
    const [value, setValue] = useState(0);
    useEffect(() => {
        const timers = Array.from({ length: to }, (_, i) => setTimeout(() => setValue(i + 1), blockDelay(col, i + 1)));
        return () => timers.forEach(clearTimeout);
    }, [to, col]);
    return <span style={text(56, C.cream)}>{`${value}/10`}</span>;
}

function ChartColumn({ x, w, level, col }: { x: number; w: number; level: number; col: number }) {
    const cells = Array.from({ length: 10 }, (_, i) => 10 - i); // 10 at the top … 1 at the bottom
    return (
        <>
            {/* Grade column: keeps its thicker 3 px outline (approved earlier), in the shared section colour */}
            <Box x={x} y={COL_Y} w={w} h={COL_H} border={COL_BORDER} color={SECTION_COLOR} bg={C.bg} custom />
            {cells.map((lvl, row) => {
                const cellTop = COL_Y + COL_BORDER + row * CELL_H;
                return (
                    <div key={lvl}>
                        {/* Divider between cells: spans the column's inside, DIVIDER thick */}
                        {row > 0 && <div style={{
                            position: "absolute", left: sxOff(x, COL_BORDER),
                            width: `calc(${w}px * var(--kx, 1) - ${2 * COL_BORDER}px)`,
                            top: cellTop - DIVIDER / 2, height: DIVIDER, background: SECTION_COLOR,
                        }} />}
                        {/* Grade block: fills the cell's inside minus SEG_PAD on every side */}
                        {lvl <= level && (
                            <div style={{
                                position: "absolute",
                                left: sxOff(x, COL_BORDER + SEG_PAD),
                                width: `calc(${w}px * var(--kx, 1) - ${2 * (COL_BORDER + SEG_PAD)}px)`,
                                top: cellTop + DIVIDER / 2 + SEG_PAD,
                                height: CELL_H - DIVIDER - 2 * SEG_PAD,
                                background: segmentColor(lvl),
                                animation: `at-block-in 260ms ease-out ${blockDelay(col, lvl)}ms both`,
                            }} />
                        )}
                        {/* Scale number: right-aligned against the column's left edge, centred on its row */}
                        <div style={{
                            position: "absolute", left: sxOff(x, -(SCALE_W + SCALE_GAP)), width: SCALE_W,
                            top: cellTop, height: CELL_H,
                            display: "flex", alignItems: "center", justifyContent: "flex-end",
                        }}>
                            <span style={text(SCALE_SIZE, "rgba(238,238,204,0.88)")}>{`${lvl}-`}</span>
                        </div>
                    </div>
                );
            })}
        </>
    );
}
