// =============================================================================
// HudGraphics — the two animated HUD pictures of the video pages 2–4 (approved).
// They replace the static hud-sphere.png / hud-terrain.png (files kept), drawn
// in the same colours and style so they can move:
//
//   HudSphere   the low-poly wireframe sphere rotates around its (tilted)
//               vertical axis. Now and then a short line of unreadable
//               blood-orange glyphs appears on the left or right with a leader
//               line pointing at a point on the sphere, then glitches away.
//   HudTerrain  the dotted wireframe terrain ("perspective field") keeps
//               changing shape: hills rise, merge, split and sink, so it goes
//               from one hill to two or three and back (user request). Its outline
//               and size in the panel stay the same; the box ("P-04") and the
//               ring ("P-01") ride on the surface, and the small readouts keep
//               changing (approved "live telemetry").
//
// Pixelated + distorted (user request): the wireframes are drawn on a low-
// resolution layer (one "pixel" = PIXEL page pixels) and scaled up with hard
// edges. The picture is then copied in thin horizontal bands, so a small wave
// can run down through it and short horizontal tears can shift a few bands,
// like a weak VHS signal; a faint red/cyan colour fringe sits on top (CSS).
// The small labels and readouts are drawn on a sharp layer so they stay
// readable, and they distort together with the picture. ~30 fps.
//
// Details page (user request), same style:
//   HudConsole  random log lines (time · status · glyph message) typed fast at
//               the bottom, the older lines scrolling up.
//   HudSignal   the two-line signal monitor: random heart-rate-like beats (top)
//               and a drifting wave (bottom), scrolling right → left at a
//               constant speed.
// =============================================================================

import { useEffect, useRef } from "react";
import type { RefObject } from "react";

/** Draws one frame: `ctx` = pixelated graphics layer, `txt` = sharp text layer (both in page px). */
type Draw = (ctx: CanvasRenderingContext2D, txt: CanvasRenderingContext2D, w: number, h: number, t: number) => void;

/** Size of one graphics "pixel", in page pixels (chunkier pixels, user requests: 2, then 3). */
const PIXEL = 3;
/** The picture is copied in horizontal bands this many graphics pixels tall (for the distortion). */
const BAND = 2;

const FONT = "'Share Tech Mono', 'MS Gothic', monospace";
// Colours (user requests): the dark red-orange of the pixel faces (sampled from
// the face GIFs, ≈ rgb(188, 84, 52)) mixed with blood-orange, then all nudged a
// little towards red (green lowered by ~14), since pure orange looked too bright.
const FACE_RED = "186,70,50";     // dark red-orange of the face frames, a bit redder
const FACE_RED_LIGHT = "198,86,56";
const BLOOD = "222,56,24";        // blood-orange (glyph callouts)
const ORANGE = "228,72,34";       // brighter blood-orange: terrain peaks, box, ring, labels
const CREAM = "238,238,204";

/**
 * VHS-style distortion (made stronger, user request, so the pictures are less
 * prominent): a wave runs down every 1.6 s, one to three horizontal tears every
 * 0.6–1.8 s, and some bands jitter by one pixel every frame. Offsets in
 * graphics pixels.
 */
/** Distortion of the video pages' sphere and terrain (user request: halved from 1, less prominent). */
const HUD_DISTORTION = 0.5;

function makeDistortion(strength: number) {
    let nextTear = 0.8;
    let tearEnd = 0;
    let tears: { y0: number; y1: number; dx: number }[] = [];
    let wave = -100;
    let jitter = new Map<number, number>();
    return {
        frame(t: number, rows: number) {
            if (t >= nextTear) {
                tears = Array.from({ length: 1 + Math.floor(Math.random() * 3) }, () => {
                    const y0 = Math.random() * rows;
                    return { y0, y1: y0 + 2 + Math.random() * 8, dx: (Math.random() < 0.5 ? -1 : 1) * Math.max(1, Math.round((2 + Math.floor(Math.random() * 4)) * strength)) };
                });
                tearEnd = t + 0.1 + Math.random() * 0.15;
                nextTear = t + (0.6 + Math.random() * 1.2) / strength;
            }
            if (t > tearEnd) tears = [];
            wave = ((t / 1.6) % 1) * (rows + 30) - 15;
            jitter = new Map();
            for (let y = 0; y < rows; y += BAND) if (Math.random() < 0.08 * strength) jitter.set(y, Math.random() < 0.5 ? -1 : 1);
        },
        offset(y: number): number {
            for (const tr of tears) if (y >= tr.y0 && y < tr.y1) return tr.dx;
            const d = y - wave;
            if (Math.abs(d) < 10) return Math.round(3 * strength * Math.sin(d * 0.6));
            return jitter.get(y) ?? 0;
        },
    };
}

/** Runs `makeDraw()`'s drawing function every frame, sized to the element, pixelated and distorted. */
/**
 * `distortion` scales the VHS distortion: 1 = the video pages' HUD; the Details
 * page panels use less so what happens in them is easier to make out (user request).
 */
function useHudCanvas(ref: RefObject<HTMLCanvasElement | null>, makeDraw: () => Draw, distortionStrength = HUD_DISTORTION, fps = 30): void {
    useEffect(() => {
        const canvas = ref.current;
        const ctx = canvas?.getContext("2d");
        const low = document.createElement("canvas");
        const g = low.getContext("2d");
        const sharp = document.createElement("canvas");
        const txt = sharp.getContext("2d");
        if (!canvas || !ctx || !g || !txt) return;
        const draw = makeDraw();
        const distortion = makeDistortion(distortionStrength);
        let w = 0;
        let h = 0;
        let ratio = 1;
        const resize = () => {
            w = canvas.clientWidth;
            h = canvas.clientHeight;
            // Page scale (the stage is scaled to the window) × device pixels: crisp lines.
            ratio = ((canvas.getBoundingClientRect().width / (w || 1)) || 1) * (window.devicePixelRatio || 1);
            canvas.width = Math.max(1, Math.round(w * ratio));
            canvas.height = Math.max(1, Math.round(h * ratio));
            sharp.width = canvas.width;
            sharp.height = canvas.height;
            low.width = Math.max(1, Math.ceil(w / PIXEL));
            low.height = Math.max(1, Math.ceil(h / PIXEL));
        };
        resize();
        const ro = new ResizeObserver(resize);
        ro.observe(canvas);
        window.addEventListener("resize", resize);
        const t0 = performance.now();
        let last = 0;
        let raf = 0;
        const loop = (now: number) => {
            raf = requestAnimationFrame(loop);
            if (now - last < 1000 / fps) return;
            last = now;
            const t = (now - t0) / 1000;
            g.setTransform(1 / PIXEL, 0, 0, 1 / PIXEL, 0, 0);
            g.clearRect(0, 0, w, h);
            txt.setTransform(ratio, 0, 0, ratio, 0, 0);
            txt.clearRect(0, 0, w, h);
            draw(g, txt, w, h, t);

            // Scale the graphics up with hard pixel edges, band by band, each band
            // shifted by the distortion; the sharp text layer moves with it.
            ctx.setTransform(1, 0, 0, 1, 0, 0);
            ctx.clearRect(0, 0, canvas.width, canvas.height);
            ctx.imageSmoothingEnabled = false;
            const sx = canvas.width / low.width;
            const sy = canvas.height / low.height;
            distortion.frame(t, low.height);
            for (let y = 0; y < low.height; y += BAND) {
                const bh = Math.min(BAND, low.height - y);
                const top = Math.round(y * sy);
                const height = Math.round((y + bh) * sy) - top;
                const dx = Math.round(distortion.offset(y) * sx);
                // Every third band dimmer: coarse scanlines through the picture.
                ctx.globalAlpha = (y / BAND) % 3 === 2 ? 0.55 : 1;
                ctx.drawImage(low, 0, y, low.width, bh, dx, top, Math.round(low.width * sx), height);
                ctx.drawImage(sharp, 0, top, sharp.width, height, dx, top, sharp.width, height);
                ctx.globalAlpha = 1;
            }
        };
        raf = requestAnimationFrame(loop);
        return () => { cancelAnimationFrame(raf); ro.disconnect(); window.removeEventListener("resize", resize); };
    }, [ref, makeDraw, distortionStrength, fps]);
}

const canvasStyle = {
    position: "absolute", inset: 0, width: "100%", height: "100%", display: "block",
    // Red / cyan colour fringe, like a worn analog picture; slightly faded so the
    // HUD pictures draw less attention (user request).
    filter: "drop-shadow(2px 0 0 rgba(255,40,40,0.4)) drop-shadow(-2px 0 0 rgba(60,200,255,0.25))",
    opacity: 0.82,
} as const;

export function HudSphere() {
    const ref = useRef<HTMLCanvasElement | null>(null);
    useHudCanvas(ref, makeSphereDraw);
    return <canvas ref={ref} aria-hidden style={canvasStyle} />;
}

export function HudTerrain() {
    const ref = useRef<HTMLCanvasElement | null>(null);
    useHudCanvas(ref, makeTerrainDraw);
    return <canvas ref={ref} aria-hidden style={canvasStyle} />;
}

// ─── Shared helpers ───────────────────────────────────────────────────────────

/** Small seeded random generator, so the sphere's mesh is the same every time. */
function seeded(seed: number): () => number {
    let a = seed;
    return () => {
        a = (a + 0x6d2b79f5) | 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

const KATAKANA = "ｱｲｳｴｵｶｷｸｹｺｻｼｽｾｿﾀﾁﾂﾃﾄﾅﾆﾇﾈﾉﾊﾋﾌﾍﾎﾏﾐﾑﾒﾓﾔﾕﾖﾗﾘﾙﾚﾛﾜ";
const SYMBOLS = "ΞΨΔΦЖЏ§¤◊⌁⌂⍉⍜⌬⎔";
const HEX = "0123456789ABCDEF";
const pick = (set: string) => set[Math.floor(Math.random() * set.length)];
const randomGlyph = () => pick(Math.random() < 0.5 ? KATAKANA : Math.random() < 0.6 ? SYMBOLS : HEX);

/** Unreadable dystopian label, e.g. "ﾘﾂΞ-4F" / "⌁ 0.44 ﾈ". */
function glyphLabel(): [string, string] {
    const a = `${pick(KATAKANA)}${pick(KATAKANA)}${pick(SYMBOLS)}-${pick(HEX)}${pick(HEX)}`;
    const b = `${pick(SYMBOLS)} ${(Math.random()).toFixed(2)} ${pick(KATAKANA)}${pick(HEX)}`;
    return [a, b];
}

// ─── Sphere ───────────────────────────────────────────────────────────────────

/** One revolution every SPIN_S seconds (32 s: 1.5× faster than before, user request); the axis leans towards the viewer by TILT radians. */
const SPIN_S = 32;
const TILT = 0.32;
/** Glyph callouts: a new one every 2.2–4.5 s, at most 2 at a time, each lives CALLOUT_MS. */
const CALLOUT_MS = 2600;

interface Mesh { verts: [number, number, number][]; edges: { a: number; b: number; color: string }[] }

/** Irregular low-poly sphere: a twice-subdivided icosahedron with jittered points. */
function buildMesh(): Mesh {
    const rand = seeded(7);
    const g = (1 + Math.sqrt(5)) / 2;
    let verts: [number, number, number][] = [
        [-1, g, 0], [1, g, 0], [-1, -g, 0], [1, -g, 0], [0, -1, g], [0, 1, g],
        [0, -1, -g], [0, 1, -g], [g, 0, -1], [g, 0, 1], [-g, 0, -1], [-g, 0, 1],
    ];
    let faces = [
        [0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11], [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8],
        [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9], [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1],
    ];
    const norm = (v: [number, number, number]): [number, number, number] => {
        const l = Math.hypot(v[0], v[1], v[2]);
        return [v[0] / l, v[1] / l, v[2] / l];
    };
    verts = verts.map(norm);
    for (let level = 0; level < 2; level++) {
        const cache = new Map<string, number>();
        const mid = (i: number, j: number) => {
            const k = i < j ? `${i}-${j}` : `${j}-${i}`;
            const hit = cache.get(k);
            if (hit !== undefined) return hit;
            const a = verts[i];
            const b = verts[j];
            verts.push(norm([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2]));
            cache.set(k, verts.length - 1);
            return verts.length - 1;
        };
        faces = faces.flatMap(([a, b, c]) => {
            const ab = mid(a, b);
            const bc = mid(b, c);
            const ca = mid(c, a);
            return [[a, ab, ca], [b, bc, ab], [c, ca, bc], [ab, bc, ca]];
        });
    }
    // Jitter every point a little along the surface: uneven triangles like the Figma picture.
    verts = verts.map(v => norm([v[0] + (rand() - 0.5) * 0.14, v[1] + (rand() - 0.5) * 0.14, v[2] + (rand() - 0.5) * 0.14]));
    // Face red-orange and blood-orange mixed (user request); about 1 line in 12 is cream.
    const palette = [ORANGE, FACE_RED, BLOOD, FACE_RED_LIGHT, ORANGE, FACE_RED,
        BLOOD, FACE_RED_LIGHT, ORANGE, FACE_RED, BLOOD, CREAM];
    const seen = new Set<string>();
    const edges: Mesh["edges"] = [];
    for (const [a, b, c] of faces) {
        for (const [i, j] of [[a, b], [b, c], [c, a]]) {
            const k = i < j ? `${i}-${j}` : `${j}-${i}`;
            if (seen.has(k)) continue;
            seen.add(k);
            edges.push({ a: i, b: j, color: palette[Math.floor(rand() * palette.length)] });
        }
    }
    return { verts, edges };
}

interface Callout { vertex: number; side: -1 | 1; born: number; lines: [string, string]; labelY: number }

function makeSphereDraw(): Draw {
    const mesh = buildMesh();
    const callouts: Callout[] = [];
    let nextCallout = 1.2;

    return (ctx, txt, w, h, t) => {
        const R = (Math.min(w, h) / 2) * 0.94;
        const cx = w / 2;
        const cy = h / 2;
        const angle = (t / SPIN_S) * Math.PI * 2;
        const ca = Math.cos(angle);
        const sa = Math.sin(angle);
        const ct = Math.cos(TILT);
        const st = Math.sin(TILT);

        // Rotate (vertical axis) + tilt, then project: x/y on screen, z = towards the viewer.
        const pts = mesh.verts.map(([x, y, z]) => {
            const x1 = x * ca + z * sa;
            const z1 = -x * sa + z * ca;
            const y2 = y * ct - z1 * st;
            const z2 = y * st + z1 * ct;
            return { x: cx + x1 * R, y: cy - y2 * R, z: z2, nx: x1 };
        });

        // Back edges dim and thin, front edges bright.
        ctx.lineCap = "round";
        for (const pass of [0, 1]) {
            for (const e of mesh.edges) {
                const p = pts[e.a];
                const q = pts[e.b];
                const depth = (p.z + q.z) / 2;
                if ((pass === 0) !== (depth < 0)) continue;
                const alpha = depth < 0 ? 0.13 + 0.1 * (1 + depth) : 0.5 + 0.45 * depth;
                ctx.strokeStyle = `rgba(${e.color},${alpha.toFixed(3)})`;
                ctx.lineWidth = depth < 0 ? PIXEL * 0.55 : PIXEL;
                ctx.beginPath();
                ctx.moveTo(p.x, p.y);
                ctx.lineTo(q.x, q.y);
                ctx.stroke();
            }
        }

        // Cream rim, doubled, with a soft glow.
        ctx.shadowColor = `rgba(${CREAM},0.7)`;
        ctx.shadowBlur = 6;
        ctx.strokeStyle = `rgba(${CREAM},0.9)`;
        ctx.lineWidth = PIXEL * 1.2;
        ctx.beginPath();
        ctx.arc(cx, cy, R, 0, Math.PI * 2);
        ctx.stroke();
        ctx.shadowBlur = 0;
        ctx.strokeStyle = `rgba(${CREAM},0.45)`;
        ctx.lineWidth = PIXEL * 0.7;
        ctx.beginPath();
        ctx.arc(cx, cy, R * 0.985, 0, Math.PI * 2);
        ctx.stroke();

        // ── Glyph callouts ──
        if (t >= nextCallout) {
            nextCallout = t + 2.2 + Math.random() * 2.3;
            const busy = new Set(callouts.map(c => c.side));
            const candidates = pts
                .map((p, i) => ({ p, i }))
                .filter(({ p }) => p.z > 0.35 && Math.abs(p.nx) > 0.3 && !busy.has(p.nx < 0 ? -1 : 1));
            if (callouts.length < 2 && candidates.length > 0) {
                const { p, i } = candidates[Math.floor(Math.random() * candidates.length)];
                const side: -1 | 1 = p.nx < 0 ? -1 : 1;
                const labelY = Math.max(14, Math.min(h - 22, p.y + (p.y < cy ? -30 : 30)));
                callouts.push({ vertex: i, side, born: t, lines: glyphLabel(), labelY });
            }
        }
        txt.font = `10px ${FONT}`;
        txt.textBaseline = "alphabetic";
        for (let k = callouts.length - 1; k >= 0; k--) {
            const c = callouts[k];
            const age = (t - c.born) * 1000;
            const p = pts[c.vertex];
            if (age > CALLOUT_MS) { callouts.splice(k, 1); continue; }
            // Fade in/out; also fade when its point turns away to the back.
            const lifeAlpha = Math.min(1, age / 200, (CALLOUT_MS - age) / 450);
            const alpha = Math.max(0, lifeAlpha * Math.min(1, (p.z - 0.02) / 0.2));
            if (alpha <= 0) continue;
            // Typed in, then scrambled while it fades.
            const reveal = Math.min(1, Math.max(0, (age - 150) / 450));
            const scramble = age > CALLOUT_MS - 500;
            const lines = c.lines.map(line => {
                const shown = line.slice(0, Math.ceil(line.length * reveal));
                return scramble ? [...shown].map(ch => (ch !== " " && Math.random() < 0.4 ? randomGlyph() : ch)).join("") : shown;
            });
            const textW = Math.max(txt.measureText(c.lines[0]).width, txt.measureText(c.lines[1]).width);
            const edgeX = c.side < 0 ? 4 : w - 4;
            const elbowX = c.side < 0 ? edgeX + textW + 8 : edgeX - textW - 8;
            ctx.strokeStyle = `rgba(${BLOOD},${(0.9 * alpha).toFixed(3)})`;
            txt.fillStyle = `rgba(${BLOOD},${alpha.toFixed(3)})`;
            ctx.lineWidth = PIXEL;
            // Leader: point → elbow → under the label; it "grows" in the first 200 ms.
            const grow = Math.min(1, age / 220);
            ctx.beginPath();
            ctx.moveTo(p.x, p.y);
            ctx.lineTo(p.x + (elbowX - p.x) * grow, p.y + (c.labelY - p.y) * grow);
            if (grow >= 1) ctx.lineTo(edgeX, c.labelY);
            ctx.stroke();
            ctx.strokeRect(p.x - 2.5, p.y - 2.5, 5, 5);
            txt.shadowColor = `rgba(255,71,0,${(0.8 * alpha).toFixed(3)})`;
            txt.shadowBlur = 5;
            txt.textAlign = c.side < 0 ? "left" : "right";
            txt.fillText(lines[0], edgeX, c.labelY - 4);
            txt.fillText(lines[1], edgeX, c.labelY + 11);
            txt.shadowBlur = 0;
        }

        // Live readout: rotation angle (telemetry).
        txt.textAlign = "left";
        txt.font = `9px ${FONT}`;
        txt.fillStyle = `rgba(${CREAM},0.45)`;
        const deg = ((angle * 180) / Math.PI) % 360;
        txt.fillText(`ROT ${deg.toFixed(1).padStart(5, "0")}°  AX 18.3°`, 2, h - 3);
    };
}

// ─── Terrain ──────────────────────────────────────────────────────────────────

/** The floating box ("P-04") turns once every BOX_SPIN_S seconds (the sphere takes 32 s). */
const BOX_SPIN_S = 8;
/** Grid points across (x) and in depth (z). */
const GX = 28;
const GZ = 16;
/** The old picture's shape (600 × 332): the drawing keeps the same size in the panel. */
const TERRAIN_ASPECT = 332 / 600;

/**
 * The landscape's hills (user request: it should go from one hill to two and so
 * on, and everything in between). Each hill rises and sinks on its own slow
 * cycle (`period` seconds) and drifts a little, so the terrain keeps passing
 * through one, two, three or more hills, merging and splitting on the way.
 * The first hill never sinks completely, so the land is never flat.
 */
const HILLS = [
    { x: -0.05, z: -0.15, r: 0.42, height: 1.0, period: 23, phase: 0.0, dx: 0.22, dz: 0.12, floor: 0.35 },
    { x: -0.52, z: 0.05,  r: 0.30, height: 0.85, period: 17, phase: 2.1, dx: 0.14, dz: 0.18, floor: 0 },
    { x: 0.48,  z: -0.3,  r: 0.32, height: 0.9, period: 29, phase: 4.0, dx: 0.18, dz: 0.14, floor: 0 },
    { x: 0.18,  z: 0.42,  r: 0.26, height: 0.75, period: 19, phase: 5.3, dx: 0.2, dz: 0.1, floor: 0 },
];

/** 0…1, easing in and out, so a hill lingers when fully up or fully down. */
function hillAmount(t: number, period: number, phase: number): number {
    const s = 0.5 + 0.5 * Math.sin((2 * Math.PI * t) / period + phase);
    return s * s * (3 - 2 * s);
}

/**
 * Height of the landscape at (x, z) ∈ [-1, 1]² at time t (seconds), about 0…1.1.
 * Sum of the hills plus small moving waves, softly capped so the drawing never
 * grows taller. The edges are pinned flat, so the outline never changes.
 */
function terrainHeight(x: number, z: number, t: number): number {
    let sum = 0;
    for (const hl of HILLS) {
        const amount = hl.floor + (1 - hl.floor) * hillAmount(t, hl.period, hl.phase);
        const hx = hl.x + hl.dx * Math.sin(t * 0.11 + hl.phase);
        const hz = hl.z + hl.dz * Math.sin(t * 0.08 + hl.phase * 1.7);
        sum += amount * hl.height * Math.exp(-(((x - hx) ** 2) + 0.7 * ((z - hz) ** 2)) / (hl.r * hl.r));
    }
    const capped = 1.1 * Math.tanh(sum / 1.1);
    const waves = 0.05 * Math.sin(3.1 * x + t * 0.21) * Math.cos(2.3 * z - t * 0.17) + 0.035 * Math.sin(5 * z + 2 * x + t * 0.13);
    const pin = (1 - x * x) * (1 - 0.3 * z * z);
    return Math.max(0, (capped + waves + 0.04) * pin);
}

function makeTerrainDraw(): Draw {
    let samples = 1438;
    let lastT = 0;

    return (ctx, txt, w, h, t) => {
        // Same footprint as the old picture: a 600 × 332 box fitted ("contain") in the panel.
        const rw = Math.min(w, h / TERRAIN_ASPECT);
        const rh = rw * TERRAIN_ASPECT;
        const rx = (w - rw) / 2;
        const ry = (h - rh) / 2;
        const k = rw / 600;

        const project = (x: number, z: number, hgt: number) => {
            const depth = (z + 1) / 2;              // 0 far … 1 near
            const p = 0.62 + 0.38 * depth;          // perspective: far rows are narrower
            const baseY = rh * 0.8 - (1 - depth) * rh * 0.32;
            return { x: rx + rw / 2 + x * rw * 0.47 * p, y: ry + baseY - hgt * rh * 0.46 * p };
        };

        // Sample the surface.
        const grid: { x: number; y: number; hgt: number }[][] = [];
        let maxH = 0;
        for (let j = 0; j < GZ; j++) {
            const z = -1 + (2 * j) / (GZ - 1);
            const row = [];
            for (let i = 0; i < GX; i++) {
                const x = -1 + (2 * i) / (GX - 1);
                const hgt = terrainHeight(x, z, t);
                maxH = Math.max(maxH, hgt);
                row.push({ ...project(x, z, hgt), hgt });
            }
            grid.push(row);
        }

        // Thin pale grid lines in both directions…
        ctx.strokeStyle = `rgba(${CREAM},0.2)`;
        ctx.lineWidth = PIXEL * 0.55;
        ctx.beginPath();
        for (const row of grid) row.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
        for (let i = 0; i < GX; i++) grid.forEach((row, j) => (j ? ctx.lineTo(row[i].x, row[i].y) : ctx.moveTo(row[i].x, row[i].y)));
        ctx.stroke();

        // …and orange dots along them, denser and stronger where the land is high.
        const dots = (a: { x: number; y: number; hgt: number }, b: { x: number; y: number; hgt: number }) => {
            const len = Math.hypot(b.x - a.x, b.y - a.y);
            const n = Math.max(1, Math.floor(len / (2 * PIXEL)));
            const hgt = (a.hgt + b.hgt) / 2;
            // Low ground in the faces' dark red-orange, peaks in blood-orange.
            const lift = Math.min(1, hgt * 1.15);
            ctx.fillStyle = `rgba(${lift > 0.45 ? ORANGE : FACE_RED},${(0.3 + 0.67 * lift).toFixed(3)})`;
            for (let s = 0; s < n; s++) {
                const f = s / n;
                ctx.fillRect(a.x + (b.x - a.x) * f - PIXEL / 2, a.y + (b.y - a.y) * f - PIXEL / 2, PIXEL, PIXEL);
            }
        };
        for (const row of grid) for (let i = 1; i < GX; i++) dots(row[i - 1], row[i]);
        for (let i = 0; i < GX; i += 2) for (let j = 1; j < GZ; j++) dots(grid[j - 1][i], grid[j][i]);

        ctx.strokeStyle = `rgba(${ORANGE},0.95)`;
        ctx.fillStyle = `rgba(${ORANGE},0.95)`;
        ctx.lineWidth = PIXEL;

        // Box ("P-04", user request): floats on its own in the upper left instead of
        // standing on the land, bigger, spinning around its vertical axis (one turn
        // every BOX_SPIN_S, faster than the sphere) and hovering gently.
        const hover = Math.sin(t * 0.9);
        const alt = 2.4 + 0.3 * hover;
        // Above and left of the land's far-left corner, so it never touches the grid.
        const boxCx = rx + rw * 0.11;
        const boxCy = ry + rh * 0.32 + 3 * hover;
        const hw = rw * 0.04;           // half width
        const hd = hw * 0.7;            // half depth
        const tall = hw * 3.2;          // height
        const spin = (t / BOX_SPIN_S) * Math.PI * 2;
        const cs = Math.cos(spin);
        const sn = Math.sin(spin);
        const corners = [-1, 1].flatMap(sx2 => [-1, 1].flatMap(sz2 => [0, 1].map(top => {
            const x1 = sx2 * hw * cs + sz2 * hd * sn;
            const z1 = -sx2 * hw * sn + sz2 * hd * cs;
            // Seen slightly from above: depth (z1) shifts points up/down a little.
            return { x: boxCx + x1, y: boxCy + tall / 2 - top * tall + z1 * 0.35 };
        })));
        // corners: index = (sx2? 4:0) + (sz2? 2:0) + (top? 1:0)
        const edge = (a: number, b: number) => { ctx.moveTo(corners[a].x, corners[a].y); ctx.lineTo(corners[b].x, corners[b].y); };
        ctx.beginPath();
        for (const [a, b] of [[0, 1], [2, 3], [4, 5], [6, 7], [0, 2], [2, 6], [6, 4], [4, 0], [1, 3], [3, 7], [7, 5], [5, 1]]) edge(a, b);
        ctx.stroke();
        const xs = corners.map(c => c.x);
        const ys = corners.map(c => c.y);
        const bl = Math.min(...xs) - 5;
        const br = Math.max(...xs) + 5;
        const bt = Math.min(...ys) - 5;
        const bb = Math.max(...ys) + 5;
        ctx.setLineDash([1.5, 2]);
        ctx.beginPath();
        for (const [cx2, cy2, dx, dy] of [[bl, bt, 1, 1], [br, bt, -1, 1], [bl, bb, 1, -1], [br, bb, -1, -1]]) {
            ctx.moveTo(cx2 + dx * 7, cy2);
            ctx.lineTo(cx2, cy2);
            ctx.lineTo(cx2, cy2 + dy * 7);
        }
        ctx.stroke();
        // Leader to its label at the top right.
        const lx = rx + rw * 0.66;
        const ly = ry + rh * 0.17;
        ctx.beginPath();
        ctx.moveTo(br, bt + 6);
        ctx.lineTo(rx + rw * 0.53, ly);
        ctx.lineTo(lx + 70 * Math.max(k, 0.6), ly);
        ctx.stroke();
        ctx.setLineDash([]);

        // Ring ("P-01") lying on the surface.
        const rp = project(0.43, 0.05, terrainHeight(0.43, 0.05, t));
        ctx.beginPath();
        ctx.ellipse(rp.x, rp.y, rw * 0.04, rh * 0.035, 0, 0, Math.PI * 2);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(rp.x - rw * 0.04, rp.y);
        ctx.lineTo(rp.x - rw * 0.04, rp.y - 6);
        ctx.moveTo(rp.x + rw * 0.04, rp.y);
        ctx.lineTo(rp.x + rw * 0.04, rp.y - 6);
        ctx.stroke();
        ctx.beginPath();
        ctx.ellipse(rp.x, rp.y - 6, rw * 0.04, rh * 0.035, 0, Math.PI, Math.PI * 2);
        ctx.stroke();

        // ── Labels and live readouts ──
        if (t - lastT > 0.08) { samples += Math.floor(Math.random() * 7); lastT = t; }
        txt.font = `9px ${FONT}`;
        txt.textBaseline = "alphabetic";
        txt.fillStyle = `rgba(${ORANGE},0.95)`;
        const label = (s: string, x: number, y: number, align: CanvasTextAlign = "left") => { txt.textAlign = align; txt.fillText(s, x, y); };
        const az = 41 + 6 * Math.sin(t * 0.1);
        const el = 12 + 2 * Math.sin(t * 0.13 + 1);
        label("PERSPECTIVE FIELD / LOCAL AREA", rx + 2, ry + 10);
        label(`AZ ${az.toFixed(1)}°  EL ${el.toFixed(1)}°`, rx + rw - 2, ry + 10, "right");
        label(`P-04 / ALT ${alt.toFixed(2)}`, lx + 2, ly - 3);
        label(`Δ ${(Math.sin(t * 0.3) * 0.5 + 0.5).toFixed(3)} / T+${Math.floor(t).toString().padStart(4, "0")}`, lx + 2, ly + 10);
        label("P-01", rp.x + rw * 0.05, rp.y + 3);
        label("RES 0.25 M", rx + 2, ry + rh - 4);
        label(`MAX ALT ${(maxH * 3.4).toFixed(2)} KM`, rx + rw / 2, ry + rh - 4, "center");
        label(`SAMPLES ${samples.toLocaleString("en-US")}`, rx + rw - 2, ry + rh - 4, "right");
        // Axis ends.
        const left = grid[GZ - 1][0];
        const right = grid[GZ - 1][GX - 1];
        label("+", left.x - 7, left.y + 3);
        label("-|", right.x + 3, right.y + 3);
    };
}

// ─── Details page: console log and signal monitor (user request) ──────────────

/** Console log of the Details page: random log lines typed fast at the bottom, scrolling up. */
export function HudConsole() {
    const ref = useRef<HTMLCanvasElement | null>(null);
    useHudCanvas(ref, makeConsoleDraw, DETAILS_DISTORTION);
    return <canvas ref={ref} aria-hidden style={canvasStyle} />;
}

/** Two-line signal monitor of the Details page, scrolling right → left at a constant speed. */
export function HudSignal() {
    const ref = useRef<HTMLCanvasElement | null>(null);
    useHudCanvas(ref, makeSignalDraw, DETAILS_DISTORTION);
    return <canvas ref={ref} aria-hidden style={canvasStyle} />;
}

/** Distortion of the Details page panels: less than the video pages' HUD (user requests: 0.55, then 0.3). */
const DETAILS_DISTORTION = 0.3;

/** Console typing speed (characters per second) and line height (page px). */
const CONSOLE_CPS = 110;
const CONSOLE_LINE = 18;
const STATUSES = ["BOOT", "PASS", "PASS", "PASS", "SYNC", "WARN", "HOLD", "READY", "TRACE", "PASS"];

/** A message of unreadable glyph clusters, hex words and numbers, e.g. "ﾘﾂΞ 0x3A9 ⌁ 0.442 //ｼｽ". */
function glyphMessage(): string {
    const parts: string[] = [];
    const n = 3 + Math.floor(Math.random() * 4);
    for (let i = 0; i < n; i++) {
        const r = Math.random();
        if (r < 0.3) parts.push(Array.from({ length: 2 + Math.floor(Math.random() * 3) }, () => pick(KATAKANA)).join(""));
        else if (r < 0.55) parts.push(`0x${Array.from({ length: 3 + Math.floor(Math.random() * 2) }, () => pick(HEX)).join("")}`);
        else if (r < 0.75) parts.push(pick(SYMBOLS) + pick(SYMBOLS));
        else if (r < 0.9) parts.push(Math.random().toFixed(3));
        else parts.push(`//${pick(KATAKANA)}${pick(SYMBOLS)}`);
    }
    return parts.join(" ");
}

interface LogLine { ts: string; status: string; msg: string }

function makeConsoleDraw(): Draw {
    let clock = Math.random() * 0.05;
    const newLine = (): LogLine => {
        clock += 0.004 + Math.random() * 0.05;
        return {
            ts: clock.toFixed(3).padStart(6, "0"),
            status: STATUSES[Math.floor(Math.random() * STATUSES.length)],
            msg: glyphMessage(),
        };
    };
    // Start with a full screen of finished lines, then keep typing new ones.
    const lines: LogLine[] = Array.from({ length: 14 }, newLine);
    let current = newLine();
    let typed = 0;
    let pauseUntil = 0;
    let lastT = 0;

    return (ctx, txt, _w, h, t) => {
        const dt = Math.min(0.1, t - lastT);
        lastT = t;
        const full = current.ts.length + current.status.length + current.msg.length;
        if (t >= pauseUntil) {
            typed += CONSOLE_CPS * dt;
            if (typed >= full) {
                lines.push(current);
                if (lines.length > 40) lines.shift();
                current = newLine();
                typed = 0;
                pauseUntil = t + 0.05 + Math.random() * 0.3;
            }
        }

        // Columns as in the Figma picture: time · status · message.
        const colTs = 8;
        const colStatus = 60;
        const colMsg = 116;
        txt.font = `10px ${FONT}`;
        txt.textBaseline = "alphabetic";
        txt.textAlign = "left";
        const rows = Math.max(1, Math.floor((h - 10) / CONSOLE_LINE));
        const shown = lines.slice(-(rows - 1));
        const drawLine = (l: LogLine, y: number, chars: number) => {
            const ts = l.ts.slice(0, chars);
            const st = l.status.slice(0, Math.max(0, chars - l.ts.length));
            const msg = l.msg.slice(0, Math.max(0, chars - l.ts.length - l.status.length));
            txt.fillStyle = `rgba(${BLOOD},0.55)`;
            txt.fillText(ts, colTs, y);
            const alarm = l.status === "WARN" || l.status === "HOLD";
            txt.fillStyle = alarm ? `rgba(255,71,0,0.95)` : `rgba(${BLOOD},0.9)`;
            txt.fillText(st, colStatus, y);
            txt.fillStyle = `rgba(${ORANGE},0.9)`;
            txt.fillText(msg, colMsg, y);
            return colMsg + txt.measureText(msg).width;
        };
        shown.forEach((l, i) => drawLine(l, 18 + i * CONSOLE_LINE, Infinity));
        const y = 18 + shown.length * CONSOLE_LINE;
        const end = drawLine(current, y, Math.floor(typed));
        // Blinking block cursor after the text being typed.
        if (Math.floor(t * 3) % 2 === 0) {
            const x = typed < current.ts.length ? colTs + txt.measureText(current.ts.slice(0, Math.floor(typed))).width
                : typed < current.ts.length + current.status.length ? colStatus + txt.measureText(current.status.slice(0, Math.floor(typed) - current.ts.length)).width
                : end;
            ctx.fillStyle = `rgba(${ORANGE},0.85)`;
            ctx.fillRect(x + 2, y - 9, 6, 11);
        }
    };
}

/** Scroll speed of the signal monitor, in page px per second. */
const SIGNAL_SPEED = 45;

/**
 * Endless random signal: each call returns the next sample (−1…1).
 * "beat" = a heart-rate-like line with sharp spikes at random intervals;
 * "wave" = a smooth wave whose speed and height keep drifting.
 */
function makeSignal(kind: "beat" | "wave"): () => number {
    let base = 0;
    let target = 0;
    let untilTarget = 0;
    // beat
    let untilBeat = 20 + Math.random() * 60;
    let beat: number[] = [];
    // wave
    let phase = Math.random() * 10;
    let freq = 0.06;
    let amp = 0.6;
    return () => {
        if (--untilTarget <= 0) { target = (Math.random() - 0.5) * (kind === "beat" ? 0.5 : 0.3); untilTarget = 15 + Math.random() * 40; }
        base += (target - base) * 0.06;
        if (kind === "beat") {
            if (beat.length === 0 && --untilBeat <= 0) {
                const a = 0.8 + Math.random() * 0.2;
                const shape = [0.1, -0.25, 1, -0.85, 0.35, -0.15, 0.05];
                beat = shape.flatMap((v, i) => {
                    const next = shape[i + 1] ?? 0;
                    // 3–4 samples per step: wider, easier-to-read beats (user request).
                    const steps = 3 + Math.floor(Math.random() * 2);
                    return Array.from({ length: steps }, (_, s) => (v + (next - v) * (s / steps)) * a);
                });
                // A beat every 18–45 samples (was 35–125): more frequent (user request).
                untilBeat = 18 + Math.random() * 27;
            }
            const spike = beat.length ? beat.shift() ?? 0 : 0;
            return Math.max(-1, Math.min(1, base + spike + (Math.random() - 0.5) * 0.06));
        }
        freq += (Math.random() - 0.5) * 0.008;
        freq = Math.max(0.03, Math.min(0.14, freq));
        amp += (Math.random() - 0.5) * 0.05;
        amp = Math.max(0.3, Math.min(0.95, amp));
        phase += freq;
        return Math.max(-1, Math.min(1, amp * Math.sin(phase) + 0.25 * Math.sin(phase * 2.3) * amp + base));
    };
}

function makeSignalDraw(): Draw {
    const top = makeSignal("beat");
    const bottom = makeSignal("wave");
    let topSamples: number[] = [];
    let bottomSamples: number[] = [];
    let carry = 0;
    let lastT = 0;
    let width = 0;

    return (ctx, _txt, w, h, t) => {
        const cols = Math.ceil(w);
        if (cols !== width) {
            // (Re)fill the whole width so the monitor never starts empty.
            width = cols;
            topSamples = Array.from({ length: cols }, top);
            bottomSamples = Array.from({ length: cols }, bottom);
        }
        // Scroll right → left at a constant speed: drop samples on the left, add new ones on the right.
        carry += SIGNAL_SPEED * Math.min(0.1, t - lastT);
        lastT = t;
        const n = Math.floor(carry);
        carry -= n;
        for (let i = 0; i < n; i++) {
            topSamples.shift(); topSamples.push(top());
            bottomSamples.shift(); bottomSamples.push(bottom());
        }

        const trace = (samples: number[], mid: number, amp: number, main: string, shadow: string) => {
            for (const [color, dy] of [[shadow, 1.5], [main, 0]] as const) {
                ctx.strokeStyle = color;
                ctx.lineWidth = PIXEL;
                ctx.beginPath();
                samples.forEach((v, x) => (x ? ctx.lineTo(x, mid - v * amp + dy) : ctx.moveTo(x, mid - v * amp + dy)));
                ctx.stroke();
            }
        };
        // Top: cream line with a red shadow; bottom: red line with a faint cream shadow (as in Figma).
        trace(topSamples, h * 0.3, h * 0.24, `rgba(${CREAM},0.9)`, `rgba(${FACE_RED},0.8)`);
        trace(bottomSamples, h * 0.72, h * 0.15, `rgba(${ORANGE},0.95)`, `rgba(${FACE_RED},0.6)`);
    };
}
