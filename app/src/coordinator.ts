import type {
    AnalysisWindow,
    AudioChunk,
    BehaviourResult,
    ClipMetadata,
    ServerMessage,
    VideoFrame,
} from "@ar-training/shared";
import type { CoordinatorConfig } from "./types.js";
import { ServiceRouter } from "./service-router.js";
import { ClipSession, defaultWsFactory, type WsFactory } from "./clip-session.js";

export type SendFn = (message: ServerMessage) => void;

// How long flushSession waits for the ClipSession to resolve before proceeding
// with whatever has accumulated.
const CLIP_RESOLVE_TIMEOUT_MS = 5_000;

// ─── Debug payload ────────────────────────────────────────────────────────────

/**
 * The debug payload returned by the Evaluation container when the request
 * carries X-Debug: true (admin sessions only). Stored in session state and
 * exposed via getLastDebug() for ClipController to include in debug_eval messages.
 */
export interface EvalDebugPayload {
    analyser_id: string;
    stages:      unknown;
}

// ─── Per-session state ────────────────────────────────────────────────────────

interface SessionState {
    clipSession:    ClipSession;
    clip:           ClipMetadata;
    sendFn:         SendFn;
    sequence:       number;
    lastResult:     BehaviourResult | null;
    lastTranscript: string | null;
    lastDebug:      EvalDebugPayload | null;
    /** ISO 639-1 language code for this session, forwarded to ClipSession. */
    language:       string;
}

// ─── Coordinator ──────────────────────────────────────────────────────────────

export class Coordinator {
    private readonly evalRouter:   ServiceRouter;
    private readonly transRouter:  ServiceRouter;
    private readonly sessions:     Map<string, SessionState> = new Map();
    private readonly authHeader:   string;
    private readonly wsFactory:    WsFactory;
    private readonly frameStride:  number;

    constructor(
        config:    CoordinatorConfig,
        wsFactory: WsFactory = defaultWsFactory,
    ) {
        this.evalRouter  = new ServiceRouter(config.evaluationUrls);
        this.transRouter = new ServiceRouter(config.transcriptionUrls);
        this.authHeader  = `Bearer ${config.internalApiKey}`;
        this.wsFactory   = wsFactory;
        this.frameStride = config.frameStride;
    }

    // ── Public API ────────────────────────────────────────────────────────────

    /**
     * Registers a new session and opens the first ClipSession to the
     * Transcription service.
     *
     * language is the scenario's ISO 639-1 code. It is forwarded to the Transcription
     * container via the WebSocket URL query parameter so Whisper uses the
     * correct language for this session.
     */
    registerSession(
        sessionId: string,
        clip:      ClipMetadata,
        sendFn:    SendFn,
        language:  string = "",
    ): void {
        const sequence    = 1;
        const clipSession = this.makeClipSession(sessionId, clip, sequence, sendFn, language);
        this.sessions.set(sessionId, {
            clipSession,
            clip,
            sendFn,
            sequence,
            lastResult:     null,
            lastTranscript: null,
            lastDebug:      null,
            language,
        });
    }

    deregisterSession(sessionId: string): void {
        const state = this.sessions.get(sessionId);
        if (state) {
            state.clipSession.close();
            this.sessions.delete(sessionId);
        }
        this.evalRouter.releaseSession(sessionId);
        this.transRouter.releaseSession(sessionId);
    }

    onFrame(sessionId: string, frame: VideoFrame): void {
        this.sessions.get(sessionId)?.clipSession.onFrame(frame);
    }

    onAudio(sessionId: string, chunk: AudioChunk): void {
        this.sessions.get(sessionId)?.clipSession.onAudio(sessionId, chunk);
    }

    /**
     * The trainee starts (or restarts) recording: drops everything captured for
     * the current clip by opening a fresh ClipSession. Its new connection starts
     * with clean transcription state, so no reset request is needed.
     */
    startResponse(sessionId: string): void {
        const state = this.sessions.get(sessionId);
        if (!state) return;
        state.clipSession.close();
        state.clipSession = this.makeClipSession(
            sessionId, state.clip, state.sequence, state.sendFn, state.language,
        );
    }

    /**
     * The trainee stopped recording. Finalising now rather than on clip_ended
     * matters: Transcription drops a connection that is silent for 30 s, which
     * would lose the answer of a trainee who reviews it for longer than that.
     */
    endResponse(sessionId: string): void {
        this.sessions.get(sessionId)?.clipSession.flush();
    }

    /**
     * Flushes the current ClipSession, dispatches the AnalysisWindow to the
     * Evaluation container, and stores the result.
     *
     * When isAdmin is true the request carries X-Debug: true and the Evaluation
     * container includes a debug field in its response. The debug payload is
     * stored in session state and exposed via getLastDebug(). Non-admin sessions
     * never send the header — the Evaluation container bears no overhead of
     * assembling debug output for sessions that will not use it.
     */
    async flushSession(sessionId: string, isAdmin: boolean = false): Promise<void> {
        const state = this.sessions.get(sessionId);
        if (!state) return;

        // Drop the previous clip's outcome up front. If this clip's window never
        // resolves (CLIP_RESOLVE_TIMEOUT_MS) or evaluation fails, callers must
        // see "no result" rather than silently reusing the last clip's score.
        state.lastResult = null;
        state.lastDebug  = null;

        state.clipSession.flush();

        const timeout = new Promise<null>(res =>
            setTimeout(() => res(null), CLIP_RESOLVE_TIMEOUT_MS),
        );

        const window = await Promise.race([state.clipSession, timeout]);
        if (window === null) return;

        await this.dispatchWindow(sessionId, state, window, isAdmin);
    }

    /**
     * Swaps in a fresh ClipSession for the next clip and resets the per-session
     * buffers in the Evaluation and Transcription containers.
     *
     * The in-process swap and both reset requests happen synchronously, before
     * the returned promise is handed back; the promise only settles once the
     * containers have answered. Callers that do not need to block on the
     * network round-trip (e.g. to send clip_selected sooner) can therefore start
     * the reset, do other work, and await the promise afterwards.
     */
    async resetSession(sessionId: string, nextClip: ClipMetadata | null): Promise<void> {
        const state = this.sessions.get(sessionId);
        if (!state) return;

        state.clipSession.close();
        state.lastTranscript = null;
        state.sequence++;

        if (nextClip !== null) {
            state.clip        = nextClip;
            state.clipSession = this.makeClipSession(
                sessionId,
                nextClip,
                state.sequence,
                state.sendFn,
                state.language,
            );
        }

        await Promise.allSettled([
            fetch(`${this.evalRouter.getUrl(sessionId)}/evaluate/reset/${sessionId}`, {
                method:  "POST",
                headers: { "Authorization": this.authHeader },
            }),
            fetch(`${this.transRouter.getUrl(sessionId)}/transcription/reset/${sessionId}`, {
                method:  "POST",
                headers: { "Authorization": this.authHeader },
            }),
        ]);
    }

    getLastResult(sessionId: string): BehaviourResult | null {
        return this.sessions.get(sessionId)?.lastResult ?? null;
    }

    getLastTranscript(sessionId: string): string | null {
        return this.sessions.get(sessionId)?.lastTranscript ?? null;
    }

    /**
     * Returns the debug payload from the most recent evaluation dispatch for
     * this session, or null if the session is not admin, no evaluation has run,
     * or the evaluation fell back to neutral.
     */
    getLastDebug(sessionId: string): EvalDebugPayload | null {
        return this.sessions.get(sessionId)?.lastDebug ?? null;
    }

    // ── Internal ──────────────────────────────────────────────────────────────

    private makeClipSession(
        sessionId: string,
        clip:      ClipMetadata,
        sequence:  number,
        sendFn:    SendFn,
        language:  string,
    ): ClipSession {
        return new ClipSession(
            sessionId,
            clip,
            this.transRouter.getUrl(sessionId),
            this.authHeader,
            this.wsFactory,
            sequence,
            (sid, transcript, partial) => sendFn({
                type:           "session_update",
                session_id:     sid,
                transcript,
                partial,
                queue_position: null,
            }),
            language,
            this.frameStride,
            (sid, event, t) => sendFn({
                type:       "speech_activity",
                session_id: sid,
                event,
                t,
            }),
        );
    }

    private async dispatchWindow(
        sessionId: string,
        state:     SessionState,
        window:    AnalysisWindow,
        isAdmin:   boolean,
    ): Promise<void> {
        state.lastTranscript = window.transcript || null;
        state.lastDebug      = null;

        const headers: Record<string, string> = {
            "Content-Type":  "application/json",
            "Authorization": this.authHeader,
        };
        if (isAdmin) {
            headers["X-Debug"] = "true";
        }

        try {
            const res = await fetch(`${this.evalRouter.getUrl(sessionId)}/evaluate/analyse`, {
                method: "POST",
                headers,
                body:   JSON.stringify(window),
            });

            if (!res.ok) return;

            const body = await res.json() as BehaviourResult & {
                debug?: { analyser_id: string; stages: unknown };
            };

            // Separate the debug field (admin only) from the BehaviourResult.
            // The debug field is not part of BehaviourResult — strip it before storing.
            const { debug, ...result } = body;
            state.lastResult = result as BehaviourResult;

            if (isAdmin && debug) {
                state.lastDebug = {
                    analyser_id: debug.analyser_id,
                    stages:      debug.stages,
                };
            }

        } catch {}
    }
}