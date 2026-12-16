// =============================================================================
// Layout helpers — every screen is drawn with Figma coordinates (1440×1024).
//
// Horizontal stretch (approved): Stage.tsx widens the canvas to the browser
// window's shape and sets the CSS variable --kx (≥ 1). All horizontal
// positions and panel widths are multiplied by --kx so panels, borders, grids
// and buttons reach both screen edges. Vertical values are never stretched,
// and text sizes are untouched.
//
//   abs()      — position AND width stretch (panels, boxes, text areas, lines)
//   absFixed() — position stretches, size stays exact (icons, markers, images)
// =============================================================================

import type { CSSProperties } from "react";
import { C, FONT } from "./theme.ts";

/** A horizontal Figma length, stretched by the current --kx factor. */
export function sx(v: number): string {
    return `calc(${v}px * var(--kx, 1))`;
}

/** A stretched Figma x plus an exact pixel offset, e.g. to hug a stretched box's edge. */
export function sxOff(v: number, offsetPx: number): string {
    return `calc(${v}px * var(--kx, 1) + ${offsetPx}px)`;
}

/**
 * A text area that fills a stretched panel (Figma x0 → x1) with exact pixel
 * insets on both sides, so the text keeps the Figma margin to the panel edge.
 */
export function insetX(x0: number, x1: number, padLeft: number, padRight: number): CSSProperties {
    return {
        left: sxOff(x0, padLeft),
        width: `calc(${x1 - x0}px * var(--kx, 1) - ${padLeft + padRight}px)`,
    };
}

/** Absolute position and optional size; x and width stretch horizontally. */
export function abs(x: number, y: number, w?: number, h?: number): CSSProperties {
    return {
        position: "absolute",
        left: sx(x),
        top: y,
        ...(w !== undefined ? { width: sx(w) } : {}),
        ...(h !== undefined ? { height: h } : {}),
        boxSizing: "border-box",
    };
}

/** Absolute position whose x stretches but whose size stays exactly w × h. */
export function absFixed(x: number, y: number, w?: number, h?: number): CSSProperties {
    return {
        position: "absolute",
        left: sx(x),
        top: y,
        ...(w !== undefined ? { width: w } : {}),
        ...(h !== undefined ? { height: h } : {}),
        boxSizing: "border-box",
    };
}

/** Image that keeps its proportions inside a (possibly stretched) box. */
export const fitImage = (fit: "contain" | "cover" = "contain"): CSSProperties => ({
    position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: fit, display: "block",
});

/** Share Tech Mono text style. */
export const text = (size: number, color: string = C.cream, extra: CSSProperties = {}): CSSProperties => ({
    fontFamily: FONT,
    fontSize: size,
    lineHeight: "normal",
    color,
    margin: 0,
    whiteSpace: "nowrap",
    ...extra,
});

// ─── Section lines (user requests) ────────────────────────────────────────────

/**
 * Every section / panel / window line on every page: ONE thickness and ONE
 * colour (user requests). The thickness is the one of the line between the HUD
 * terrain and sphere panels (two 2 px edges side by side = 4 px).
 *
 * To make EVERY line that thick, whether two panels share it or not, each
 * line is drawn CENTRED on its edge: half inside the box (border) and half
 * outside (outline). Two panels meeting or overlapping on an edge then still
 * give one 4 px line. On the page's outer edges, where the outer half would be
 * cut off, the whole line goes inside.
 */
export const SECTION_LINE = 4;
export const SECTION_COLOR = C.cream80;
/** Phosphor glow on borders and buttons, like the text's glow (user request): a halo inside and out. */
export const LINE_GLOW = "0 0 6px rgba(238,238,204,0.4), inset 0 0 6px rgba(238,238,204,0.2)";

/** The shared section line for a box at Figma (x, y, w, h); see SECTION_LINE. */
export function sectionLine(x: number, y: number, w: number, h: number): CSSProperties {
    const half = SECTION_LINE / 2;
    const width = (onPageEdge: boolean) => (onPageEdge ? SECTION_LINE : half);
    return {
        borderStyle: "solid",
        borderColor: SECTION_COLOR,
        borderTopWidth: width(y <= 0),
        borderLeftWidth: width(x <= 0),
        borderRightWidth: width(x + w >= 1440),
        borderBottomWidth: width(y + h >= 1024),
        outline: `${half}px solid ${SECTION_COLOR}`,
        boxShadow: LINE_GLOW,
    };
}

/**
 * Gap between a header counter's label and its number ("VIDEO:" 2, "RESPONSE:" 1),
 * in px: closer than a full space (≈ 20 px at 36 px), user request.
 */
export const COUNTER_GAP = 8;
