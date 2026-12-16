// =============================================================================
// LiveWaveform — the "VOLUME LEVELS" sound wave, driven live by the voice clip
// (approved). A fixed row of dashes across the section, in the style of the
// Figma sound-wave image. Nothing moves sideways: each dash only grows and
// shrinks in height.
//
//   • How high the dashes go = the current loudness (RMS volume) of the clip
//     that is playing. A shouting voice fills the section; a calm one stays low.
//   • The shape across the row comes from the voice's frequency content (each
//     dash relative to the strongest band at that moment): the
//     centre dashes follow the low (strongest) voice frequencies, the outer ones
//     the higher frequencies, so the wave is tallest in the middle while speaking.
//   • The outer ends of the row (STATIC_EDGE on each side) always stay flat
//     dashes; only the middle part reacts. The same frequency range is packed
//     into fewer dashes, so neighbouring dashes differ more (sharper contrast).
//   • Silence (or no clip) = a flat, static dotted line.
//   • Drama (approved): for clips above Neutral, `intensity` (0 Neutral … 1
//     Livid) inflates the shown level and makes the dashes jump more
//     erratically. Neutral (0) is the plain, true-to-volume wave.
//
// `analyser` comes from FaceMedia (VideoScreen.tsx), which routes the voice
// clip through the Web Audio API. With no analyser the line stays flat.
// =============================================================================

import { useEffect, useRef } from "react";
import type { CSSProperties } from "react";

/** Dash width and gap, in screen pixels. */
const BAR_W = 5;
const BAR_GAP = 4;
/** Height of a silent dash, as a share of the full height. */
const MIN_LEVEL = 0.05;
/** Loudness that fills the full height (a shouting voice reaches about 0.4–0.5 RMS). */
const FULL_RMS = 0.5;
/** Every dash keeps at least this share of the volume height, so quiet bands still move. */
const SHAPE_FLOOR = 0.12;
/** >1 deepens the dips between strong and weak frequency bands, so it reads as a wave. */
const SHAPE_CONTRAST = 1.6;
/** Frequency bins used, centre → edge (bin 2 ≈ 90 Hz … bin 100 ≈ 4.7 kHz at 48 kHz / fftSize 1024). */
const FIRST_BIN = 2;
const BIN_SPAN = 98;
/** Share of the dashes at EACH end that never move (a flat lead-in / lead-out). */
const STATIC_EDGE = 0.15;
/** Smoothing per frame: dashes rise quickly and fall back more slowly. */
const RISE = 0.55;
const FALL = 0.18;
/** At full intensity (Livid): volume boost exponent, per-dash jitter and spike chance. */
const MAX_BOOST = 1.6;
const MAX_JITTER = 0.55;
const MAX_SPIKE = 0.06;
/** How often each dash picks a new random jitter, in ms (jumps rather than shimmer). */
const JITTER_MS = 70;

interface LiveWaveformProps {
    analyser: AnalyserNode | null;
    /** 0 (Neutral, true volume) … 1 (Livid, most inflated and erratic). */
    intensity?: number;
    /**
     * Loudness multiplier (default 1). The Record page's live microphone wave
     * uses more, because a speaking voice into a mic is much quieter than the
     * voice clips.
     */
    sensitivity?: number;
    style?: CSSProperties;
}

export function LiveWaveform({ analyser, intensity = 0, sensitivity = 1, style }: LiveWaveformProps) {
    const canvasRef = useRef<HTMLCanvasElement | null>(null);
    const analyserRef = useRef(analyser);
    useEffect(() => { analyserRef.current = analyser; }, [analyser]);
    const intensityRef = useRef(intensity);
    useEffect(() => { intensityRef.current = Math.min(1, Math.max(0, intensity)); }, [intensity]);
    const sensitivityRef = useRef(sensitivity);
    useEffect(() => { sensitivityRef.current = Math.max(0, sensitivity); }, [sensitivity]);

    useEffect(() => {
        const canvas = canvasRef.current;
        const ctx = canvas?.getContext("2d");
        if (!canvas || !ctx) return;

        let heights: number[] = [];
        let jitter: number[] = [];
        let lastJitter = 0;
        let raf = 0;
        let wave: Float32Array<ArrayBuffer> | null = null;
        let spectrum: Uint8Array<ArrayBuffer> | null = null;

        const draw = (now: number) => {
            raf = requestAnimationFrame(draw);
            const drama = intensityRef.current;

            // Match the canvas to its on-screen size (the stage is CSS-scaled).
            const rect = canvas.getBoundingClientRect();
            const dpr = window.devicePixelRatio || 1;
            const w = Math.max(1, Math.round(rect.width * dpr));
            const h = Math.max(1, Math.round(rect.height * dpr));
            if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }

            const step = (BAR_W + BAR_GAP) * dpr;
            const count = Math.max(1, Math.floor(w / step));
            if (heights.length !== count) heights = new Array<number>(count).fill(MIN_LEVEL);
            if (jitter.length !== count) jitter = new Array<number>(count).fill(1);

            // 1. Volume of the playing clip (0 … 1).
            // 2. Shape: frequency energy per dash, relative to the strongest band (0 … 1).
            let volume = 0;
            const shape = new Array<number>(count).fill(0);
            // Only dashes first … last - 1 react; the ends stay flat.
            const first = Math.round(count * STATIC_EDGE);
            const last = Math.max(first + 1, count - first);
            const a = analyserRef.current;
            if (a) {
                if (!wave || wave.length !== a.fftSize) wave = new Float32Array(a.fftSize);
                if (!spectrum || spectrum.length !== a.frequencyBinCount) spectrum = new Uint8Array(a.frequencyBinCount);
                a.getFloatTimeDomainData(wave);
                a.getByteFrequencyData(spectrum);

                let sum = 0;
                for (let i = 0; i < wave.length; i++) sum += wave[i] * wave[i];
                volume = Math.min(1, (sensitivityRef.current * Math.sqrt(sum / wave.length)) / FULL_RMS);
                // Inflate the shown level for angrier clips: a soft curve, so loud
                // parts go near the top without every dash clipping flat.
                if (drama > 0) volume = 1 - Math.pow(1 - volume, 1 + MAX_BOOST * drama);

                const half = (last - first) / 2;
                const centre = first + half;
                let peak = 0;
                let floor = 255;
                for (let i = first; i < last; i++) {
                    // Distance from the centre of the active part, 0 … 1; the two halves
                    // read neighbouring bins so the wave is not a mirror image.
                    const fromCentre = Math.abs(i + 0.5 - centre) / half;
                    const side = i < centre ? 0 : 1;
                    const bin = Math.min(spectrum.length - 1, FIRST_BIN + 2 * Math.floor(fromCentre * BIN_SPAN / 2) + side);
                    shape[i] = spectrum[bin];
                    if (shape[i] > peak) peak = shape[i];
                    if (shape[i] < floor) floor = shape[i];
                }
                // Spread the bands between the weakest (0) and strongest (1) of this moment.
                const range = Math.max(1, peak - floor);
                for (let i = first; i < last; i++) shape[i] = Math.pow((shape[i] - floor) / range, SHAPE_CONTRAST);
            }

            // Erratic jumps for angrier clips: every JITTER_MS each dash gets a random
            // factor around 1, and now and then a spike to the top.
            if (drama > 0 && now - lastJitter >= JITTER_MS) {
                lastJitter = now;
                const spread = MAX_JITTER * drama;
                for (let i = 0; i < count; i++) {
                    jitter[i] = Math.random() < MAX_SPIKE * drama
                        ? 1.8
                        : 1 - spread + Math.random() * 2 * spread;
                }
            } else if (drama === 0) {
                jitter.fill(1);
            }

            // Target height per dash = volume × its share × jitter; eased so dashes
            // rise and drop smoothly (faster, i.e. jumpier, for angrier clips).
            const rise = RISE + 0.3 * drama;
            const fall = FALL + 0.2 * drama;
            for (let i = 0; i < count; i++) {
                const active = i >= first && i < last;
                const target = active
                    ? Math.max(MIN_LEVEL, Math.min(1, volume * (SHAPE_FLOOR + (1 - SHAPE_FLOOR) * shape[i]) * jitter[i]))
                    : MIN_LEVEL;
                const k = target > heights[i] ? rise : fall;
                heights[i] += (target - heights[i]) * k;
            }

            ctx.clearRect(0, 0, w, h);
            ctx.fillStyle = "rgba(238,238,204,0.8)";
            const mid = h / 2;
            const barW = BAR_W * dpr;
            const offset = (w - count * step + BAR_GAP * dpr) / 2;
            for (let i = 0; i < count; i++) {
                const barH = Math.max(2 * dpr, heights[i] * h * 0.9);
                const x = offset + i * step;
                ctx.fillRect(Math.round(x), Math.round(mid - barH / 2), Math.round(barW), Math.round(barH));
            }
        };
        raf = requestAnimationFrame(draw);
        return () => cancelAnimationFrame(raf);
    }, []);

    return <canvas ref={canvasRef} style={{ width: "100%", height: "100%", display: "block", ...style }} />;
}
