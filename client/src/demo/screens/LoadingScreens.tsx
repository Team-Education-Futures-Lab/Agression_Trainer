// =============================================================================
// Loading-style screens, all built on the "SUBJECT DOSSIER" loading screen
// (variants/LoadingDossier.tsx, the user's pick; the older LoadingFrame.tsx is
// kept but no longer used).
//
//   BootScreen           — "LOADING SYSTEM" A1→A5 at app start, waits for the
//                          face/hand models (capture.init) before finishing.
//   RewindLoadingScreen  — short sequence (≤ 1 s) shown when the Rewind button
//                          on a video page is pressed.
//   RoundLoadingScreen   — the same short sequence, looping while the backend
//                          evaluates a response / prepares the next clip.
//   ResultsLoadingScreen — "YOU HAVE SUCCESSFULLY COMPLETED THE TEST!" typed out,
//                          then "LOADING YOUR RESULTS" until feedback is ready.
//   StatusScreen         — console-style queue / error messages (no Figma frame;
//                          approved addition) with a RETRY / CANCEL button.
// =============================================================================

import { useState } from "react";
import { C } from "../theme.ts";
import { text } from "../layout.ts";
import { useProgress, useTypewriter } from "../hooks.ts";
import { Cursor } from "../ui.tsx";
import { LoadingDossier } from "../variants/LoadingDossier.tsx";

/** Boot sequence step length: 5 steps ≈ 2.5 s. */
const BOOT_STEP_MS = 500;
/** Rewind / between-round step length: 5 steps ≈ 0.9 s (the rewind must be ≤ 1 s). */
const SHORT_STEP_MS = 180;
/** Results progress step length. */
const RESULTS_STEP_MS = 450;

export function BootScreen({ ready, onDone }: { ready: boolean; onDone: () => void }) {
    // Loops until the capture models are ready, then finishes the bar and continues.
    const blocks = useProgress(BOOT_STEP_MS, !ready, onDone);
    return <LoadingDossier label="LOADING SYSTEM" blocks={blocks} />;
}

export function RewindLoadingScreen({ onDone }: { onDone: () => void }) {
    const blocks = useProgress(SHORT_STEP_MS, false, onDone);
    return <LoadingDossier label="LOADING SYSTEM" blocks={blocks} state="RELOADING" />;
}

export function RoundLoadingScreen() {
    const blocks = useProgress(SHORT_STEP_MS, true);
    return <LoadingDossier label="LOADING SYSTEM" blocks={blocks} state="EVALUATING" />;
}

// ─── Results loading ──────────────────────────────────────────────────────────

const COMPLETED_TEXT = "YOU HAVE SUCCESSFULLY COMPLETED THE TEST!\nPLEASE STAND BY...";

function ResultsProgress({ ready, onDone }: { ready: boolean; onDone: () => void }) {
    const blocks = useProgress(RESULTS_STEP_MS, !ready, onDone);
    return <LoadingDossier label="LOADING YOUR RESULTS" blocks={blocks} state="ANALYSING" />;
}

export function ResultsLoadingScreen({ ready, onDone }: { ready: boolean; onDone: () => void }) {
    const [typed, setTyped] = useState(false);
    const shown = useTypewriter(COMPLETED_TEXT, 45, () => setTimeout(() => setTyped(true), 700));

    if (typed) return <ResultsProgress ready={ready} onDone={onDone} />;

    // The message is typed in the dossier's bottom panel.
    return (
        <LoadingDossier
            label="SESSION COMPLETE" state="ANALYSING"
            message={
                <p style={{ ...text(28, C.cream), whiteSpace: "pre-wrap", lineHeight: 1.5 }}>
                    {shown}
                    <Cursor w={12} h={24} color={C.cream80} />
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

/** Queue / error messages in the dossier's bottom panel, with the RETRY / CANCEL button at its right. */
export function StatusScreen({ title, lines, buttonLabel, onButton }: StatusScreenProps) {
    const queued = title.includes("QUEUE");
    return (
        <LoadingDossier
            label={title} lines={lines}
            state={queued ? "STANDING BY" : "SIGNAL LOST"} alert={!queued}
            action={buttonLabel && onButton ? { label: buttonLabel, onClick: onButton } : undefined}
        />
    );
}
