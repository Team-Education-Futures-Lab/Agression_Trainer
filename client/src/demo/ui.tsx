// =============================================================================
// Shared UI primitives for the console-style demo.
//
// Every screen is laid out on the fixed 1440×1024 Figma stage, so the
// primitives take Figma coordinates (x, y, w, h) and position absolutely.
// =============================================================================

import type { CSSProperties, ReactNode } from "react";
import { C, FONT } from "./theme.ts";
import { abs, absFixed, fitImage, LINE_GLOW, SECTION_LINE, sectionLine, sx, sxOff, text } from "./layout.ts";
import { useTypewriter } from "./hooks.ts";
import { FingerprintPrint } from "./FingerprintPrint.tsx";
import logoAudioLines from "./assets/figma/logo-audio-lines.svg";
import fingerprintImg from "./assets/figma/fingerprint.png";
import fpCornerTl from "./assets/figma/fp-corner-tl.svg";
import fpCornerTr from "./assets/figma/fp-corner-tr.svg";
import fpCornerBl from "./assets/figma/fp-corner-bl.svg";
import fpCornerBr from "./assets/figma/fp-corner-br.svg";

// ─── Screen ───────────────────────────────────────────────────────────────────

/** Full 1440×1024 screen background. `outer` draws the 3 px frame some screens use. */
export function Screen({ children, outer = false }: { children: ReactNode; outer?: boolean }) {
    return (
        <div style={{ position: "absolute", inset: 0, background: C.bg, overflow: "hidden", fontFamily: FONT }}>
            {outer && <div style={{ ...abs(0, 0, 1440, 1024), ...sectionLine(0, 0, 1440, 1024), pointerEvents: "none" }} />}
            {children}
        </div>
    );
}

// ─── Anchored groups ──────────────────────────────────────────────────────────

/**
 * Keeps its children at their exact Figma size and spacing (no horizontal
 * stretch) and moves the whole group with the stretched layout so that the
 * Figma x-coordinate `at` stays aligned. Use the left edge, centre or right
 * edge of the panel a group belongs to:
 *   <Anchor at={0}>    → stays at the left edge
 *   <Anchor at={720}>  → stays centred on the page
 *   <Anchor at={1440}> → stays at the right edge
 * Children use normal Figma coordinates.
 */
export function Anchor({ at: a, children }: { at: number; children: ReactNode }) {
    return (
        <div style={{ position: "absolute", left: `calc(${a}px * var(--kx, 1) - ${a}px)`, top: 0, width: 0, height: 0 }}>
            <div style={{ position: "absolute", left: 0, top: 0, width: 0, height: 0, "--kx": "1" } as CSSProperties}>
                {children}
            </div>
        </div>
    );
}

// ─── Basic shapes ─────────────────────────────────────────────────────────────

interface BoxProps {
    x: number; y: number; w: number; h: number;
    border?: number;
    color?: string;
    bg?: string;
    style?: CSSProperties;
    children?: ReactNode;
    /** Use `border` / `color` as given instead of the shared section border (e.g. the chart's grade columns). */
    custom?: boolean;
}

/**
 * Outlined rectangle. Any outlined Box is drawn with the shared section line
 * (sectionLine) and glow; `border={0}` draws none, and `custom` keeps the given
 * `border` / `color`.
 */
export function Box({ x, y, w, h, border = 1, color = C.cream60, bg = "transparent", style, children, custom = false }: BoxProps) {
    const line: CSSProperties = !border ? { border: "none" }
        : custom ? { border: `${border}px solid ${color}`, boxShadow: LINE_GLOW }
        : sectionLine(x, y, w, h);
    return (
        <div style={{ ...abs(x, y, w, h), ...line, background: bg, ...style }}>
            {children}
        </div>
    );
}

/** Class that makes a red channel marker pulse like a status light (approved; CSS in theme.ts). */
export const PULSE = "at-pulse";

/** Solid "Channel marker" block (the red / cream accent bars). Keeps its exact size. Red ones pulse. */
export function Marker({ x, y, w, h, color = C.red, style, className }: {
    x: number; y: number; w: number; h: number; color?: string; style?: CSSProperties; className?: string;
}) {
    return <div className={className ?? (color === C.red ? PULSE : undefined)} style={{ ...absFixed(x, y, w, h), background: color, ...style }} />;
}

/** Text placed at a Figma coordinate. */
export function Label({ x, y, size, color = C.cream, children, style }: {
    x: number; y: number; size: number; color?: string; children: ReactNode; style?: CSSProperties;
}) {
    return <p style={{ ...abs(x, y), ...text(size, color), ...style }}>{children}</p>;
}

/**
 * Background grid made of cells that each carry their own border, exactly like
 * the Figma frames (adjacent cell borders double up into thicker lines).
 */
export function Grid({ x, y, w, h, cellW, cellH, line = 2, color = C.grid }: {
    x: number; y: number; w: number; h: number; cellW: number; cellH: number; line?: number; color?: string;
}) {
    const l = `${line}px`;
    const horiz = `linear-gradient(to right, ${color} 0 ${l}, transparent ${l} calc(100% - ${l}), ${color} calc(100% - ${l}))`;
    const vert  = `linear-gradient(to bottom, ${color} 0 ${l}, transparent ${l} calc(100% - ${l}), ${color} calc(100% - ${l}))`;
    return (
        <div style={{
            ...abs(x, y, w, h),
            backgroundImage: `${horiz}, ${vert}`,
            backgroundSize: `${cellW}px ${cellH}px`,
            pointerEvents: "none",
        }} />
    );
}

// ─── Buttons ──────────────────────────────────────────────────────────────────

interface ConsoleButtonProps {
    x: number; y: number; w: number; h: number;
    label: string;
    onClick?: () => void;
    disabled?: boolean;
    fontSize?: number;
    border?: number;
    borderColor?: string;
    /** Red marker, relative to the button's top-left corner. */
    marker?: { x: number; w: number; h: number };
    /** Label x offset inside the button. When omitted the label is centred in the space right of the marker. */
    labelX?: number;
    labelColor?: string;
    bg?: string;
    title?: string;
}

/** Outlined console button with the red channel marker, as used throughout the prototype. */
export function ConsoleButton({
    x, y, w, h, label, onClick, disabled = false, fontSize = 32, border = 3,
    borderColor = C.cream80, marker, labelX, labelColor = C.cream, bg = "transparent", title,
}: ConsoleButtonProps) {
    const markerEnd = marker ? marker.x + marker.w : 0;
    return (
        <button
            type="button"
            className="at-btn"
            title={title}
            disabled={disabled}
            onClick={onClick}
            style={{ ...abs(x, y, w, h), border: `${border}px solid ${borderColor}`, background: bg, padding: 0, boxShadow: LINE_GLOW }}
        >
            {marker && (
                <span className={PULSE} style={{
                    position: "absolute", left: marker.x - border, top: (h - marker.h) / 2 - border,
                    width: marker.w, height: marker.h, background: C.red,
                }} />
            )}
            <span style={{
                position: "absolute",
                top: 0, bottom: 0,
                left: (labelX ?? markerEnd) - border,
                right: labelX !== undefined ? undefined : 0,
                display: "flex", alignItems: "center",
                justifyContent: labelX !== undefined ? "flex-start" : "center",
                ...text(fontSize, labelColor),
            }}>
                {label}
            </span>
        </button>
    );
}

/**
 * The main bottom-right action of a page: RECORD ANSWER (Videos 1–4), Submit
 * (Record), GET DETAILS (Results) and TRY AGAIN (Details). Each keeps its own
 * Figma size, label and marker, but all share ONE centre point (approved): the
 * centre of RECORD ANSWER on Videos 2–4 (Figma x 1229, y 893.5, anchored at
 * x 1223.5 like that page). So the button never jumps between pages; a smaller
 * button simply sits in the middle of where the bigger one is.
 */
const ACTION = { anchor: 1223.5, cx: 1229, cy: 893.5 };

interface ActionButtonProps {
    label: string;
    /** The button's own size from its Figma page. */
    w: number;
    h: number;
    marker: { x: number; w: number; h: number };
    labelX?: number;
    /**
     * Figma x to centre on instead of the shared point, e.g. the middle of a
     * column the button sits in (Record page). The height stays shared.
     */
    centerX?: number;
    onClick?: () => void;
    disabled?: boolean;
    title?: string;
    bg?: string;
}

export function ActionButton({ label, w, h, marker, labelX, centerX, onClick, disabled, title, bg }: ActionButtonProps) {
    const cx = centerX ?? ACTION.cx;
    return (
        <Anchor at={centerX ?? ACTION.anchor}>
            <ConsoleButton
                x={cx - w / 2} y={ACTION.cy - h / 2} w={w} h={h} label={label}
                marker={marker} labelX={labelX} bg={bg}
                onClick={onClick} disabled={disabled} title={title}
            />
        </Anchor>
    );
}

/** Width of the BACK tab (Details pages); the header title starts after it. */
export const BACK_TAB_W = 165;

/**
 * "◄ BACK" tab (Details pages, user's choice): a full-height tab at the left end
 * of the section header bar at `y` (height `h`), drawn on top of it with the
 * shared section line, a pulsing red marker and 28 px text, so it clearly reads
 * as a control. Header content after it starts at BACK_TAB_W.
 */
export function BackButton({ onClick, y = 88, h = 54 }: { onClick: () => void; y?: number; h?: number }) {
    return (
        <Anchor at={0}>
            <button
                type="button" className="at-btn" aria-label="Back to the results" title="Back to the results"
                onClick={onClick}
                style={{ ...absFixed(0, y, BACK_TAB_W, h), ...sectionLine(0, y, BACK_TAB_W, h), outlineOffset: 0, background: C.bg, padding: 0 }}
            >
                <span className={PULSE} style={{ position: "absolute", left: 21 - SECTION_LINE, top: (h - 30) / 2 - SECTION_LINE / 2, width: 15, height: 30, background: C.red }} />
                <span style={{ position: "absolute", left: 53 - SECTION_LINE, top: 0, bottom: 0, display: "flex", alignItems: "center", gap: 9, ...text(28, C.cream) }}>
                    {/* Arrow drawn here (the font has no ◄, and the browser's stand-in is tiny), in
                        the text's own cream with the same phosphor glow as the text (user request) */}
                    <svg width={13} height={18} viewBox="0 0 13 18" aria-hidden
                         style={{ flex: "none", filter: "drop-shadow(0 0 6px rgba(238,238,204,0.45))" }}>
                        <path d="M 13 0 L 0 9 L 13 18 Z" fill="currentColor" />
                    </svg>
                    BACK
                </span>
            </button>
        </Anchor>
    );
}

// ─── Header / footer ──────────────────────────────────────────────────────────

interface HeaderProps {
    /** "large" = Page 1 / Camera Record header (32 px title), "small" = all other screens. */
    variant?: "large" | "small";
    /** Right-hand status text, e.g. "VIDEO: 1". */
    status: ReactNode;
    statusSize?: number;
    statusMarkerX: number;
    statusTextX: number;
    statusY: number;
    statusColor?: string;
    /** Figma x of the centre of the section below the status; the status is centred over it. */
    statusCenter: number;
    /**
     * Centre only the status TEXT (e.g. "VIDEO: 2", label and number as one) on
     * statusCenter, with the red marker sitting to its left (user request);
     * otherwise marker + text are centred together.
     */
    centerText?: boolean;
}

export function AppHeader({
    variant = "small", status, statusSize = 32, statusMarkerX, statusTextX, statusY, statusColor = C.cream, statusCenter,
    centerText = false,
}: HeaderProps) {
    const markerGap = statusTextX - statusMarkerX - 15;
    const large = variant === "large";
    return (
        <>
            <div style={{ ...abs(0, 0, 1440, 88), background: C.bg, borderBottom: `1px solid ${C.white20}` }}>
                {/* Identity group: exact Figma size and spacing, kept at the left edge */}
                <Anchor at={0}>
                    <div style={{ ...abs(30, 26, 36, 36), background: C.redBrand, border: `1px solid ${C.cream}` }}>
                        <img src={logoAudioLines} alt="" width={23} height={23} style={{ position: "absolute", left: 5, top: 5, width: 23, height: 23 }} />
                    </div>
                    {large ? (
                        <>
                            <Label x={79} y={25} size={32}>AGGRESSION TRAINER</Label>
                            <div style={{ ...abs(328, 33, 1, 22), background: C.white20 }} />
                            <Marker x={403} y={29} w={5} h={28} color="rgba(238,238,204,0.81)" />
                            <Label x={421} y={33} size={20} color={C.white60}>DE-ESCALATION PROTOCOL</Label>
                        </>
                    ) : (
                        <>
                            <Label x={80} y={30.5} size={24}>AGGRESSION TRAINER</Label>
                            <Marker x={328} y={30} w={5} h={28} color="rgba(238,238,204,0.81)" />
                            <Label x={345} y={32} size={20} color={C.white60}>DE-ESCALATION PROTOCOL</Label>
                        </>
                    )}
                </Anchor>
                {/* Status (e.g. "VIDEO: 1"): exact size, centred over the section below it (approved);
                    marker-to-text gap as in Figma */}
                {centerText ? (
                    <div style={{ position: "absolute", left: sx(statusCenter), top: statusY, transform: "translateX(-50%)", whiteSpace: "nowrap" }}>
                        <span className={PULSE} style={{ position: "absolute", right: `calc(100% + ${markerGap}px)`, top: 0, width: 15, height: 39, background: C.red }} />
                        <span style={text(statusSize, statusColor)}>{status}</span>
                    </div>
                ) : (
                    <div style={{
                        position: "absolute", left: sx(statusCenter), top: statusY, transform: "translateX(-50%)",
                        display: "flex", alignItems: "flex-start", gap: markerGap, whiteSpace: "nowrap",
                    }}>
                        <span className={PULSE} style={{ width: 15, height: 39, background: C.red, flex: "none" }} />
                        <span style={text(statusSize, statusColor)}>{status}</span>
                    </div>
                )}
            </div>
            <div style={{ ...abs(0, 0, 1440, 88), ...sectionLine(0, 0, 1440, 88), pointerEvents: "none" }} />
        </>
    );
}

export function SessionFooter() {
    return (
        <div style={{ ...abs(0, 974, 1440, 50), background: C.bg, ...sectionLine(0, 974, 1440, 50) }}>
            <Anchor at={0}>
                <Label x={79} y={15} size={16} color={C.white60}>▸ PRACTICE AT YOUR OWN PACE. YOU CANNOT PAUSE NOR LEAVE.</Label>
            </Anchor>
            <Anchor at={1440}>
                <div style={{ ...abs(947, 15), display: "flex", gap: 16, alignItems: "center", whiteSpace: "nowrap" }}>
                    <span style={text(16, C.sysRed)}>SYS:OK</span>
                    <span style={{ width: 1, height: 12, background: C.white13 }} />
                    <span style={text(16, C.white40)}>ILLUSTRATIVE TRAINING EXPERIENCE v2.0</span>
                </div>
            </Anchor>
        </div>
    );
}

// ─── Fingerprint panel (Results / Details, bottom right) ──────────────────────

/**
 * Fingerprint box: takes the same share of the bottom-right panel as in Figma
 * (box x 769 → 958). The fingerprint keeps its proportions, centred; the corner
 * marks keep their size and hug the box corners.
 *
 * `mode` (approved stamp animation): "shown" = the static fingerprint (Details
 * pages); "empty" = only the box (Results, before GET DETAILS); "printing" =
 * the fingerprint is placed pixel by pixel, then `onPrinted` fires.
 */
export function FingerprintPanel({ mode = "shown", onPrinted }: { mode?: "shown" | "empty" | "printing"; onPrinted?: () => void }) {
    const corner = (src: string, side: "left" | "right", y: number, rotate: number) => (
        <img src={src} alt="" width={15} height={15}
             style={{
                 position: "absolute", top: y, width: 15, height: 15,
                 left: side === "left" ? sxOff(769, 9) : sxOff(958, -23),
                 transform: rotate ? `rotate(${rotate}deg)` : undefined,
             }} />
    );
    return (
        <>
            <Box x={769} y={795} w={189} h={160} color={C.cream} />
            <div style={{ ...abs(769, 809, 189, 134), opacity: 0.8 }}>
                {mode === "shown" && <img src={fingerprintImg} alt="" style={fitImage("contain")} />}
                {mode === "printing" && <FingerprintPrint src={fingerprintImg} onDone={onPrinted} />}
            </div>
            {corner(fpCornerTr, "right", 804, 0)}
            {corner(fpCornerBr, "right", 932, 90)}
            {corner(fpCornerTl, "left", 804, -90)}
            {corner(fpCornerBl, "left", 932, 180)}
        </>
    );
}

// ─── Typewriter ───────────────────────────────────────────────────────────────

/** Blinking block cursor used after typewriter text. */
export function Cursor({ w = 9, h = 22, color = C.cream80, style }: { w?: number; h?: number; color?: string; style?: CSSProperties }) {
    return (
        <span style={{
            display: "inline-block", width: w, height: h, background: color,
            verticalAlign: "text-bottom", marginLeft: 4, animation: "at-blink 1s step-end infinite", ...style,
        }} />
    );
}

/**
 * Typewriter text split into paragraphs; each paragraph gets the cream
 * channel marker on its left, as in the Results / Details breakdown panels.
 */
export function TypedParagraphs({ paragraphs, size, msPerChar = 32, markerW = 11, markerH = 29, gap = 28, color = C.cream }: {
    paragraphs: string[]; size: number; msPerChar?: number; markerW?: number; markerH?: number; gap?: number; color?: string;
}) {
    const SEP = "\u0000";
    const typed = useTypewriter(paragraphs.join(SEP), msPerChar);
    const shown = typed.split(SEP);
    const typing = typed.length < paragraphs.join(SEP).length;
    return (
        <div style={{ display: "flex", flexDirection: "column", gap }}>
            {shown.map((p, i) => (
                <div key={i} style={{ position: "relative", paddingLeft: 0 }}>
                    <span style={{ position: "absolute", left: -(markerW + 11), top: 3, width: markerW, height: markerH, background: C.cream80 }} />
                    <p style={{ ...text(size, color), whiteSpace: "pre-wrap", wordBreak: "break-word" }}>
                        {p}
                        {typing && i === shown.length - 1 && <Cursor w={10} h={size * 0.9} />}
                    </p>
                </div>
            ))}
        </div>
    );
}
