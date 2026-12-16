// =============================================================================
// Demo UI hooks: typewriter text, loading-bar progress and network timeouts.
// =============================================================================

import { useEffect, useRef, useState } from "react";
import { playTypeClick } from "./typingSound.ts";

/**
 * Reveals `full` one character at a time. If `full` grows while typing (for
 * example streamed AI feedback) typing simply continues; if it is replaced,
 * typing restarts. `onDone` fires once the whole text is shown.
 */
export function useTypewriter(full: string, msPerChar = 28, onDone?: () => void): string {
    const [typing, setTyping] = useState({ source: full, count: 0 });
    const doneRef = useRef(onDone);
    useEffect(() => { doneRef.current = onDone; }, [onDone]);

    // React's "adjust state while rendering" pattern.
    if (typing.source !== full) {
        setTyping({ source: full, count: full.startsWith(typing.source) ? typing.count : 0 });
    }

    const count = typing.source === full ? typing.count : 0;

    useEffect(() => {
        if (count >= full.length) {
            if (full.length > 0) doneRef.current?.();
            return;
        }
        const id = setTimeout(() => {
            // Old-school console click for each visible character typed (approved).
            const next = full[count];
            if (next !== undefined && next.trim() !== "" && next !== "\u0000") playTypeClick();
            setTyping(t => ({ ...t, count: Math.min(t.count + 1, t.source.length) }));
        }, msPerChar);
        return () => clearTimeout(id);
    }, [count, full, msPerChar]);

    return full.slice(0, count);
}

/**
 * Types a list of lines one after another (used on the first Record page).
 * Returns, per line, the part typed so far, or null if typing hasn't reached
 * it yet, plus the index of the line being typed (-1 once done). With
 * `enabled` false every line shows at once, with no typing and no sound.
 */
export function useTypedList(lines: string[], msPerChar: number, enabled: boolean): { shown: (string | null)[]; active: number } {
    const SEP = "\u0000";
    const full = lines.join(SEP);
    const typed = useTypewriter(enabled ? full : "", msPerChar);
    if (!enabled) return { shown: lines, active: -1 };
    const parts = typed.split(SEP);
    return {
        shown: lines.map((_, i) => (i < parts.length ? parts[i] : null)),
        active: typed.length < full.length ? parts.length - 1 : -1,
    };
}

/** Progress-block counts of Figma "Loading Screen A1" → "A5". */
export const PROGRESS_STEPS = [2, 5, 9, 13, 17] as const;

/**
 * Steps through PROGRESS_STEPS every `stepMs`. With `loop` the bar restarts
 * after the last step; without it the bar stays full and `onDone` fires.
 * Returns the number of blocks to draw.
 */
export function useProgress(stepMs: number, loop: boolean, onDone?: () => void): number {
    const [step, setStep] = useState(0);
    const doneRef = useRef(onDone);
    useEffect(() => { doneRef.current = onDone; }, [onDone]);

    useEffect(() => {
        const last = PROGRESS_STEPS.length - 1;
        if (step >= last && !loop) {
            const id = setTimeout(() => doneRef.current?.(), stepMs);
            return () => clearTimeout(id);
        }
        const id = setTimeout(() => setStep(s => (s >= last ? 0 : s + 1)), stepMs);
        return () => clearTimeout(id);
    }, [step, stepMs, loop]);

    return PROGRESS_STEPS[step];
}

/** While the bar may not finish yet, it slows down from this share of the bar on… */
const CRAWL_FROM = 0.75;
/** …the first slow block takes CRAWL_MS, every next one CRAWL_GROWTH× longer… */
const CRAWL_MS = 120;
const CRAWL_GROWTH = 1.25;
/** …and it holds one block before 100 % until it may finish. At 100 % it waits this long before `onDone`. */
const FINISH_HOLD_MS = 250;

/**
 * Loading progress that fills one block at a time (user request: block by
 * block, not in ~20 % jumps): `steps` equal steps over `cycleMs`.
 *
 * 100 % is the finish line (user rule): the bar never restarts from 0. While
 * `ready` is false (still waiting for the models, the next clip, the
 * results…) it slows down over its last quarter and stops one block short of
 * 100 %; once `ready` is true it runs on at full pace to 100 %, and `onDone`
 * fires once, shortly after. Returns 0…1.
 */
export function useFillProgress(cycleMs: number, ready: boolean, onDone?: () => void, steps = 64): number {
    const [step, setStep] = useState(0);
    const doneRef = useRef(onDone);
    const firedRef = useRef(false);
    useEffect(() => { doneRef.current = onDone; }, [onDone]);

    useEffect(() => {
        if (step >= steps) {
            if (firedRef.current) return;
            const id = setTimeout(() => { firedRef.current = true; doneRef.current?.(); }, FINISH_HOLD_MS);
            return () => clearTimeout(id);
        }
        if (!ready && step >= steps - 1) return; // hold just before the finish line
        const crawlFrom = Math.floor(steps * CRAWL_FROM);
        const delay = !ready && step >= crawlFrom ? CRAWL_MS * CRAWL_GROWTH ** (step - crawlFrom) : cycleMs / steps;
        const id = setTimeout(() => setStep(s => Math.min(steps, s + 1)), delay);
        return () => clearTimeout(id);
    }, [step, cycleMs, ready, steps]);

    return step / steps;
}

/** True once `condition` has held continuously for `ms`. */
export function useStuckTimeout(condition: boolean, ms: number): boolean {
    const [stuck, setStuck] = useState(false);
    useEffect(() => {
        if (!condition) return;
        const id = setTimeout(() => setStuck(true), ms);
        return () => { clearTimeout(id); setStuck(false); };
    }, [condition, ms]);
    return condition && stuck;
}
