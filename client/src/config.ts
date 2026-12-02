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
