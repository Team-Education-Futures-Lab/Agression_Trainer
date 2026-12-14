// =============================================================================
// HudGraphics — the two animated HUD pictures of the video pages 2–4 (approved).
// They replace the static hud-sphere.png / hud-terrain.png (files kept), drawn
// in the same colours and style so they can move:
//
//   HudSphere   the low-poly wireframe sphere rotates around its (tilted)
//               vertical axis. Now and then a short line of unreadable
//               blood-orange glyphs appears on the left or right with a leader
//               line pointing at a point on the sphere, then glitches away.
//   HudTerrain  the dotted wireframe terrain ("perspective field") slowly
//               changes shape, like a landscape seen from above. Its outline
//               and size in the panel stay the same; the box ("P-04") and the
//               ring ("P-01") ride on the surface, and the small readouts keep
//               changing (approved "live telemetry").
//
// Both are drawn on a <canvas> at the real screen resolution, ~30 fps.
// =============================================================================

import { useEffect, useRef } from "react";
import type { RefObject } from "react";

type Draw = (ctx: CanvasRenderingContext2D, w: number, h: number, t: number) => void;

const FONT = "'Share Tech Mono', 'MS Gothic', monospace";
const ORANGE = "232,108,58";      // terrain / label orange
const BLOOD = "226,68,22";        // blood-orange glyph callouts
const CREAM = "238,238,204";

/** Runs `makeDraw()`'s drawing function on the canvas every frame, sized to the element. */
function useHudCanvas(ref: RefObject<HTMLCanvasElement | null>, makeDraw: () => Draw, fps = 30): void {
    useEffect(() => {
        const canvas = ref.current;
        const ctx = canvas?.getContext("2d");
        if (!canvas || !ctx) return;
        const draw = makeDraw();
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
            ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
            ctx.clearRect(0, 0, w, h);
            draw(ctx, w, h, (now - t0) / 1000);
        };
        raf = requestAnimationFrame(loop);
        return () => { cancelAnimationFrame(raf); ro.disconnect(); window.removeEventListener("resize", resize); };
    }, [ref, makeDraw, fps]);
}

const canvasStyle = { position: "absolute", inset: 0, width: "100%", height: "100%", display: "block" } as const;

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

/** One revolution every SPIN_S seconds; the axis leans towards the viewer by TILT radians. */
const SPIN_S = 48;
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
    // Mostly red / orange; about 1 line in 12 is cream, like the Figma picture.
    const palette = [`226,72,74`, `236,98,72`, `214,60,84`, `236,98,72`, `226,72,74`, `214,60,84`,
        `226,72,74`, `236,98,72`, `214,60,84`, `236,98,72`, `226,72,74`, CREAM];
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

    return (ctx, w, h, t) => {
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
                ctx.lineWidth = depth < 0 ? 0.6 : 0.95;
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
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.arc(cx, cy, R, 0, Math.PI * 2);
        ctx.stroke();
        ctx.shadowBlur = 0;
        ctx.strokeStyle = `rgba(${CREAM},0.45)`;
        ctx.lineWidth = 0.8;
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
        ctx.font = `10px ${FONT}`;
        ctx.textBaseline = "alphabetic";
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
            const textW = Math.max(ctx.measureText(c.lines[0]).width, ctx.measureText(c.lines[1]).width);
            const edgeX = c.side < 0 ? 4 : w - 4;
            const elbowX = c.side < 0 ? edgeX + textW + 8 : edgeX - textW - 8;
            ctx.strokeStyle = `rgba(${BLOOD},${(0.9 * alpha).toFixed(3)})`;
            ctx.fillStyle = `rgba(${BLOOD},${alpha.toFixed(3)})`;
            ctx.lineWidth = 0.9;
            // Leader: point → elbow → under the label; it "grows" in the first 200 ms.
            const grow = Math.min(1, age / 220);
            ctx.beginPath();
            ctx.moveTo(p.x, p.y);
            ctx.lineTo(p.x + (elbowX - p.x) * grow, p.y + (c.labelY - p.y) * grow);
            if (grow >= 1) ctx.lineTo(edgeX, c.labelY);
            ctx.stroke();
            ctx.strokeRect(p.x - 2.5, p.y - 2.5, 5, 5);
            ctx.shadowColor = `rgba(255,71,0,${(0.8 * alpha).toFixed(3)})`;
            ctx.shadowBlur = 5;
            ctx.textAlign = c.side < 0 ? "left" : "right";
            ctx.fillText(lines[0], edgeX, c.labelY - 4);
            ctx.fillText(lines[1], edgeX, c.labelY + 11);
            ctx.shadowBlur = 0;
        }

        // Live readout: rotation angle (telemetry).
        ctx.textAlign = "left";
        ctx.font = `9px ${FONT}`;
        ctx.fillStyle = `rgba(${CREAM},0.45)`;
        const deg = ((angle * 180) / Math.PI) % 360;
        ctx.fillText(`ROT ${deg.toFixed(1).padStart(5, "0")}°  AX 18.3°`, 2, h - 3);
    };
}

// ─── Terrain ──────────────────────────────────────────────────────────────────

/** Grid points across (x) and in depth (z). */
const GX = 28;
const GZ = 16;
/** The old picture's shape (600 × 332): the drawing keeps the same size in the panel. */
const TERRAIN_ASPECT = 332 / 600;

/**
 * Height of the landscape at (x, z) ∈ [-1, 1]² at time t (seconds), about 0…1.
 * A main peak and a ridge drift slowly and breathe; small waves move across.
 * The edges are pinned flat, so the outline never changes.
 */
function terrainHeight(x: number, z: number, t: number): number {
    const px = 0.1 * Math.sin(t * 0.07) - 0.05;
    const pz = -0.15 + 0.12 * Math.sin(t * 0.05 + 1);
    const peak = (0.85 + 0.15 * Math.sin(t * 0.09)) * Math.exp(-(((x - px) ** 2) / 0.18 + ((z - pz) ** 2) / 0.35));
    const rx = x + 0.45 + 0.1 * Math.sin(t * 0.06);
    const ridge = (0.2 + 0.08 * Math.sin(t * 0.11 + 2)) * Math.exp(-((rx ** 2) / 0.05 + ((z - 0.1) ** 2) / 0.2));
    const waves = 0.05 * Math.sin(3.1 * x + t * 0.21) * Math.cos(2.3 * z - t * 0.17) + 0.035 * Math.sin(5 * z + 2 * x + t * 0.13);
    const pin = (1 - x * x) * (1 - 0.3 * z * z);
    return Math.max(0, (peak + ridge + waves + 0.04) * pin);
}

function makeTerrainDraw(): Draw {
    let samples = 1438;
    let lastT = 0;

    return (ctx, w, h, t) => {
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
        ctx.lineWidth = 0.6;
        ctx.beginPath();
        for (const row of grid) row.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
        for (let i = 0; i < GX; i++) grid.forEach((row, j) => (j ? ctx.lineTo(row[i].x, row[i].y) : ctx.moveTo(row[i].x, row[i].y)));
        ctx.stroke();

        // …and orange dots along them, denser and stronger where the land is high.
        const dots = (a: { x: number; y: number; hgt: number }, b: { x: number; y: number; hgt: number }) => {
            const len = Math.hypot(b.x - a.x, b.y - a.y);
            const n = Math.max(1, Math.floor(len / 2.6));
            const hgt = (a.hgt + b.hgt) / 2;
            ctx.fillStyle = `rgba(${ORANGE},${(0.22 + 0.75 * Math.min(1, hgt * 1.15)).toFixed(3)})`;
            for (let s = 0; s < n; s++) {
                const f = s / n;
                ctx.fillRect(a.x + (b.x - a.x) * f - 0.6, a.y + (b.y - a.y) * f - 0.6, 1.2, 1.2);
            }
        };
        for (const row of grid) for (let i = 1; i < GX; i++) dots(row[i - 1], row[i]);
        for (let i = 0; i < GX; i += 2) for (let j = 1; j < GZ; j++) dots(grid[j - 1][i], grid[j][i]);

        ctx.strokeStyle = `rgba(${ORANGE},0.95)`;
        ctx.fillStyle = `rgba(${ORANGE},0.95)`;
        ctx.lineWidth = 1;

        // Box ("P-04") standing on the surface, with a dotted bracket around it.
        const bx = -0.42;
        const bz = -0.25;
        const base = terrainHeight(bx, bz, t);
        const corners = [-1, 1].flatMap(sx2 => [-1, 1].flatMap(sz2 => [0, 0.62].map(dh =>
            project(bx + sx2 * 0.07, bz + sz2 * 0.09, base + dh))));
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
        ctx.font = `9px ${FONT}`;
        ctx.textBaseline = "alphabetic";
        const label = (s: string, x: number, y: number, align: CanvasTextAlign = "left") => { ctx.textAlign = align; ctx.fillText(s, x, y); };
        const az = 41 + 6 * Math.sin(t * 0.1);
        const el = 12 + 2 * Math.sin(t * 0.13 + 1);
        label("PERSPECTIVE FIELD / LOCAL AREA", rx + 2, ry + 10);
        label(`AZ ${az.toFixed(1)}°  EL ${el.toFixed(1)}°`, rx + rw - 2, ry + 10, "right");
        label(`P-04 / ALT ${(base * 3.4 + 0.62 * 3.4).toFixed(2)}`, lx + 2, ly - 3);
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
