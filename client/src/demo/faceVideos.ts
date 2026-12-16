// =============================================================================
// Pixel faces — the looping face animation for each aggression level.
//
// The admin sets a level (1–4) on every voice clip; the backend sends it along
// with the clip. Order of the GIFs, calm to aggressive: 2, 3, 1, 4 (approved).
// The GIF loops for as long as the voice clip plays, then freezes.
// =============================================================================

import type { AggressionLevel } from "@ar-training/shared";
import neutralGif from "./assets/faces/Animation2-dither.gif";
import angryGif from "./assets/faces/Animation3-dither.gif";
import furiousGif from "./assets/faces/Animation1-dither.gif";
import lividGif from "./assets/faces/Animation4-dither.gif";

export interface FaceAnimation {
    name: string;
    gif: string;
}

export const FACE_ANIMATIONS: Record<AggressionLevel, FaceAnimation> = {
    1: { name: "Neutral", gif: neutralGif },
    2: { name: "Angry",   gif: angryGif },
    3: { name: "Furious", gif: furiousGif },
    4: { name: "Livid",   gif: lividGif },
};

/** 0 for the calmest level … 1 for the most aggressive; scales glitches and the sound wave. */
export function aggressionIntensity(level: AggressionLevel): number {
    return (level - 1) / 3;
}
