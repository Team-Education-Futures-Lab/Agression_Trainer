// =============================================================================
// IntroScreen — "Employee intake" (user's choice from the intro research:
// the Intake direction, carried by a typed briefing). Replaces the Home page in
// the flow; HomeScreen.tsx is kept, unused.
//
// The Company runs everything: dry, over-polite, absolute (user direction,
// like Lethal Company's Company). Layout, in two parts that differ from the
// loading screen on purpose (full-height sections with header bars instead of
// floating boxes):
//   • left  — ORIENTATION BRIEFING: a terminal that types the briefing
//             (placeholder symbols until the user's script arrives), then the
//             camera / microphone ACCESS REQUEST (same question as before);
//   • right, top    — EMPLOYEE ID: the trainee's ID card fills in while the
//             briefing types; the face is a heavily pixelated, glitching dark
//             silhouette;
//   • right, bottom — FINGERPRINT: the same fingerprint slot as on the Results
//             page. "Yes." stamps the thumbprint into it, the ID turns
//             AUTHORISED, then the session starts (onAccept).
// =============================================================================

import { useEffect, useRef, useState } from "react";
import type { CSSProperties } from "react";
import { C } from "../theme.ts";
import { absFixed, insetX, LINE_GLOW, text } from "../layout.ts";
import { useTypewriter } from "../hooks.ts";
import { Anchor, AppHeader, Box, ConsoleButton, Cursor, Grid, Label, Marker, Screen, SessionFooter } from "../ui.tsx";
import fingerprintImg from "../assets/figma/fingerprint.png";
import fpCornerTl from "../assets/figma/fp-corner-tl.svg";
import fpCornerTr from "../assets/figma/fp-corner-tr.svg";
import fpCornerBl from "../assets/figma/fp-corner-bl.svg";
import fpCornerBr from "../assets/figma/fp-corner-br.svg";

// ─── Layout (Figma coordinates) ───────────────────────────────────────────────

/** Left terminal | right column split (58 % / 42 %). */
const SPLIT = 838;
/** Right column: ID section on top, thumbprint section below. */
const THUMB_Y = 640;
const BAR_H = 66;
const BODY_Y = 88 + BAR_H;
/** Section headers: marker and text this far in from the section's left edge (shared app-wide). */
const HEADER_MARKER_X = 21;
const HEADER_TEXT_X = 53;
const RIGHT_CENTER = (SPLIT + 1440) / 2;
const ALERT_RED = "#e31616";

// ─── Briefing script ──────────────────────────────────────────────────────────

/**
 * PLACEHOLDER: random symbols until the user provides the exact script. Replace
 * this array with the real paragraphs (one string per paragraph).
 */
const SCRIPT: string[] = placeholderScript([118, 96, 124, 84]);
const SEP = "\u0000";
const SCRIPT_FULL = SCRIPT.join(SEP);
/** Briefing typing speed (ms per character). */
const TYPE_MS = 20;
/** Font size of the typed briefing paragraphs. */
const BRIEFING_SIZE = 24;

/** The camera / microphone question: unchanged from the old popup. */
const REQUEST_TEXT = "The following sequence requires access to your camera to record your response.\nDo you accept?";

/** After "Yes.": the thumbprint is stamped, the ID turns AUTHORISED, then the session starts. */
const STAMP_MS = 1200;
const SEALED_AT_MS = 640;
const DONE_MS = STAMP_MS + 1000;

/** Deterministic pseudo-random numbers (same placeholder text and barcode on every visit). */
function seeded(seed: number): () => number {
    let s = seed >>> 0;
    return () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296;
}

function placeholderScript(lengths: number[]): string[] {
    const rand = seeded(0x3f2a);
    const glyphs = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789#%&/<>=+*_:-";
    const kata = "ｱｲｳｴｵｶｷｸｹｺｻｼｽｾｿﾀﾁﾂﾃﾄﾅﾆﾇﾈﾉﾊﾋﾌﾍﾎﾏﾐﾑﾒﾓﾔﾕﾖﾗﾘﾙﾚﾛﾜ";
    return lengths.map(len => {
        const words: string[] = [];
        let total = 0;
        while (total < len) {
            const set = rand() < 0.12 ? kata : glyphs;
            const n = 2 + Math.floor(rand() * 8);
            let w = "";
            for (let i = 0; i < n; i++) w += set[Math.floor(rand() * set.length)];
            words.push(w);
            total += n + 1;
        }
        return words.join(" ") + ".";
    });
}

const today = () => {
    const d = new Date();
    return `${String(d.getDate()).padStart(2, "0")}.${String(d.getMonth() + 1).padStart(2, "0")}.${d.getFullYear()}`;
};
const makeEmployeeNo = () => {
    const n = String(1000 + Math.floor(Math.random() * 9000));
    const hex = Math.floor(Math.random() * 0xffff).toString(16).toUpperCase().padStart(4, "0");
    return `AT-${n}-${hex}`;
};

// ─── Screen ───────────────────────────────────────────────────────────────────

interface IntroScreenProps {
    /** Called once the trainee has authorised camera access and the thumbprint is sealed. */
    onAccept: () => void;
    /** Open with the briefing already typed and the access request showing (page preview). */
    skipBriefing?: boolean;
}

type RequestState = "auto" | "deferred" | "granted";

export function IntroScreen({ onAccept, skipBriefing = false }: IntroScreenProps) {
    const [skipped, setSkipped] = useState(skipBriefing);
    const [request, setRequest] = useState<RequestState>("auto");
    const [sealed, setSealed] = useState(false);
    const [employeeNo] = useState(makeEmployeeNo);
    const [issued] = useState(today);

    // Briefing: typed (or shown at once after SKIP).
    const typed = useTypewriter(skipped ? "" : SCRIPT_FULL, TYPE_MS);
    const shown = skipped ? SCRIPT_FULL : typed;
    const briefingDone = shown.length >= SCRIPT_FULL.length;
    const progress = shown.length / SCRIPT_FULL.length;
    const paragraphs = shown.split(SEP);

    // The access request appears once the briefing is done ("Not yet." folds it away).
    const requestOpen = briefingDone && request === "auto";
    const question = useTypewriter(requestOpen ? REQUEST_TEXT : "", 30);

    // "Yes.": stamp the thumbprint, seal the ID, then start the session.
    const acceptRef = useRef(onAccept);
    useEffect(() => { acceptRef.current = onAccept; }, [onAccept]);
    useEffect(() => {
        if (request !== "granted") return;
        const seal = setTimeout(() => setSealed(true), SEALED_AT_MS);
        const done = setTimeout(() => acceptRef.current(), DONE_MS);
        return () => { clearTimeout(seal); clearTimeout(done); };
    }, [request]);

    return (
        <Screen outer>
            <AppHeader status="ORIENTATION" statusMarkerX={1100} statusTextX={1140} statusY={24} statusCenter={RIGHT_CENTER} />

            {/* ── Left: ORIENTATION BRIEFING terminal ── */}
            <Box x={0} y={88} w={SPLIT} h={886} border={2} />
            <Box x={0} y={88} w={SPLIT} h={BAR_H} border={2} />
            <Anchor at={0}>
                <Marker x={HEADER_MARKER_X} y={104} w={15} h={35} />
                <Label x={HEADER_TEXT_X} y={102} size={32}>ORIENTATION BRIEFING:</Label>
            </Anchor>
            {!briefingDone && (
                <Anchor at={SPLIT}>
                    <button type="button" className="at-btn" onClick={() => setSkipped(true)} title="Show the whole briefing"
                            style={{ ...absFixed(SPLIT - 24 - 104, 104, 104, 34), background: "transparent", border: "none", padding: 0, ...text(18, C.cream60) }}>
                        SKIP ▸▸
                    </button>
                </Anchor>
            )}

            {/* Paragraph gutter: a thin rule with the paragraph numbers */}
            <Anchor at={0}>
                <div aria-hidden style={{ ...absFixed(64, BODY_Y, 1, 820), background: "rgba(238,238,204,0.14)" }} />
            </Anchor>
            <div style={{ position: "absolute", top: BODY_Y + 22, ...insetX(0, SPLIT, 0, 36) }}>
                <p style={text(20, C.cream)}>
                    <span style={{ display: "inline-block", width: 64, textAlign: "center", color: "rgba(238,238,204,0.35)" }}>▸</span>
                    <span style={{ paddingLeft: 24 }}>THE COMPANY · EMPLOYEE ORIENTATION TERMINAL</span>
                </p>
                <p style={{ ...text(15, C.cream60), marginTop: 6, paddingLeft: 88 }}>TERMINAL 07 · SESSION 0x3F2A · 研修プログラム</p>
                <div style={{ marginLeft: 88, marginTop: 16, borderBottom: "1px dashed rgba(238,238,204,0.25)" }} />
                <div style={{ marginTop: 22, display: "flex", flexDirection: "column", gap: 20 }}>
                    {paragraphs.map((t, i) => (
                        <div key={i} style={{ display: "flex", alignItems: "baseline" }}>
                            <span style={{ ...text(18, "rgba(238,238,204,0.35)"), width: 64, textAlign: "center", flex: "none" }}>
                                {String(i + 1).padStart(2, "0")}
                            </span>
                            <p style={{ ...text(BRIEFING_SIZE, C.cream80), paddingLeft: 24, lineHeight: 1.55, letterSpacing: 1, whiteSpace: "normal", wordBreak: "break-word" }}>
                                {t}
                                {!briefingDone && i === paragraphs.length - 1 && <Cursor w={12} h={BRIEFING_SIZE} />}
                            </p>
                        </div>
                    ))}
                </div>
            </div>

            {/* Access request: in the terminal once the briefing is done */}
            {requestOpen && <AccessRequest question={question} onCancel={() => setRequest("deferred")} onAccept={() => setRequest("granted")} />}
            {request === "deferred" && (
                <TerminalNote line="> AUTHORISATION DEFERRED. THE COMPANY CAN WAIT."
                              action={{ label: "REVIEW REQUEST", onClick: () => setRequest("auto") }} />
            )}
            {request === "granted" && (
                <TerminalNote line={sealed ? "> AUTHORISED. PROCEEDING TO YOUR FIRST ASSESSMENT..." : "> AUTHORISATION RECEIVED. APPLYING BIOMETRIC SEAL..."} />
            )}

            {/* ── Right, top: EMPLOYEE ID ── */}
            <Box x={SPLIT} y={88} w={1440 - SPLIT} h={THUMB_Y - 88} border={2} />
            <Box x={SPLIT} y={88} w={1440 - SPLIT} h={BAR_H} border={2} />
            <Anchor at={SPLIT}>
                <Marker x={SPLIT + HEADER_MARKER_X} y={104} w={15} h={35} />
                <Label x={SPLIT + HEADER_TEXT_X} y={102} size={32}>EMPLOYEE ID:</Label>
            </Anchor>
            <EmployeeCard progress={progress} sealed={sealed} employeeNo={employeeNo} issued={issued} />

            {/* ── Right, bottom: FINGERPRINT ── */}
            <Box x={SPLIT} y={THUMB_Y} w={1440 - SPLIT} h={974 - THUMB_Y} border={2} />
            <Box x={SPLIT} y={THUMB_Y} w={1440 - SPLIT} h={BAR_H} border={2} />
            <Anchor at={SPLIT}>
                <Marker x={SPLIT + HEADER_MARKER_X} y={THUMB_Y + 16} w={15} h={35} />
                <Label x={SPLIT + HEADER_TEXT_X} y={THUMB_Y + 14} size={32}>FINGERPRINT:</Label>
            </Anchor>
            <Anchor at={RIGHT_CENTER}>
                <ThumbprintSlot stamping={request === "granted"} sealed={sealed} />
            </Anchor>

            <SessionFooter />
        </Screen>
    );
}

// ─── Access request (in the terminal) ─────────────────────────────────────────

const REQ_Y = 712;
const REQ_H = 238;

/** The camera / microphone request: same question and choices as the old popup, in the popup's style. */
function AccessRequest({ question, onCancel, onAccept }: { question: string; onCancel: () => void; onAccept: () => void }) {
    return (
        <div role="dialog" aria-label="Camera access request" style={{
            position: "absolute", top: REQ_Y, height: REQ_H, ...insetX(0, SPLIT, 28, 28), boxSizing: "border-box",
            border: `2px solid ${C.cream80}`, boxShadow: LINE_GLOW, background: C.bg, animation: "at-block-in 420ms ease-out both",
        }}>
            {/* Fixed-size content (the buttons use page coordinates, so no stretch in here) */}
            <div style={{ position: "absolute", inset: 0, "--kx": "1" } as CSSProperties}>
            <div style={{
                position: "absolute", left: 0, top: 0, right: 0, height: 44, background: C.red,
                backgroundImage: "repeating-linear-gradient(-45deg, rgba(0,0,0,0.28) 0 7px, transparent 7px 14px)",
                backgroundSize: "34% 100%", backgroundRepeat: "no-repeat", backgroundPosition: "right",
                display: "flex", alignItems: "center", justifyContent: "space-between", padding: "0 18px",
            }}>
                <span style={text(22, C.cream)}>⚠ ACCESS REQUEST</span>
                <span style={text(14, C.cream80)}>CAM-01 · MIC-01 // 権限要求</span>
            </div>
            <p style={{ position: "absolute", left: 20, right: 20, top: 58, ...text(22, C.cream), lineHeight: 1.4, whiteSpace: "pre-wrap" }}>
                {question}
                {question.length < REQUEST_TEXT.length && <Cursor w={10} h={20} />}
            </p>
            <p style={{ position: "absolute", left: 20, bottom: 22, ...text(15, C.cream60) }}>DEVICES: CAMERA · MICROPHONE</p>
            <div style={{ position: "absolute", right: 20, bottom: 16, width: 200 * 2 + 18, height: 58 }}>
                <ConsoleButton
                    x={0} y={0} w={200} h={58} label="Not yet." fontSize={26} onClick={onCancel}
                    border={2} borderColor="rgba(238,238,204,0.65)" bg={C.bg} labelColor={C.cream60} marker={{ x: 15, w: 13, h: 30 }}
                />
                <ConsoleButton
                    x={218} y={0} w={200} h={58} label="Yes." fontSize={26} onClick={onAccept}
                    border={3} borderColor={C.cream} bg={C.bg} labelColor={C.cream} marker={{ x: 15, w: 13, h: 30 }}
                />
            </div>
            </div>
        </div>
    );
}

/** A console line in the request's place (after "Not yet." or "Yes."), with an optional button. */
function TerminalNote({ line, action }: { line: string; action?: { label: string; onClick: () => void } }) {
    return (
        <div style={{ position: "absolute", top: REQ_Y + 60, height: 120, ...insetX(0, SPLIT, 28, 28) }}>
            <div style={{ position: "absolute", inset: 0, "--kx": "1" } as CSSProperties}>
            <p style={{ position: "absolute", left: 60, top: 0, ...text(20, C.cream80) }}>
                {line}<Cursor w={10} h={20} />
            </p>
            {action && (
                <div style={{ position: "absolute", left: 60, top: 48, width: 280, height: 58 }}>
                    <ConsoleButton x={0} y={0} w={280} h={58} label={action.label} fontSize={24} onClick={action.onClick}
                                   border={2} bg={C.bg} marker={{ x: 15, w: 13, h: 30 }} />
                </div>
            )}
            </div>
        </div>
    );
}

// ─── Employee ID card ─────────────────────────────────────────────────────────

/**
 * The card is a frame, so its width scales with the screen: it takes 86 % of
 * the section's width (≈ 770 px at 1919×919, ≈ 655 px at 1366×768), centred,
 * but never less than CARD_MIN_W so its fixed-size text always fits.
 */
const CARD_SHARE = 0.86;
const CARD_MIN_W = 620;
const CARD_H = 380;
const CARD_Y = BODY_Y + (THUMB_Y - BODY_Y - CARD_H) / 2;
const NAME = "ちけん なげと";
/** Font sizes on the card. The name is always the biggest field. */
const CARD_FONT = { label: 17, nameLabel: 20, value: 21, status: 20, name: 30, title: 25, subtitle: 15, caption: 13, serial: 14, fine: 13 };
const PHOTO_W = 150;
const PHOTO_H = 190;

/** Barcode bars (deterministic): [width, gap] pairs. */
const BARCODE = (() => {
    const rand = seeded(0x7a11);
    const bars: [number, number][] = [];
    let total = 0;
    while (total < 168) {
        const w = 1 + Math.floor(rand() * 3);
        const g = 1 + Math.floor(rand() * 2);
        bars.push([w, g]);
        total += w + g;
    }
    return bars;
})();

/**
 * The trainee's ID card. Its fields are "assigned" one after another while the
 * briefing types (driven by `progress`, 0…1); STATUS turns AUTHORISED once the
 * thumbprint is sealed.
 */
function EmployeeCard({ progress, sealed, employeeNo, issued }: { progress: number; sealed: boolean; employeeNo: string; issued: string }) {
    // A field appears when the briefing passes `at`, then types out over the next 8 %.
    const field = (value: string, at: number) => {
        if (progress < at) return null;
        return value.slice(0, Math.ceil(Math.min(1, (progress - at) / 0.08) * value.length));
    };
    const rows: { label: string; value: string | null }[] = [
        { label: "EMPLOYEE NO.", value: field(employeeNo, 0.04) },
        { label: "NAME", value: field(NAME, 0.18) },
        { label: "POSITION", value: field("TRAINEE · DE-ESCALATION", 0.32) },
        { label: "CLEARANCE", value: field("LEVEL 0 · PROVISIONAL", 0.46) },
        { label: "ISSUED", value: field(issued, 0.6) },
        { label: "STATUS", value: sealed ? "AUTHORISED" : field("PENDING AUTHORISATION", 0.74) },
    ];
    return (
        <div style={{
            position: "absolute", top: CARD_Y, height: CARD_H,
            left: `calc(${RIGHT_CENTER}px * var(--kx, 1))`, transform: "translateX(-50%)",
            width: `max(${CARD_MIN_W}px, calc(${(1440 - SPLIT) * CARD_SHARE}px * var(--kx, 1)))`,
            boxSizing: "border-box", border: `2px solid ${C.cream80}`, boxShadow: LINE_GLOW, background: "#101013", overflow: "hidden",
        }}>
          {/* Contents keep their exact size (only the card's frame stretches). */}
          <div style={{ position: "absolute", inset: 0, "--kx": "1" } as CSSProperties}>
            <Grid x={0} y={44} w={1200} h={CARD_H - 44} cellW={24} cellH={24} line={1} color="rgba(238,238,238,0.05)" />
            {/* Company strip */}
            <div style={{
                position: "absolute", left: 0, top: 0, right: 0, height: 44, background: C.red,
                display: "flex", alignItems: "center", justifyContent: "space-between", padding: "0 16px",
            }}>
                <span style={{ ...text(CARD_FONT.title, C.cream), letterSpacing: 4 }}>THE COMPANY</span>
                <span style={text(CARD_FONT.subtitle, C.cream80)}>社員証 · EMPLOYEE IDENTIFICATION</span>
            </div>

            {/* Photo: withheld (pixelated, glitching dark silhouette) */}
            <div style={{ position: "absolute", left: 20, top: 62, width: PHOTO_W, height: PHOTO_H, border: `1px solid ${C.cream60}` }}>
                <ObscuredPortrait scanning={!sealed} />
            </div>
            <p style={{ position: "absolute", left: 0, top: 62 + PHOTO_H + 8, width: PHOTO_W + 40, textAlign: "center", ...text(CARD_FONT.caption, C.cream60) }}>IMAGE WITHHELD · 非公開</p>

            {/* Fields */}
            <div style={{ position: "absolute", left: 192, top: 64, right: 18, display: "flex", flexDirection: "column", gap: 9 }}>
                {rows.map(r => {
                    const status = r.label === "STATUS";
                    const name = r.label === "NAME";
                    return (
                        <div key={r.label} style={{ display: "flex", alignItems: "baseline", gap: 10, height: name ? 38 : 27 }}>
                            <span style={{ ...text(name ? CARD_FONT.nameLabel : CARD_FONT.label, C.cream60), width: 138, flex: "none" }}>{r.label}</span>
                            {r.value === null ? (
                                <span style={text(CARD_FONT.value, "rgba(238,238,204,0.25)")}>· · · · · ·</span>
                            ) : (
                                <span style={{
                                    ...text(name ? CARD_FONT.name : status ? CARD_FONT.status : CARD_FONT.value, status ? (sealed ? C.cream : ALERT_RED) : C.cream),
                                    animation: status && !sealed ? "at-lockpulse 1.4s ease-in-out infinite" : undefined,
                                }}>{r.value}</span>
                            )}
                        </div>
                    );
                })}
            </div>

            {/* Barcode + serial, fine print */}
            <div style={{ position: "absolute", left: 20, bottom: 34, height: 34, display: "flex", alignItems: "stretch" }}>
                {BARCODE.map(([w, g], i) => <span key={i} style={{ width: w, marginRight: g, background: C.cream80 }} />)}
            </div>
            <p style={{ position: "absolute", left: 20, bottom: 12, ...text(CARD_FONT.serial, C.cream60), letterSpacing: 2 }}>{employeeNo.replace(/-/g, " ")} · 0x3F2A</p>
            <p style={{ position: "absolute", right: 18, bottom: 12, textAlign: "right", ...text(CARD_FONT.fine, C.cream60), lineHeight: 1.6 }}>
                PROPERTY OF THE COMPANY. NON-TRANSFERABLE.<br />IF FOUND, RETURN TO THE COMPANY.
            </p>
          </div>
        </div>
    );
}

/**
 * The ID photo, withheld: a dark head-and-shoulders silhouette on a dim
 * backlight, drawn at 30×38 "pixels" and scaled up hard, with glitches
 * (rows torn sideways, noise, the odd red band) and a scan line while the ID
 * is being processed.
 */
function ObscuredPortrait({ scanning }: { scanning: boolean }) {
    const ref = useRef<HTMLCanvasElement | null>(null);
    useEffect(() => {
        const canvas = ref.current;
        const ctx = canvas?.getContext("2d");
        if (!canvas || !ctx) return;
        const W = 30;
        const H = 38;
        canvas.width = W;
        canvas.height = H;
        const inside = (x: number, y: number) => {
            const hx = (x - 15) / 6.8, hy = (y - 15) / 8.6;
            if (hx * hx + hy * hy <= 1) return true;                // head
            if (x >= 12 && x <= 17 && y >= 21 && y <= 28) return true; // neck
            const sx = (x - 15) / 15.5, sy = (y - 41) / 12.5;
            return sx * sx + sy * sy <= 1;                           // shoulders
        };
        const img = ctx.createImageData(W, H);
        let t = 0;
        const draw = () => {
            t++;
            // Glitch: tear a few rows sideways now and then.
            const shift = new Array<number>(H).fill(0);
            const tears = Math.random() < 0.5 ? 1 + Math.floor(Math.random() * 3) : 0;
            for (let k = 0; k < tears; k++) {
                const y0 = Math.floor(Math.random() * H);
                const hgt = 1 + Math.floor(Math.random() * 4);
                const s = (Math.random() < 0.5 ? -1 : 1) * (1 + Math.floor(Math.random() * 5));
                for (let y = y0; y < Math.min(H, y0 + hgt); y++) shift[y] = s;
            }
            const redRow = Math.random() < 0.08 ? Math.floor(Math.random() * H) : -1;
            for (let y = 0; y < H; y++) {
                for (let x = 0; x < W; x++) {
                    const sxp = ((x - shift[y]) % W + W) % W;
                    const i = (y * W + x) * 4;
                    let r: number, g: number, b: number;
                    if (inside(sxp, y)) {
                        const v = 8 + Math.random() * 10;                // near-black silhouette
                        r = v; g = v; b = v + 2;
                    } else {
                        // Dim cream backlight, brighter towards the top, with noise and a slow wave.
                        const v = 0.16 + 0.1 * (1 - y / H) + 0.05 * Math.sin(y * 0.6 + t * 0.35) + (Math.random() - 0.5) * 0.12;
                        r = 238 * v; g = 238 * v; b = 204 * v;
                        if (Math.random() < 0.012) { r = 238; g = 238; b = 204; } // static sparkle
                    }
                    if (y === redRow || y === redRow + 1) { r = Math.min(255, r + 120); g *= 0.4; b *= 0.4; }
                    img.data[i] = r; img.data[i + 1] = g; img.data[i + 2] = b; img.data[i + 3] = 255;
                }
            }
            ctx.putImageData(img, 0, 0);
        };
        draw();
        const id = setInterval(draw, 90);
        return () => clearInterval(id);
    }, []);
    return (
        <div style={{ position: "absolute", inset: 0, overflow: "hidden" }}>
            <canvas ref={ref} style={{
                width: "100%", height: "100%", imageRendering: "pixelated", display: "block",
                filter: "contrast(1.1) drop-shadow(-1.5px 0 0 rgba(60,200,255,0.35)) drop-shadow(1.5px 0 0 rgba(255,40,40,0.35))",
            }} />
            {/* Fine scanlines, like the face monitor */}
            <div aria-hidden style={{ position: "absolute", inset: 0, backgroundImage: "repeating-linear-gradient(to bottom, rgba(0,0,0,0.35) 0 1px, transparent 1px 3px)" }} />
            {scanning && (
                <div aria-hidden style={{
                    position: "absolute", left: 0, right: 0, height: 2, background: C.cream,
                    boxShadow: "0 0 8px 2px rgba(238,238,204,0.6)", animation: "at-scan 1.8s linear infinite",
                }} />
            )}
        </div>
    );
}

// ─── Thumbprint slot ──────────────────────────────────────────────────────────

const SLOT_W = 189;
const SLOT_H = 160;
const SLOT_X = RIGHT_CENTER - 230;
const SLOT_Y = THUMB_Y + BAR_H + (974 - THUMB_Y - BAR_H - SLOT_H) / 2;

/**
 * The fingerprint slot (same box and corner marks as on the Results page).
 * Empty until "Yes."; then a thumb presses down (the slot lights up under it,
 * a flash at contact) and leaves the print, the ink spreading from the centre.
 */
function ThumbprintSlot({ stamping, sealed }: { stamping: boolean; sealed: boolean }) {
    const corner = (src: string, x: number, y: number, rotate: number) => (
        <img src={src} alt="" width={15} height={15}
             style={{ ...absFixed(x, y, 15, 15), transform: rotate ? `rotate(${rotate}deg)` : undefined }} />
    );
    const anim = (name: string): CSSProperties => ({ animation: `${name} ${STAMP_MS}ms ease-out both` });
    const readouts: [string, string, boolean][] = [
        ["SEAL", sealed ? "IMPRINTED" : stamping ? "APPLYING..." : "AWAITING THUMB", sealed],
        ["MATCH", sealed ? "100.0 %" : "--.- %", sealed],
        ["指紋", sealed ? "登録済" : "未登録", sealed],
    ];
    return (
        <>
            <div style={{
                ...absFixed(SLOT_X, SLOT_Y, SLOT_W, SLOT_H), border: `1px solid ${C.cream}`,
                boxShadow: LINE_GLOW, overflow: "hidden",
            }}>
                {stamping && (
                    <>
                        {/* The thumb coming down: light gathering under it */}
                        <div aria-hidden style={{
                            position: "absolute", left: "50%", top: "50%", width: 120, height: 150, marginLeft: -60, marginTop: -75,
                            borderRadius: "50%", background: "radial-gradient(closest-side, rgba(238,238,204,0.32), rgba(238,238,204,0.08) 70%, transparent)",
                            ...anim("at-thumb"),
                        }} />
                        {/* The print, its ink spreading from where the thumb pressed */}
                        <img src={fingerprintImg} alt="Fingerprint" style={{
                            position: "absolute", left: 0, right: 0, top: 14, height: SLOT_H - 28, width: "100%", objectFit: "contain",
                            WebkitMaskImage: "radial-gradient(closest-side, #000 70%, transparent)", maskImage: "radial-gradient(closest-side, #000 70%, transparent)",
                            WebkitMaskRepeat: "no-repeat", maskRepeat: "no-repeat", WebkitMaskPosition: "center", maskPosition: "center",
                            ...anim("at-ink"),
                        }} />
                        {/* Contact flash */}
                        <div aria-hidden style={{ position: "absolute", inset: 0, background: C.cream, ...anim("at-press-flash") }} />
                    </>
                )}
            </div>
            {corner(fpCornerTl, SLOT_X + 9, SLOT_Y + 9, -90)}
            {corner(fpCornerTr, SLOT_X + SLOT_W - 24, SLOT_Y + 9, 0)}
            {corner(fpCornerBl, SLOT_X + 9, SLOT_Y + SLOT_H - 24, 180)}
            {corner(fpCornerBr, SLOT_X + SLOT_W - 24, SLOT_Y + SLOT_H - 24, 90)}

            {/* Readouts beside the slot */}
            <div style={{ ...absFixed(SLOT_X + SLOT_W + 36, SLOT_Y + 4, 260), display: "flex", flexDirection: "column", gap: 10 }}>
                <p style={text(15, C.cream60)}>BIOMETRIC SEAL</p>
                {readouts.map(([k, v, ok]) => (
                    <p key={k} style={{ display: "flex", gap: 12, ...text(18, C.cream) }}>
                        <span style={{ width: 70, color: C.cream60 }}>{k}</span>
                        <span style={{ color: ok ? C.cream : "rgba(238,238,204,0.45)" }}>{v}</span>
                    </p>
                ))}
                <p style={{ ...text(13, sealed ? C.cream80 : C.cream60), whiteSpace: "normal", lineHeight: 1.5, marginTop: 6 }}>
                    {sealed ? "THE COMPANY THANKS YOU FOR YOUR COMPLIANCE." : "AUTHORISE THE ACCESS REQUEST TO SEAL YOUR ID."}
                </p>
            </div>
        </>
    );
}
