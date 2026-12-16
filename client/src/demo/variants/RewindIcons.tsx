// =============================================================================
// RewindIcons — design variants for the video window's replay button (user
// request: icon only, designed from scratch for the Akira-style console look).
// Each fills the button's inside (135 × 81 px; the button keeps its 1 px
// outline). Compare them in the dev preview: demo.html?preview=variants-rewind
//
//   R1 RewPixel   the current glyph: ◄◄ in square red pixels with a glow
//   R2 RewReels   two tape reels turning backwards, red hubs, tape between
//   R3 RewLoop    a segmented counter-clockwise loop arrow around a red core
//   R4 RewScan    |◄◄ made of CRT raster stripes, with a red/cyan split
//                 (LIVE on the video pages, in cream: tone="cream", user's pick)
//   R5 RewScrub   a timeline ruler with a red playhead sliding back to |◄
//
// Single accent (red) on black with cream lines, as in the research document.
// Animations are CSS (theme.ts) and speed up on hover where noted.
// =============================================================================

const W = 135;
const H = 81;
const RED = "#e31616";
const CREAM = "rgba(238,238,204,0.85)";
const DIM = "rgba(238,238,204,0.35)";

const svgProps = {
    width: W, height: H, viewBox: `0 0 ${W} ${H}`, "aria-hidden": true,
    style: { position: "absolute", inset: 0, display: "block", overflow: "visible" },
} as const;

/** ◄◄ as square pixels: two left-pointing triangles, 7 rows × 8 columns. */
function pixelGlyph(): [number, number][] {
    const out: [number, number][] = [];
    for (let row = 0; row < 7; row++) {
        const d = Math.abs(row - 3);
        for (const offset of [0, 4]) for (let col = d; col < 4; col++) out.push([offset + col, row]);
    }
    return out;
}
const GLYPH = pixelGlyph();

/** R1 — the current glyph: ◄◄ in square red pixels, glowing (brighter on hover). */
export function RewPixel() {
    const px = 6;
    const gx = (W - 8 * px) / 2;
    const gy = (H - 7 * px) / 2;
    return (
        <svg {...svgProps}>
            <g className="at-rew-glyph">
                {GLYPH.map(([c, r]) => <rect key={`${c}-${r}`} x={gx + c * px} y={gy + r * px} width={px - 0.8} height={px - 0.8} fill={RED} />)}
            </g>
        </svg>
    );
}

/** One tape reel: rim, three spokes turning counter-clockwise (rewinding), red hub. */
function Reel({ cx, cy }: { cx: number; cy: number }) {
    return (
        <g transform={`translate(${cx} ${cy})`}>
            <circle r={17} fill="none" stroke={CREAM} strokeWidth={1.5} />
            <circle r={13} fill="none" stroke={DIM} strokeWidth={1} strokeDasharray="2 3" />
            {/* The invisible circle gives the group a centred bounding box to turn around */}
            <g className="at-reel" style={{ transformBox: "fill-box", transformOrigin: "center" }}>
                <circle r={12} fill="none" />
                {[0, 120, 240].map(a => (
                    <line key={a} x1={0} y1={-4} x2={0} y2={-12} stroke={CREAM} strokeWidth={2.5} transform={`rotate(${a})`} />
                ))}
            </g>
            <circle r={3.5} fill={RED} className="at-rew-glyph" />
        </g>
    );
}

/** R2 — cassette: two reels turning backwards (faster on hover), tape running between them. */
export function RewReels() {
    const y = 36;
    return (
        <svg {...svgProps}>
            <Reel cx={40} cy={y} />
            <Reel cx={95} cy={y} />
            {/* Tape: along the bottom of both reels, through a window */}
            <path d={`M 23 ${y + 3} L 30 ${y + 24} L 105 ${y + 24} L 112 ${y + 3}`} fill="none" stroke={DIM} strokeWidth={1.2} />
            <rect x={56} y={y + 19} width={23} height={10} fill="none" stroke={CREAM} strokeWidth={1} />
            {/* Tiny red direction chevrons between the reels */}
            <path d={`M 71 ${y - 4} L 64 ${y} L 71 ${y + 4} M 77 ${y - 4} L 70 ${y} L 77 ${y + 4}`} fill="none" stroke={RED} strokeWidth={1.6} className="at-rew-glyph" />
        </svg>
    );
}

/** R3 — loop: a segmented arc turning counter-clockwise with an arrowhead, around a red core. */
export function RewLoop() {
    const cx = W / 2;
    const cy = H / 2;
    const r = 25;
    // Arc from 40° to 320° (counter-clockwise gap at the top right), arrowhead at its end.
    const a0 = (-50 * Math.PI) / 180;
    const a1 = (230 * Math.PI) / 180;
    const p = (a: number, rr = r) => [cx + Math.cos(a) * rr, cy + Math.sin(a) * rr] as const;
    const [sx, sy] = p(a0);
    const [ex, ey] = p(a1);
    // Arrowhead at the arc's start, pointing counter-clockwise.
    const tip = p(a0 - 0.32);
    const base1 = p(a0 + 0.05, r - 7);
    const base2 = p(a0 + 0.05, r + 7);
    return (
        <svg {...svgProps}>
            <g className="at-loop" style={{ transformOrigin: `${cx}px ${cy}px` }}>
                <path d={`M ${sx} ${sy} A ${r} ${r} 0 1 1 ${ex} ${ey}`} fill="none" stroke={CREAM} strokeWidth={3} strokeDasharray="7 4" />
                <path d={`M ${tip[0]} ${tip[1]} L ${base1[0]} ${base1[1]} L ${base2[0]} ${base2[1]} Z`} fill={CREAM} />
            </g>
            <circle cx={cx} cy={cy} r={r + 8} fill="none" stroke={DIM} strokeWidth={1} />
            {/* Reticle ticks */}
            {[0, 90, 180, 270].map(a => {
                const [x1, y1] = p((a * Math.PI) / 180, r + 8);
                const [x2, y2] = p((a * Math.PI) / 180, r + 13);
                return <line key={a} x1={x1} y1={y1} x2={x2} y2={y2} stroke={DIM} strokeWidth={1.2} />;
            })}
            <rect x={cx - 5} y={cy - 5} width={10} height={10} fill={RED} className="at-rew-glyph" transform={`rotate(45 ${cx} ${cy})`} />
        </svg>
    );
}

/**
 * R4 — |◄◄ built from horizontal raster stripes, with a faint red/cyan split
 * (CRT scanlines). `tone` "cream" (the live button, user's pick) draws the main
 * stripes in the app's cream #EEEECC with a cream glow; "red" in red.
 */
export function RewScan({ tone = "red" }: { tone?: "red" | "cream" }) {
    const main = tone === "cream" ? "#eeeecc" : "#ff3a2a";
    const cy = H / 2;
    const shape = (dx: number) => {
        // Start bar + two triangles, 40 px tall.
        const h = 20;
        const x0 = 37 + dx;
        return `M ${x0} ${cy - h} h 6 v ${2 * h} h -6 Z
                M ${x0 + 31} ${cy - h} L ${x0 + 9} ${cy} L ${x0 + 31} ${cy + h} Z
                M ${x0 + 59} ${cy - h} L ${x0 + 37} ${cy} L ${x0 + 59} ${cy + h} Z`;
    };
    return (
        <svg {...svgProps}>
            {/* One stripe pattern per colour: a pattern takes its colours from where it is defined */}
            <defs>
                {([["cyan", "rgba(60,200,255,0.45)"], ["red", "rgba(255,40,40,0.5)"], ["main", main]] as const).map(([id, fill]) => (
                    <pattern key={id} id={`at-raster-${id}-${tone}`} width={4} height={4} patternUnits="userSpaceOnUse">
                        <rect width={4} height={3} fill={fill} />
                    </pattern>
                ))}
            </defs>
            <path d={shape(-2)} fill={`url(#at-raster-cyan-${tone})`} />
            <path d={shape(2)} fill={`url(#at-raster-red-${tone})`} />
            <path d={shape(0)} fill={`url(#at-raster-main-${tone})`} className={tone === "cream" ? "at-rew-glyph-cream" : "at-rew-glyph"} />
        </svg>
    );
}

/** R5 — timeline: a tick ruler with a red playhead that keeps sliding back to the |◄ start mark. */
export function RewScrub() {
    const y = 50;
    const x0 = 26;
    const x1 = 118;
    const ticks = [];
    for (let x = x0; x <= x1; x += 6) {
        const long = (x - x0) % 30 === 0;
        ticks.push(<line key={x} x1={x} y1={y} x2={x} y2={y - (long ? 9 : 4)} stroke={long ? CREAM : DIM} strokeWidth={1} />);
    }
    return (
        <svg {...svgProps}>
            <line x1={x0} y1={y} x2={x1} y2={y} stroke={CREAM} strokeWidth={1.5} />
            {ticks}
            {/* |◄ start mark */}
            <path d={`M 15 ${y - 20} v 22 M 25 ${y - 20} L 17 ${y - 9} L 25 ${y + 2} Z`} stroke={CREAM} strokeWidth={2} fill={CREAM} />
            {/* Playhead sliding back to the start */}
            <g className="at-scrub">
                <line x1={0} y1={y - 26} x2={0} y2={y + 8} stroke={RED} strokeWidth={2} className="at-rew-glyph" />
                <path d={`M -6 ${y - 32} h 12 l -6 7 Z`} fill={RED} className="at-rew-glyph" />
            </g>
        </svg>
    );
}
