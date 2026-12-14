// =============================================================================
// crtState — the shared glitch level for the CRT effects (Crt.tsx).
//
// The glitch level (0–1) makes the screen glitches stronger and more frequent.
// It is 0 everywhere except on the video pages, where VideoScreen sets it from
// the face's aggression level (Neutral 0 … Livid 1), approved: "scales with
// anger". Kept outside React so any page can set it without prop drilling,
// like setVideoPlaying in typingSound.ts.
// =============================================================================

let glitchLevel = 0;

/** 0 = calm (rare, light glitches) … 1 = livid (frequent, heavy glitches). */
export function setGlitchLevel(level: number): void {
    glitchLevel = Math.max(0, Math.min(1, level));
}

export function getGlitchLevel(): number {
    return glitchLevel;
}
