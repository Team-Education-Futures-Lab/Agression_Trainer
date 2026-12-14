// =============================================================================
// crtState — the shared glitch level for the CRT effects (Crt.tsx).
//
// The glitch level (0–1) makes the screen glitches stronger and more frequent.
// It is 0 on most pages; on the video pages, where VideoScreen sets it from
// the face's aggression level (Neutral 0 … Livid 1), approved: "scales with
// anger". Kept outside React so any page can set it without prop drilling,
// like setVideoPlaying in typingSound.ts. The Results and Details pages set a
// medium level with their own 4–6 s rhythm (user requests).
// =============================================================================

/**
 * Results and Details pages (user requests: glitches should be present there
 * too, firing every 4–6 s): a medium strength, on a fixed 4–6 s rhythm.
 */
export const REVIEW_GLITCH_LEVEL = 0.55;
export const REVIEW_GLITCH_EVERY: [number, number] = [4000, 6000];

let glitchLevel = 0;
let glitchEvery: [number, number] | null = null;

/**
 * 0 = calm (rare, light glitches) … 1 = livid (frequent, heavy glitches).
 * `every` = [min, max] ms between glitches; when omitted it follows the level.
 */
export function setGlitchLevel(level: number, every: [number, number] | null = null): void {
    glitchLevel = Math.max(0, Math.min(1, level));
    glitchEvery = every;
}

export function getGlitchLevel(): number {
    return glitchLevel;
}

/** The [min, max] ms between glitches set for the current page, or null to follow the level. */
export function getGlitchEvery(): [number, number] | null {
    return glitchEvery;
}
