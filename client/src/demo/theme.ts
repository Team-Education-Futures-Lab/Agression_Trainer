// =============================================================================
// Theme — colours, font and global CSS for the console-style demo UI.
//
// All values are taken from the Figma prototype (Aggression-Training-App,
// "Ver 2" screens). The whole UI is drawn on a fixed 1440×1024 stage (see
// Stage.tsx) so coordinates below are Figma pixels.
// =============================================================================

export const STAGE_W = 1440;
export const STAGE_H = 1024;

export const C = {
    bg:          "#0d0d0f",
    cream:       "#eeeecc",
    cream90:     "rgba(238,238,204,0.9)",
    cream80:     "rgba(238,238,204,0.8)",
    cream70:     "rgba(238,238,204,0.7)",
    cream60:     "rgba(238,238,204,0.6)",
    white:       "#ffffff",
    white80:     "rgba(238,238,238,0.8)",
    white60:     "rgba(238,238,238,0.6)",
    white40:     "rgba(238,238,238,0.4)",
    white27:     "rgba(238,238,238,0.27)",
    white20:     "rgba(238,238,238,0.2)",
    white13:     "rgba(238,238,238,0.13)",
    gridStrong:  "rgba(238,238,238,0.3)",
    grid:        "rgba(238,238,238,0.11)",
    gridFaint:   "rgba(238,238,238,0.08)",
    footerLine:  "rgba(238,238,236,0.8)",
    red:         "#7b191a",            // "Channel marker" accents
    redBrand:    "rgba(123,25,26,0.8)",
    maroon:      "#690f23",            // card accent line
    sysRed:      "rgba(230,103,96,0.9)",
    // Results chart segment colours, darkest (score 1) → lightest (score 10)
    seg1:        "#4e0005",
    seg2:        "#7b191a",
    seg3:        "#b43536",
    seg4:        "#c9ba89",
    /** Grades 9–10: a brighter cream in the same colour family as 7–8. */
    seg5:        "#ecdfa8",
} as const;

export const FONT = "'Share Tech Mono', ui-monospace, monospace";

let injected = false;

/** Load the Share Tech Mono font and the shared keyframes once per page. */
export function injectGlobalStyles(): void {
    if (injected || typeof document === "undefined") return;
    injected = true;

    const pre1 = document.createElement("link");
    pre1.rel = "preconnect";
    pre1.href = "https://fonts.googleapis.com";
    const pre2 = document.createElement("link");
    pre2.rel = "preconnect";
    pre2.href = "https://fonts.gstatic.com";
    pre2.crossOrigin = "";
    const font = document.createElement("link");
    font.rel = "stylesheet";
    font.href = "https://fonts.googleapis.com/css2?family=Share+Tech+Mono&display=swap";
    document.head.append(pre1, pre2, font);

    const style = document.createElement("style");
    style.textContent = `
        @keyframes at-blink { 50% { opacity: 0; } }
        .at-btn { cursor: pointer; transition: outline-color 120ms, opacity 120ms; outline: 2px solid transparent; outline-offset: 3px; }
        /* Hover: a 2 px outline in the full border colour (#EEEECC), thicker and brighter than
           the old 1 px at 80 % so it is easy to notice; the background never changes. */
        .at-btn:hover:not(:disabled) { outline-color: #eeeecc; }
        .at-btn:disabled { cursor: not-allowed; opacity: 0.35; }
        .at-scroll { scrollbar-width: thin; scrollbar-color: rgba(238,238,204,0.4) transparent; }
        .at-scroll::-webkit-scrollbar { width: 6px; }
        .at-scroll::-webkit-scrollbar-thumb { background: rgba(238,238,204,0.4); }

        /* ── CRT look (approved; see Crt.tsx) ───────────────────────────────── */
        /* Phosphor glow: every text gets a soft halo in its own colour. */
        .at-crt * { text-shadow: 0 0 6px color-mix(in srgb, currentColor 45%, transparent); }
        /* Red channel markers pulse like status lights: up to a bright red with a glow
           (made more noticeable, user request), down to the normal dark red. */
        .at-pulse { animation: at-pulse 2.2s ease-in-out infinite; }
        @keyframes at-pulse {
            0%, 100% { background-color: #ff2b1c; box-shadow: 0 0 10px 1px rgba(255,43,28,0.75); }
            50%      { background-color: #7b191a; box-shadow: 0 0 0 rgba(255,43,28,0); }
        }
        /* Faint, irregular brightness flicker of the whole tube. */
        @keyframes at-flicker-tube {
            0%, 100% { opacity: 0; } 7% { opacity: 0.6; } 9% { opacity: 0.1; } 31% { opacity: 0.35; }
            33% { opacity: 0; } 58% { opacity: 0.5; } 61% { opacity: 0.15; } 83% { opacity: 0.45; }
        }
        /* Slow bright band rolling down the screen (old CRT refresh). */
        @keyframes at-roll { from { transform: translateY(-160px); } to { transform: translateY(1184px); } }
        /* Telemetry: small HUD blocks flicker slightly. */
        .at-flicker { animation: at-flicker 3.2s steps(1, end) infinite; }
        @keyframes at-flicker {
            0%, 100% { opacity: 1; } 12% { opacity: 0.55; } 14% { opacity: 1; } 47% { opacity: 0.8; }
            49% { opacity: 1; } 71% { opacity: 0.4; } 72% { opacity: 1; }
        }
        /* Page switch: the old page collapses to a bright line, the new one expands from it. */
        @keyframes at-crt-off {
            0%   { transform: scale(1, 1);     filter: brightness(1); }
            70%  { transform: scale(1, 0.006); filter: brightness(2.2); }
            100% { transform: scale(0, 0.006); filter: brightness(3); }
        }
        @keyframes at-crt-on {
            0%   { transform: scale(0, 0.006); filter: brightness(3); }
            30%  { transform: scale(1, 0.006); filter: brightness(2.4); }
            100% { transform: scale(1, 1);     filter: brightness(1); }
        }
        @keyframes at-crt-line-off { 0% { opacity: 0; transform: scaleX(1); } 60% { opacity: 1; transform: scaleX(1); } 100% { opacity: 1; transform: scaleX(0); } }
        @keyframes at-crt-line-on  { 0% { opacity: 1; transform: scaleX(0); } 30% { opacity: 1; transform: scaleX(1); } 100% { opacity: 0; transform: scaleX(1); } }
        /* Loading screen radar (LoadingFrame.tsx): rotation and fading blips. */
        @keyframes at-spin { to { transform: rotate(360deg); } }
        @keyframes at-blip { 0% { opacity: 1; transform: scale(1.6); } 25% { transform: scale(1); } 100% { opacity: 0; transform: scale(1); } }
        /* Replay (REW) key: the red pixel glyph glows brighter on hover. */
        .at-rew .at-rew-glyph { filter: drop-shadow(0 0 4px rgba(255,43,28,0.75)); transition: filter 120ms; }
        .at-rew:hover:not(:disabled) .at-rew-glyph { filter: drop-shadow(0 0 7px rgba(255,43,28,1)) brightness(1.35); }
        /* Cream version (the live replay icon, R4 raster): cream phosphor glow. */
        .at-rew .at-rew-glyph-cream { filter: drop-shadow(0 0 5px rgba(238,238,204,0.55)); transition: filter 120ms; }
        .at-rew:hover:not(:disabled) .at-rew-glyph-cream { filter: drop-shadow(0 0 8px rgba(238,238,204,0.9)) brightness(1.15); }
        /* Replay icon variants (variants/RewindIcons.tsx): reels and loop turn backwards,
           faster on hover; the scrub playhead keeps sliding back to the start. */
        .at-reel { animation: at-spin 5s linear infinite reverse; }
        .at-rew:hover .at-reel { animation-duration: 0.9s; }
        .at-loop { animation: at-spin 9s linear infinite reverse; }
        .at-rew:hover .at-loop { animation-duration: 1.6s; }
        .at-scrub { animation: at-scrub 2.6s cubic-bezier(.6,0,.4,1) infinite; }
        .at-rew:hover .at-scrub { animation-duration: 1.1s; }
        @keyframes at-scrub { 0% { transform: translateX(112px); } 75%, 100% { transform: translateX(21px); } }
        /* Loading variants (variants/): portrait scan line, pulsing lock core. */
        @keyframes at-scan { from { top: 0%; } to { top: 100%; } }
        @keyframes at-lockpulse { 0%, 100% { opacity: 1; } 50% { opacity: 0.35; } }
        /* Intake page (IntroScreen.tsx): the thumb comes down on the fingerprint slot (light
           gathers under it), a flash at contact, and the print's ink spreads from the centre. */
        @keyframes at-thumb {
            0%   { opacity: 0;   transform: scale(1.7); }
            40%  { opacity: 1;   transform: scale(1.02); }
            52%  { opacity: 1;   transform: scale(0.95); }
            64%  { opacity: 0.7; transform: scale(1); }
            100% { opacity: 0;   transform: scale(1.3); }
        }
        @keyframes at-ink {
            0%, 46% { opacity: 0;    -webkit-mask-size: 10% 10%;   mask-size: 10% 10%;   filter: blur(3px) brightness(2.2); transform: scale(1.06); }
            58%     { opacity: 1;    -webkit-mask-size: 120% 120%; mask-size: 120% 120%; filter: blur(1px) brightness(1.8); transform: scale(1.01); }
            100%    { opacity: 0.85; -webkit-mask-size: 260% 260%; mask-size: 260% 260%; filter: blur(0) brightness(1);     transform: scale(1); }
        }
        @keyframes at-press-flash { 0%, 44% { opacity: 0; } 50% { opacity: 0.45; } 100% { opacity: 0; } }
        /* Results: a grade block "powers on" with a short bright flash. */
        @keyframes at-block-in {
            0%   { opacity: 0; filter: brightness(1); }
            35%  { opacity: 1; filter: brightness(2.2); }
            100% { opacity: 1; filter: brightness(1); }
        }
    `;
    document.head.appendChild(style);
}
