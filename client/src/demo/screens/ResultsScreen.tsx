// =============================================================================
// ResultsScreen — Figma "Page Results - Ver 2" (414:657), with real results
// (docs/results_feedback.md).
//
//   Your Results Chart     — one column per skill (Tone of Voice, Words, Body
//                            Language, Attention), each named with its score
//                            underneath; NO DATA when it could not be measured.
//   Final Result Breakdown — The Company's verdict and the per-skill texts from
//                            the Feedback LLM, typed out. "Processing" until the
//                            report arrives; built from the scores when the
//                            Feedback service is unavailable.
//   Conversation Log       — one cell per turn (▲ escalated / ▼ de-escalated /
//                            ■ held, with the clip's aggression level) and the
//                            outcome with the overall effectiveness score.
//                            Replaces the Raw Stats row, which repeated the chart.
//   GET DETAILS >          — "places" the fingerprint pixel by pixel in the
//                            empty fingerprint box, then opens the Details
//                            pages (one per turn).
//
// Build-up (approved): the chart's grade blocks power on one by one from the
// bottom, column after column, and each score counts up with them.
//
// No "<BACK" here: the user cannot return to earlier videos (approved).
// =============================================================================

import { useEffect, useState } from "react";
import type { FeedbackReport, SessionResults, TurnResult } from "@ar-training/shared";
import { C } from "../theme.ts";
import { abs, insetX, LINE_GLOW, SECTION_COLOR, SECTION_LINE, sxOff, text } from "../layout.ts";
import {
    Anchor, AppHeader, Box, ActionButton, FingerprintPanel, Grid, Label, Marker, PULSE, Screen,
    SessionFooter, TypedParagraphs,
} from "../ui.tsx";
import { breakdownParagraphs, CRITERION_LABELS, DIRECTION_ICON, DIRECTION_TEXT } from "../resultsData.ts";
import { REVIEW_GLITCH_EVERY, REVIEW_GLITCH_LEVEL, setGlitchLevel } from "../crtState.ts";

interface ResultsScreenProps {
    results: SessionResults;
    /** Null while the Feedback LLM is still writing (or when it failed). */
    report: FeedbackReport | null;
    /** The Feedback service is unavailable: no report will arrive. */
    feedbackFailed: boolean;
    onDetails: () => void;
}

/**
 * Chart columns, one per skill, in results.criteria order. Slimmer than Figma's
 * 88–92 (approved): all 78 wide, each centred where its Figma column was
 * (centres 100, 276.5, 454, 632), so they hug the slimmer grade blocks.
 */
const COL_W = 78;
const COLUMNS = [100, 276.5, 454, 632].map(centre => ({ x: centre - COL_W / 2, w: COL_W }));
const COL_Y = 188;
/** Shorter than Figma's 492, to make room for each column's name and score underneath. */
const COL_H = 432;
/** Column name and score under each column, inside the chart frame (which ends at y 694). */
const COL_NAME_Y = COL_Y + COL_H + 8;
const COL_SCORE_Y = COL_NAME_Y + 26;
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

/** Chart slots: x 0 → 183 → 365 → 548 → 730, so the last one ends exactly on the column line. */
const SLOT_X = [0, 183, 365, 548];
const SLOT_W = [183, 182, 183, 182];
/** Conversation Log: turn cells share x 0 → 480, the outcome cell takes 480 → 730. */
const LOG_TURNS_W = 480;
const LOG_Y = 775;
const LOG_H = 199;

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

export function ResultsScreen({ results, report, feedbackFailed, onDetails }: ResultsScreenProps) {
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

            <Grid x={0} y={166} w={730} h={555} cellW={36.5} cellH={39.564} line={2} color={C.gridFaint} />
            <Box x={13} y={158} w={698} h={536} border={4} color={C.cream60} />
            {[183, 365, 548].map(x => <div key={x} style={{ ...abs(x - SECTION_LINE / 2, 161, SECTION_LINE, 533), background: SECTION_COLOR, boxShadow: LINE_GLOW }} />)}

            {/* Columns take the same share of their slot as in Figma; their bars widen with them */}
            {COLUMNS.map((col, i) => {
                const c = results.criteria[i];
                if (!c) return null;
                return (
                    <div key={c.key}>
                        <ChartColumn x={col.x} w={col.w} level={c.score ?? 0} col={i} />
                        {/* Name and score under the column, centred in its slot */}
                        <div style={{ ...abs(SLOT_X[i]!, COL_NAME_Y, SLOT_W[i]!, 24), display: "flex", alignItems: "center", justifyContent: "center" }}>
                            <span style={text(20, C.cream80)}>{CRITERION_LABELS[c.key].short}</span>
                        </div>
                        <div style={{ ...abs(SLOT_X[i]!, COL_SCORE_Y, SLOT_W[i]!, 30), display: "flex", alignItems: "center", justifyContent: "center" }}>
                            {c.score === null
                                ? <span style={text(24, C.sysRed)}>NO DATA</span>
                                : <CountUp to={c.score} col={i} size={28} />}
                        </div>
                    </div>
                );
            })}

            {/* ── Conversation log ───────────────────────────────────────── */}
            <Box x={0} y={721} w={730} h={57} border={2} color={C.cream80} />
            <Anchor at={365}>
                <Marker x={215} y={735} w={15} h={27} />
                <Label x={244} y={734} size={24}>Conversation Log:</Label>
            </Anchor>
            <ConversationLog results={results} />

            {/* ── Final result breakdown (AI debrief) ────────────────────── */}
            <Box x={730} y={88} w={710} h={54} border={2} color={C.cream60} />
            <Anchor at={1085}>
                <Marker x={926} y={102} w={15} h={27} />
                <Label x={955} y={101} size={24}>Final Result Breakdown:</Label>
            </Anchor>
            <Box x={730} y={88} w={710} h={886} border={2} color={C.cream70} />
            <div className="at-scroll" style={{ position: "absolute", top: 192, height: 515, ...insetX(730, 1440, 35, 15), overflowY: "auto", paddingLeft: 21, boxSizing: "border-box" }}>
                {/* Remounts when the report arrives, so the new text is typed from the start */}
                <TypedParagraphs
                    key={report ? "report" : feedbackFailed ? "fallback" : "processing"}
                    paragraphs={breakdownParagraphs(results, report, feedbackFailed)}
                    size={24} msPerChar={report ? 14 : 32} markerW={11} markerH={29} gap={30}
                    color={report || feedbackFailed ? C.cream : C.cream70}
                />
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

/** Score that counts up in step with its chart column's blocks. */
function CountUp({ to, col, size }: { to: number; col: number; size: number }) {
    const [value, setValue] = useState(0);
    useEffect(() => {
        const timers = Array.from({ length: to }, (_, i) => setTimeout(() => setValue(i + 1), blockDelay(col, i + 1)));
        return () => timers.forEach(clearTimeout);
    }, [to, col]);
    return <span style={text(size, C.cream)}>{`${value}/10`}</span>;
}

/** Turn cells switch on one by one after the chart's columns have started. */
const LOG_START_MS = BUILD_START_MS + 4 * BUILD_COLUMN_MS;
const LOG_STEP_MS = 180;

function directionColor(d: TurnResult["direction"]): string {
    return d === "escalated" ? C.sysRed : d === "de-escalated" ? C.cream : C.cream60;
}

/**
 * One cell per turn (direction icon, aggression level of the clip) and the
 * outcome cell (verdict and overall effectiveness, counting up).
 */
function ConversationLog({ results }: { results: SessionResults }) {
    const turns = results.turns;
    const cellW = LOG_TURNS_W / Math.max(turns.length, 1);
    const narrow = cellW < 110;
    const o = results.outcome;
    const good = o.result === "de-escalated";
    const outcomeDelay = LOG_START_MS + turns.length * LOG_STEP_MS;
    return (
        <>
            {turns.map((t, i) => {
                const x = i * cellW;
                const appear = { animation: `at-block-in 260ms ease-out ${LOG_START_MS + i * LOG_STEP_MS}ms both` };
                return (
                    <div key={t.turn_id}>
                        <Box x={x} y={LOG_Y} w={cellW} h={LOG_H} border={1} color={C.cream60} />
                        <div style={{ ...abs(x, LOG_Y, cellW, LOG_H), display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 8, ...appear }}>
                            <span style={text(narrow ? 18 : 22, C.cream)}>{narrow ? `T${t.turn_id}` : `TURN ${t.turn_id}`}</span>
                            <span style={text(48, directionColor(t.direction))}>{DIRECTION_ICON[t.direction]}</span>
                            <span style={text(narrow ? 14 : 16, C.cream70)}>{narrow ? `LV${t.aggression_level}` : `AGGR. LV ${t.aggression_level}`}</span>
                        </div>
                    </div>
                );
            })}
            <Box x={LOG_TURNS_W} y={LOG_Y} w={730 - LOG_TURNS_W} h={LOG_H} border={1} color={C.cream60} />
            <div style={{
                ...abs(LOG_TURNS_W, LOG_Y, 730 - LOG_TURNS_W, LOG_H),
                display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 6,
                animation: `at-block-in 260ms ease-out ${outcomeDelay}ms both`,
            }}>
                <span style={{ display: "flex", alignItems: "center", gap: 7 }}>
                    <span className={PULSE} style={{ width: 11, height: 22, background: C.red, flex: "none" }} />
                    <span style={text(20, C.cream80)}>Outcome:</span>
                </span>
                <span style={text(26, good ? C.cream : C.sysRed)}>{DIRECTION_TEXT[o.result]}</span>
                <OutcomeScore to={o.score} delay={outcomeDelay} />
            </div>
        </>
    );
}

/** The overall effectiveness score, counting up once the outcome cell is on. */
function OutcomeScore({ to, delay }: { to: number; delay: number }) {
    const [value, setValue] = useState(0);
    useEffect(() => {
        const timers = Array.from({ length: to }, (_, i) => setTimeout(() => setValue(i + 1), delay + (i + 1) * 60));
        return () => timers.forEach(clearTimeout);
    }, [to, delay]);
    return <span style={text(48, C.cream)}>{`${value}/10`}</span>;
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
