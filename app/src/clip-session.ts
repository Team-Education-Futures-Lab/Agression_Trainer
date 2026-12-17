import { WebSocket } from "ws";
import type { VideoFrame, AudioChunk, AnalysisWindow, ClipMetadata, MfccMatrix, WordTiming } from "@ar-training/shared";

// ─── Types ────────────────────────────────────────────────────────────────────

interface TranscriptMessage {
    type:       "transcript";
    session_id: string;
    text:       string;
    window_seq: number;
    is_final:   boolean;
    /**
     * True for a provisional hypothesis of the utterance still in progress.
     * `text` then replaces any earlier partial; it is never committed.
     */
    is_partial?:   boolean;
    utterance_id?: number;
    confidence: number;
    /** Session-level word timings (seconds from clip start). Empty array from stub pool and partials. */
    words:      WordTiming[];
}

export type SpeechEventName = "speech_start" | "utterance_end" | "end_of_turn";

interface SpeechEventMessage {
    type:       "speech_event";
    session_id: string;
    event:      SpeechEventName;
    /** Seconds since clip start. */
    t:          number;
}

/**
 * Factory that produces a WebSocket instance. Injected so tests can supply a
 * mock without stubbing globals. In production, pass `defaultWsFactory`.
 */
export type WsFactory = (
    url:  string,
    opts: { headers: Record<string, string> },
) => WebSocket;

export const defaultWsFactory: WsFactory = (url, opts) => new WebSocket(url, opts);

/**
 * Called whenever a transcript segment arrives from the Transcription service.
 * Receives the session ID, the full accumulated committed transcript for the
 * clip so far, and the provisional text of the utterance in progress ("" if none).
 */
export type TranscriptUpdateCallback = (sessionId: string, transcript: string, partial: string) => void;

/** Called for every voice-activity event from the Transcription service. */
export type SpeechEventCallback = (sessionId: string, event: SpeechEventName, t: number) => void;

// Maximum frames buffered per clip. Matches MAX_FRAMES_PER_CLIP in main.ts.
const MAX_FRAMES = 3_600;

// Maximum audio chunks queued while the Transcription WebSocket is connecting
// (~2 minutes of 250 ms chunks).
const MAX_AUDIO_QUEUE = 480;


//
// Owns the full lifecycle of one clip's relationship with the Transcription
// service. Opens a WebSocket on construction, accumulates frames, MFCCs,
// transcript segments, and word timings, and resolves as a thenable once the
// Transcription service emits a final transcript segment (triggered by flush()).
//
// The Coordinator creates one ClipSession per clip, feeds it data, calls
// flush() on ClipEnded, then awaits the resolved AnalysisWindow.
//
// Responsibilities:
//   - WebSocket connection to the Transcription container
//   - Audio forwarding (with queue-while-connecting behaviour)
//   - Frame and MFCC buffering
//   - Transcript and word timing accumulation (committed utterances only;
//     provisional partials are relayed for live feedback but never committed)
//   - Relaying voice-activity events (speech_start / utterance_end / end_of_turn)
//   - Resolving with a complete AnalysisWindow on is_final
//
// Does NOT know about: evaluation, feedback, session lifecycle, routing.
// ─────────────────────────────────────────────────────────────────────────────

export class ClipSession {
    private readonly frames:      VideoFrame[] = [];
    private readonly mfccs:       MfccMatrix[] = [];
    private readonly audioQueue:  string[]     = [];
    private transcript            = "";
    private partial               = "";
    private partialUtteranceId    = 0;
    private lastCommittedId       = 0;
    private readonly words:       WordTiming[] = [];
    private flushed               = false;
    private finalReceived         = false;

    private readonly ws:          WebSocket;
    private readonly promise:     Promise<AnalysisWindow>;
    private resolve!:             (window: AnalysisWindow) => void;

    private readonly sessionId:          string;
    private readonly clip:               ClipMetadata;
    private readonly transcriptionUrl:   string;
    private readonly authHeader:         string;
    private readonly sequence:           number = 1;
    private readonly onTranscriptUpdate: TranscriptUpdateCallback | undefined;
    private readonly onSpeechEvent:      SpeechEventCallback | undefined;
    private readonly frameStride:        number;
    private readonly language:           string;
    private framesReceived               = 0;
    private audioSeconds                 = 0;

    constructor(
        sessionId:           string,
        clip:                ClipMetadata,
        transcriptionUrl:    string,
        authHeader:          string,
        wsFactory:           WsFactory,
        sequence:            number = 1,
        onTranscriptUpdate?: TranscriptUpdateCallback,
        /** ISO 639-1 language code for this session, e.g. "nl" or "en". */
        language:            string = "",
        /** Keep only every Nth received frame (1 = keep all). */
        frameStride:         number = 1,
        onSpeechEvent?:      SpeechEventCallback,
    ) {
        this.sessionId          = sessionId;
        this.clip               = clip;
        this.transcriptionUrl   = transcriptionUrl;
        this.authHeader         = authHeader;
        this.sequence           = sequence;
        this.onTranscriptUpdate = onTranscriptUpdate;
        this.onSpeechEvent      = onSpeechEvent;
        this.frameStride        = Math.max(1, Math.floor(frameStride));
        this.language           = language;

        this.promise = new Promise(res => { this.resolve = res; });

        const baseUrl = transcriptionUrl
            .replace(/^http:\/\//, "ws://")
            .replace(/^https:\/\//, "wss://")
            .replace(/\/+$/, "");

        const langParam = language ? `?language=${encodeURIComponent(language)}` : "";
        const wsUrl     = `${baseUrl}/ws/${sessionId}${langParam}`;

        this.ws = wsFactory(wsUrl, {
            headers: { "Authorization": authHeader },
        });

        this.ws.on("open", () => {
            for (const payload of this.audioQueue) {
                this.ws.send(payload);
            }
            this.audioQueue.length = 0;
        });

        this.ws.on("message", (raw: Buffer) => {
            try {
                const msg = JSON.parse(raw.toString()) as TranscriptMessage | SpeechEventMessage;

                if (msg.type === "speech_event") {
                    this.onSpeechEvent?.(this.sessionId, msg.event, msg.t);
                    return;
                }
                if (msg.type !== "transcript") return;

                const uid = msg.utterance_id ?? 0;

                if (msg.is_partial) {
                    // Provisional text for the utterance in progress — shown,
                    // never committed. A late partial for an utterance that has
                    // already been committed is ignored.
                    if (this.finalReceived || uid <= this.lastCommittedId) return;
                    this.partial            = msg.text;
                    this.partialUtteranceId = uid;
                    this.onTranscriptUpdate?.(this.sessionId, this.transcript, this.partial);
                    return;
                }

                // Committed text supersedes the partial of the same utterance.
                this.lastCommittedId = Math.max(this.lastCommittedId, uid);
                if (msg.is_final || this.partialUtteranceId <= this.lastCommittedId) {
                    this.partial = "";
                }

                if (msg.text) {
                    this.transcript = this.transcript
                        ? `${this.transcript} ${msg.text}`
                        : msg.text;
                }

                // Accumulate word timings. The Transcription container emits
                // session-level times (seconds from clip start), so we simply
                // append them without further conversion.
                if (msg.words?.length) {
                    for (const w of msg.words) {
                        this.words.push(w);
                    }
                }

                this.onTranscriptUpdate?.(this.sessionId, this.transcript, this.partial);

                if (msg.is_final) {
                    this.finalReceived = true;
                    if (this.flushed) this.resolveWindow();
                }
            } catch {
                // Malformed message — skip
            }
        });

        this.ws.on("error", () => {
            // Non-fatal — transcription loss does not end the session.
        });

        this.ws.on("close", () => { /* no-op */ });
    }

    // ── Thenable protocol ─────────────────────────────────────────────────────

    then<TResult1 = AnalysisWindow, TResult2 = never>(
        onFulfilled?: ((value: AnalysisWindow) => TResult1 | PromiseLike<TResult1>) | null,
        onRejected?:  ((reason: unknown)       => TResult2 | PromiseLike<TResult2>) | null,
    ): Promise<TResult1 | TResult2> {
        return this.promise.then(onFulfilled, onRejected);
    }

    // ── Data ingestion ────────────────────────────────────────────────────────

    onFrame(frame: VideoFrame): void {
        // Thin the stream by arrival order (not frame_id): frames dropped by the
        // per-second rate limit would otherwise leave holes in the sampling.
        const keep = this.framesReceived % this.frameStride === 0;
        this.framesReceived++;
        if (!keep) return;

        if (this.frames.length < MAX_FRAMES) {
            this.frames.push(frame);
        }
    }

    onAudio(sessionId: string, chunk: AudioChunk): void {
        if (this.flushed) return; // the response is over; its transcript is being finalised

        const sanitised = chunk.session_id === sessionId
            ? chunk
            : { ...chunk, session_id: sessionId };

        const payload = JSON.stringify(sanitised);
        if (this.ws.readyState === WebSocket.OPEN) {
            this.ws.send(payload);
        } else if (this.ws.readyState === WebSocket.CONNECTING) {
            if (this.audioQueue.length < MAX_AUDIO_QUEUE) {
                this.audioQueue.push(payload);
            }
        }
        this.mfccs.push(chunk.mfccs);
        // base64 → bytes → 16-bit samples → seconds
        this.audioSeconds += Buffer.byteLength(chunk.pcm, "base64") / 2 / chunk.sample_rate;
    }

    // ── Response end ──────────────────────────────────────────────────────────

    /**
     * Ends the response and asks for the final transcript. Called when the
     * trainee stops recording and again on clip_ended; only the first call counts.
     */
    flush(): void {
        if (this.flushed) return;
        this.flushed = true;

        if (this.finalReceived) {
            this.resolveWindow();
        }

        fetch(`${this.transcriptionUrl}/transcription/finalise/${this.sessionId}`, {
            method:  "POST",
            headers: { "Authorization": this.authHeader },
        }).catch(() => { /* non-fatal */ });
    }

    // ── Cleanup ───────────────────────────────────────────────────────────────

    close(): void {
        this.ws.terminate();
        this.audioQueue.length = 0;
    }

    // ── Internal ──────────────────────────────────────────────────────────────

    private resolveWindow(): void {
        this.resolve({
            window_id:     `${this.sessionId}:${this.sequence}`,
            session_id:    this.sessionId,
            frames:        this.frames,
            mfccs:         this.mfccs.flat(1),
            transcript:    this.transcript,
            response_duration_seconds: this.audioSeconds,
            language:      this.language,
            words:         this.words,
            clip_metadata: this.clip,
        });
    }
}