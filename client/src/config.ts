// =============================================================================
// Shared client config — App container endpoints
//
// VITE_APP_HTTP_URL / VITE_APP_WS_URL are Vite build-time args (see README).
// They are baked into the bundle; setting them as runtime env vars has no effect.
// =============================================================================

/** HTTP base URL of the App container, without trailing slash. */
export const APP_HTTP_URL = (
    import.meta.env["VITE_APP_HTTP_URL"] as string | undefined
    ?? "http://localhost:3001"
).replace(/\/$/, "");

// Derive the WebSocket base from the HTTP base so only one build arg is needed.
// If VITE_APP_WS_URL is explicitly set it takes precedence; otherwise the
// scheme is swapped mechanically: https:// → wss://, http:// → ws://.
// This means VITE_APP_WS_URL never needs to be set in Dokploy Build Args —
// setting VITE_APP_HTTP_URL alone is sufficient.
export const APP_WS_URL = import.meta.env["VITE_APP_WS_URL"] as string | undefined
    ?? APP_HTTP_URL.replace(/^https:\/\//, "wss://").replace(/^http:\/\//, "ws://");

/**
 * End the respond phase automatically once the student has spoken and then
 * stayed silent for TURN_SILENCE_MS (a Transcription-service setting, default
 * 3 s). Build-time arg VITE_END_ON_SILENCE; set to "false" or "0" to disable,
 * so only the countdown timer and the "Klaar" button end the phase.
 * NOT USED YET by the current demo, where only Submit ends a response.
 */
export const END_RESPONSE_ON_SILENCE = !["false", "0", "off"].includes(
    String(import.meta.env["VITE_END_ON_SILENCE"] ?? "true").toLowerCase(),
);

/** Full URL of a clip's voice audio (`audio_url` is relative to the App container). */
export function clipAudioUrl(audioUrl: string | null): string | null {
    return audioUrl === null ? null : new URL(audioUrl, `${APP_HTTP_URL}/`).href;
}
