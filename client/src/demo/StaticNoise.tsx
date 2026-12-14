// =============================================================================
// StaticNoise — animated TV static / film grain on a small canvas, stretched
// over its parent (approved "signal-in static" and the surveillance-cam grain).
//
//   <StaticNoise opacity={0.08} />                      constant grain
//   <SignalStatic />                                    a burst that fades out
//
// The noise is drawn at a low resolution and scaled up with crisp pixels, so it
// looks like analog static rather than smooth blur.
// =============================================================================

import { useEffect, useRef, useState } from "react";

interface StaticNoiseProps {
    opacity: number;
    /** Noise pixels across the width (fewer = chunkier static). */
    res?: number;
    /** Frames per second of the noise. */
    fps?: number;
    /** Opacity fade time when `opacity` changes, in ms. */
    fadeMs?: number;
}

export function StaticNoise({ opacity, res = 220, fps = 24, fadeMs = 0 }: StaticNoiseProps) {
    const canvasRef = useRef<HTMLCanvasElement | null>(null);

    useEffect(() => {
        const canvas = canvasRef.current;
        const ctx = canvas?.getContext("2d");
        if (!canvas || !ctx) return;
        const w = res;
        const h = Math.round(res * 0.62);
        canvas.width = w;
        canvas.height = h;
        const image = ctx.createImageData(w, h);
        const pixels = new Uint32Array(image.data.buffer);
        // A larger pool of random grey pixels; each frame reads it from a random offset (fast).
        const pool = new Uint32Array(w * h * 2);
        for (let i = 0; i < pool.length; i++) {
            const v = Math.random() * 255;
            const a = 120 + Math.random() * 135;
            pool[i] = (a << 24) | (v << 16) | (v << 8) | v;
        }
        let raf = 0;
        let last = 0;
        const draw = (t: number) => {
            raf = requestAnimationFrame(draw);
            if (t - last < 1000 / fps) return;
            last = t;
            const offset = Math.floor(Math.random() * (pool.length - pixels.length));
            pixels.set(pool.subarray(offset, offset + pixels.length));
            // Sometimes a brighter cream streak, like a weak analog signal.
            // (Pixels are stored A-B-G-R: 0xb4cceeee = cream #EEEECC at 70 %.)
            for (let s = 0; s < 3; s++) {
                if (Math.random() < 0.5) continue;
                const row = Math.floor(Math.random() * h);
                pixels.fill(0xb4cceeee, row * w, row * w + w);
            }
            ctx.putImageData(image, 0, 0);
        };
        raf = requestAnimationFrame(draw);
        return () => cancelAnimationFrame(raf);
    }, [res, fps]);

    return (
        <canvas
            ref={canvasRef}
            aria-hidden
            style={{
                position: "absolute", inset: 0, width: "100%", height: "100%", pointerEvents: "none",
                imageRendering: "pixelated", opacity, transition: fadeMs ? `opacity ${fadeMs}ms linear` : undefined,
            }}
        />
    );
}

/**
 * Signal-in static: strong static that fades away, as when an old TV finds a
 * channel. Shown when a face video starts and when a loading screen opens.
 * `rest` is the faint static left afterwards (0 = none).
 */
export function SignalStatic({ strength = 0.85, holdMs = 350, fadeMs = 450, rest = 0, res = 180 }: {
    strength?: number; holdMs?: number; fadeMs?: number; rest?: number; res?: number;
}) {
    const [phase, setPhase] = useState<"burst" | "fading" | "rest">("burst");
    useEffect(() => {
        const a = setTimeout(() => setPhase("fading"), holdMs);
        const b = setTimeout(() => setPhase("rest"), holdMs + fadeMs);
        return () => { clearTimeout(a); clearTimeout(b); };
    }, [holdMs, fadeMs]);
    if (phase === "rest" && rest <= 0) return null;
    return <StaticNoise opacity={phase === "burst" ? strength : rest} fadeMs={fadeMs} res={res} />;
}
