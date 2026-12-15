// =============================================================================
// Loading-style screens, all built on the "BOOT TERMINAL" loading screen
// (variants/LoadingTerminal.tsx, the user's pick; the dossier variant and the
// older LoadingFrame.tsx are kept but no longer used here).
//
//   BootScreen           — "LOADING SYSTEM" A1→A5 at app start, waits for the
//                          face/hand models (capture.init) before finishing.
//   RewindLoadingScreen  — short sequence (≤ 1 s) shown when the Rewind button
//                          on a video page is pressed.
//   RoundLoadingScreen   — while the backend evaluates a response / prepares the
//                          next clip: the bar holds before 100 % until the next
//                          screen is ready, then finishes (it never loops).
//   ResultsLoadingScreen — "YOU HAVE SUCCESSFULLY COMPLETED THE TEST!" typed out,
//                          then "LOADING YOUR RESULTS" until feedback is ready.
//   StatusScreen         — console-style queue / error messages (no Figma frame;
//                          approved addition) with a RETRY / CANCEL button.
// =============================================================================

import { useEffect, useRef, useState } from "react";
import { C } from "../theme.ts";
import { text } from "../layout.ts";
import { useFillProgress, useTypewriter } from "../hooks.ts";
import { Cursor } from "../ui.tsx";
import { LoadingTerminal } from "../variants/LoadingTerminal.tsx";

/**
 * How long one full bar takes (it fills block by block, user request). The
 * bar never loops: 100 % is the finish line (user rule). While a screen still
 * waits for something, its bar slows down and holds just before 100 % (see
 * useFillProgress in hooks.ts).
 *   boot: 1.58 s + 0.25 s finish = 1.83 s, 1.5× shorter than before (2.5 + 0.25 s, user request);
 *   rewind: 0.7 s + 0.25 s (the rewind must stay ≤ 1 s);
 *   between rounds: 0.9 s; results: 2.25 s.
 */
const BOOT_MS = 1583;
const REWIND_MS = 700;
const ROUND_MS = 900;
const RESULTS_MS = 2250;

export function BootScreen({ ready, onDone }: { ready: boolean; onDone: () => void }) {
    // Holds before 100 % until the capture models are ready, then finishes the bar and continues.
    const progress = useFillProgress(BOOT_MS, ready, onDone);
    return <LoadingTerminal label="LOADING SYSTEM" progress={progress} />;
}

export function RewindLoadingScreen({ onDone }: { onDone: () => void }) {
    const progress = useFillProgress(REWIND_MS, true, onDone);
    return <LoadingTerminal label="LOADING SYSTEM" progress={progress} state="RELOADING" />;
}

interface RoundLoadingProps {
    /** The next screen (video or results) is ready: the bar may run to 100 %. */
    ready: boolean;
    /** Called once when this loading screen appears. */
    onStart?: () => void;
    /** Called once the bar has reached 100 %. */
    onDone?: () => void;
}

/** Between rounds (connecting, evaluating, waiting for the next clip). Demo.tsx keeps it on screen until its bar is full. */
export function RoundLoadingScreen({ ready, onStart, onDone }: RoundLoadingProps) {
    const startRef = useRef(onStart);
    useEffect(() => { startRef.current?.(); }, []);
    const progress = useFillProgress(ROUND_MS, ready, onDone);
    return <LoadingTerminal label="LOADING SYSTEM" progress={progress} state="EVALUATING" />;
}

// ─── Results loading ──────────────────────────────────────────────────────────

const COMPLETED_TEXT = "YOU HAVE SUCCESSFULLY COMPLETED THE TEST!\nPLEASE STAND BY...";

function ResultsProgress({ ready, onDone }: { ready: boolean; onDone: () => void }) {
    // Holds before 100 % until the feedback has arrived.
    const progress = useFillProgress(RESULTS_MS, ready, onDone);
    return <LoadingTerminal label="LOADING YOUR RESULTS" progress={progress} state="ANALYSING" />;
}

export function ResultsLoadingScreen({ ready, onDone }: { ready: boolean; onDone: () => void }) {
    const [typed, setTyped] = useState(false);
    const shown = useTypewriter(COMPLETED_TEXT, 45, () => setTimeout(() => setTyped(true), 700));

    if (typed) return <ResultsProgress ready={ready} onDone={onDone} />;

    // The message is typed in the terminal's bottom panel; all system checks are OK.
    return (
        <LoadingTerminal
            label="SESSION COMPLETE" state="ANALYSING"
            message={
                <p style={{ ...text(20, C.cream), whiteSpace: "pre-wrap", lineHeight: 1.4 }}>
                    {shown}
                    <Cursor w={9} h={18} color={C.cream80} />
                </p>
            }
        />
    );
}

// ─── Status (queue / errors) ──────────────────────────────────────────────────

interface StatusScreenProps {
    title: string;
    lines: string[];
    buttonLabel?: string;
    onButton?: () => void;
}

/** Queue / error messages in the terminal's bottom panel, with the RETRY / CANCEL button at its right. */
export function StatusScreen({ title, lines, buttonLabel, onButton }: StatusScreenProps) {
    const queued = title.includes("QUEUE");
    return (
        <LoadingTerminal
            label={title} lines={lines}
            state={queued ? "STANDING BY" : "SIGNAL LOST"} alert={!queued}
            // Everything up to the server link checks out; the server is waiting (queue) or failed (errors)
            checks={6}
            action={buttonLabel && onButton ? { label: buttonLabel, onClick: onButton } : undefined}
        />
    );
}
