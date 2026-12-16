import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { Coordinator } from "../src/coordinator.js";
import type { VideoFrame, AudioChunk, ClipMetadata, BehaviourResult } from "@ar-training/shared";
import type { CoordinatorConfig } from "../src/types.js";
import { EventEmitter } from "events";

// ─── Mock WebSocket ───────────────────────────────────────────────────────────

class MockWebSocket extends EventEmitter {
    readyState      = 0; // CONNECTING
    readonly sent:  string[] = [];
    terminate       = vi.fn(() => { this.readyState = 3; });
    send(data: string) { this.sent.push(data); }
    open()  { this.readyState = 1; this.emit("open"); }
    close() { this.readyState = 3; this.emit("close"); }
}

function emitTranscript(ws: MockWebSocket, text: string, isFinal: boolean) {
    ws.emit("message", Buffer.from(JSON.stringify({
        type:       "transcript",
        session_id: "s1",
        text,
        window_seq: 1,
        is_final:   isFinal,
        confidence: 0.95,
    })));
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

const EVALUATION_URL    = "http://evaluation:8001";
const TRANSCRIPTION_URL = "http://transcription:8003";

function makeConfig(): CoordinatorConfig {
    return {
        evaluationUrls:    [EVALUATION_URL],
        transcriptionUrls: [TRANSCRIPTION_URL],
        internalApiKey:    "test-key",
        frameStride:       1,
    };
}

function makeFrame(sessionId: string, frameId: number): VideoFrame {
    return {
        type:           "video_frame",
        session_id:     sessionId,
        frame_id:       frameId,
        timestamp:      frameId * 0.033,
        face_landmarks: [],
        left_hand:      [],
        right_hand:     [],
    };
}

function makeChunk(sessionId: string, chunkId: number): AudioChunk {
    return {
        type:        "audio_chunk",
        session_id:  sessionId,
        chunk_id:    chunkId,
        timestamp:   chunkId * 0.5,
        pcm:         "",
        sample_rate: 16_000,
        mfccs:       [[0.1, 0.2]],
    };
}

function makeClip(clipId: string): ClipMetadata {
    return {
        clip_id:                  clipId,
        scenario_id:              "scenario_01",
        audio_url:                `audio/${clipId}`,
        aggression_level:         2,
        transcript:               "Test transcript",
        translation:               null,
        clip_duration_seconds:    10.0,
        notable_features:         [],
        scoring_mode:             "rubric",
        de_escalation_rubric:     [],
        escalation_rubric:        [],
        critical_failures:        [],
        score_range:              { min: -1.0, max: 1.0 },
        clip_learning_objectives: [],
        ideal_response:           null,
        response_warnings:        [],
        branch_conditions:        [{ min_score: -1.0, max_score: 1.01, next_clip: null }],
    };
}

function makeBehaviourResult(sessionId: string, windowId: string, score: number): BehaviourResult {
    return {
        window_id:        windowId,
        session_id:       sessionId,
        escalation_score: score,
        dominant_emotion: "neutral",
        confidence:       1.0,
        signal_summary: {
            vocal_tension:      0.5,
            speech_pace:        3.2,
            gesture_activity:   0.3,
            open_gesture_ratio: 0.6,
            head_nod_frequency: 0.4,
            facing_ratio:       0.8,
            silence_ratio:      0.2,
            lexical_markers:    [],
            response_tone:      "neutral",
            notable_signals:    [],
        },
    };
}

function mockFetchSuccess(result: BehaviourResult, debug?: { analyser_id: string; stages: unknown }): void {
    const body = debug ? { ...result, debug } : result;
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({
        ok:   true,
        json: () => Promise.resolve(body),
    }));
}

function mockFetchFailure(): void {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false, status: 500 }));
}

function makeCoord(ws: MockWebSocket) {
    const factory = vi.fn().mockReturnValue(ws);
    const coord   = new Coordinator(makeConfig(), factory);
    return { coord, factory };
}

// ─── Suite ────────────────────────────────────────────────────────────────────

describe("Coordinator", () => {

    beforeEach(() => {
        vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false, status: 500 }));
    });

    afterEach(() => {
        vi.unstubAllGlobals();
    });

    // ── Response recording ────────────────────────────────────────────────────

    describe("response recording", () => {
        /** One second of silence: 16 000 samples of 16 bits. */
        const second = (id: number) => ({ ...makeChunk("s1", id), pcm: Buffer.alloc(32_000).toString("base64") });

        it("evaluates only the last take, with its own length and the scenario language", async () => {
            const sockets: MockWebSocket[] = [];
            const factory = vi.fn(() => { const ws = new MockWebSocket(); ws.open(); sockets.push(ws); return ws as never; });
            const coord = new Coordinator(makeConfig(), factory);
            mockFetchSuccess(makeBehaviourResult("s1", "s1:1", 0));

            coord.registerSession("s1", makeClip("clip_01"), vi.fn(), "en");
            for (let i = 0; i < 5; i++) coord.onAudio("s1", second(i));  // the actor speaking
            coord.onFrame("s1", makeFrame("s1", 0));
            emitTranscript(sockets[0]!, "stem van de acteur", false);

            coord.startResponse("s1");
            coord.onAudio("s1", second(0));                              // first take
            coord.startResponse("s1");
            expect(sockets.map(ws => ws.readyState)).toEqual([3, 3, 1]);
            coord.onAudio("s1", second(0));
            coord.onAudio("s1", second(1));
            coord.onFrame("s1", makeFrame("s1", 7));

            coord.endResponse("s1");
            emitTranscript(sockets[2]!, "I understand", true);
            coord.onAudio("s1", second(2));                              // after STOP: ignored
            await coord.flushSession("s1");

            const calls = vi.mocked(fetch).mock.calls;
            const body  = JSON.parse(calls.find(c => String(c[0]).endsWith("/evaluate/analyse"))![1]!.body as string);
            expect(body).toMatchObject({ transcript: "I understand", response_duration_seconds: 2, language: "en" });
            expect(body.frames.map((f: VideoFrame) => f.frame_id)).toEqual([7]);
            expect(body.mfccs).toHaveLength(2);
            expect(calls.filter(c => String(c[0]).includes("/finalise/"))).toHaveLength(1);
        });
    });

    // ── Session registration ──────────────────────────────────────────────────

    describe("session registration", () => {
        it("creates a ClipSession (opens a WebSocket) on register", () => {
            const ws = new MockWebSocket();
            const { coord, factory } = makeCoord(ws);

            coord.registerSession("s1", makeClip("clip_01"), vi.fn(), "nl");

            expect(factory).toHaveBeenCalledOnce();
        });

        it("closes the ClipSession WebSocket on deregister", () => {
            const ws = new MockWebSocket();
            const { coord } = makeCoord(ws);

            coord.registerSession("s1", makeClip("clip_01"), vi.fn(), "nl");
            coord.deregisterSession("s1");

            expect(ws.terminate).toHaveBeenCalled();
        });

        it("frames received for an unregistered session are ignored", () => {
            const ws = new MockWebSocket();
            const { coord } = makeCoord(ws);

            expect(() => coord.onFrame("unknown", makeFrame("unknown", 1))).not.toThrow();
        });

        it("passes language as a query param in the WebSocket URL", () => {
            const ws = new MockWebSocket();
            const { coord, factory } = makeCoord(ws);

            coord.registerSession("s1", makeClip("clip_01"), vi.fn(), "en");

            const [url] = factory.mock.calls[0];
            expect(url).toContain("?language=en");
        });

        it("omits the language query param when language is empty", () => {
            const ws = new MockWebSocket();
            const { coord, factory } = makeCoord(ws);

            coord.registerSession("s1", makeClip("clip_01"), vi.fn(), "");

            const [url] = factory.mock.calls[0];
            expect(url).not.toContain("language");
        });
    });

    // ── Live transcript relay ─────────────────────────────────────────────────

    describe("live transcript relay", () => {
        function emit(ws: MockWebSocket, msg: Record<string, unknown>) {
            ws.emit("message", Buffer.from(JSON.stringify({
                session_id: "s1", window_seq: 1, confidence: 0.9, words: [], ...msg,
            })));
        }

        it("sends session_update with committed transcript and partial", () => {
            const ws     = new MockWebSocket();
            const sendFn = vi.fn();
            const { coord } = makeCoord(ws);
            coord.registerSession("s1", makeClip("clip_01"), sendFn, "nl");
            ws.emit("open");

            emit(ws, { type: "transcript", text: "Rustig aan.", is_final: false, utterance_id: 1 });
            emit(ws, { type: "transcript", text: "ik wil", is_final: false, is_partial: true, utterance_id: 2 });

            expect(sendFn).toHaveBeenLastCalledWith({
                type:           "session_update",
                session_id:     "s1",
                transcript:     "Rustig aan.",
                partial:        "ik wil",
                queue_position: null,
            });
        });

        it("relays speech events as speech_activity", () => {
            const ws     = new MockWebSocket();
            const sendFn = vi.fn();
            const { coord } = makeCoord(ws);
            coord.registerSession("s1", makeClip("clip_01"), sendFn, "nl");

            emit(ws, { type: "speech_event", event: "end_of_turn", t: 4.2 });

            expect(sendFn).toHaveBeenCalledWith({
                type:       "speech_activity",
                session_id: "s1",
                event:      "end_of_turn",
                t:          4.2,
            });
        });
    });

    // ── Frame and audio buffering ─────────────────────────────────────────────

    describe("frame stride", () => {
        it("thins frames in the dispatched window according to config.frameStride", async () => {
            const ws      = new MockWebSocket();
            const factory = vi.fn().mockReturnValue(ws);
            const coord   = new Coordinator({ ...makeConfig(), frameStride: 3 }, factory);
            const fetchMock = vi.fn().mockResolvedValue({
                ok:   true,
                json: () => Promise.resolve(makeBehaviourResult("s1", "s1:1", 0.1)),
            });
            vi.stubGlobal("fetch", fetchMock);

            coord.registerSession("s1", makeClip("clip_01"), vi.fn(), "nl");
            ws.open();
            for (let i = 0; i < 10; i++) coord.onFrame("s1", makeFrame("s1", i));

            const flush = coord.flushSession("s1");
            emitTranscript(ws, "tekst", true);
            await flush;

            const call = fetchMock.mock.calls.find(c => (c[0] as string).includes("/evaluate/analyse"))!;
            const body = JSON.parse(call[1].body);
            expect(body.frames.map((f: VideoFrame) => f.frame_id)).toEqual([0, 3, 6, 9]);
        });
    });

    describe("frame and audio buffering", () => {
        it("does not dispatch to evaluation before flushSession is called", () => {
            const ws = new MockWebSocket();
            const { coord } = makeCoord(ws);
            coord.registerSession("s1", makeClip("clip_01"), vi.fn(), "nl");

            for (let i = 0; i < 30; i++) coord.onFrame("s1", makeFrame("s1", i));

            expect(fetch as ReturnType<typeof vi.fn>).not.toHaveBeenCalled();
        });

        it("forwards audio chunks to the ClipSession WebSocket", () => {
            const ws = new MockWebSocket();
            const { coord } = makeCoord(ws);
            coord.registerSession("s1", makeClip("clip_01"), vi.fn(), "nl");

            ws.open();
            coord.onAudio("s1", makeChunk("s1", 1));

            expect(ws.sent).toHaveLength(1);
            expect(JSON.parse(ws.sent[0]).chunk_id).toBe(1);
        });
    });

    // ── Flush (clip-scoped dispatch) ──────────────────────────────────────────

    describe("flushSession", () => {
        it("dispatches one AnalysisWindow to evaluation on flush", async () => {
            const ws = new MockWebSocket();
            const { coord } = makeCoord(ws);
            mockFetchSuccess(makeBehaviourResult("s1", "s1:1", 0.2));

            coord.registerSession("s1", makeClip("clip_01"), vi.fn(), "nl");
            ws.open();
            for (let i = 0; i < 5; i++) coord.onFrame("s1", makeFrame("s1", i));

            const flush = coord.flushSession("s1");
            emitTranscript(ws, "tekst", true);
            await flush;

            const fetchMock = fetch as ReturnType<typeof vi.fn>;
            const evaluateCalls = fetchMock.mock.calls.filter(c => (c[0] as string).includes("/evaluate/analyse"));
            expect(evaluateCalls).toHaveLength(1);
        });

        it("does nothing when the session does not exist", async () => {
            const ws = new MockWebSocket();
            const { coord } = makeCoord(ws);

            await expect(coord.flushSession("unknown")).resolves.not.toThrow();
            expect(fetch as ReturnType<typeof vi.fn>).not.toHaveBeenCalled();
        });

        it("includes the accumulated transcript in the dispatched window", async () => {
            const ws = new MockWebSocket();
            const { coord } = makeCoord(ws);
            mockFetchSuccess(makeBehaviourResult("s1", "s1:1", 0.0));

            coord.registerSession("s1", makeClip("clip_01"), vi.fn(), "nl");
            ws.open();
            for (let i = 0; i < 5; i++) coord.onFrame("s1", makeFrame("s1", i));

            emitTranscript(ws, "Goed", false);

            const flush = coord.flushSession("s1");
            emitTranscript(ws, "gedaan", true);
            await flush;

            const fetchMock = fetch as ReturnType<typeof vi.fn>;
            const call = fetchMock.mock.calls.find(c => (c[0] as string).includes("/evaluate/analyse"))!;
            const body = JSON.parse(call[1].body);
            expect(body.transcript).toBe("Goed gedaan");
        });

        it("includes all accumulated MFCCs in the dispatched window", async () => {
            const ws = new MockWebSocket();
            const { coord } = makeCoord(ws);
            mockFetchSuccess(makeBehaviourResult("s1", "s1:1", 0.0));

            coord.registerSession("s1", makeClip("clip_01"), vi.fn(), "nl");
            ws.open();
            coord.onAudio("s1", makeChunk("s1", 1));
            coord.onAudio("s1", makeChunk("s1", 2));
            for (let i = 0; i < 5; i++) coord.onFrame("s1", makeFrame("s1", i));

            const flush = coord.flushSession("s1");
            emitTranscript(ws, "tekst", true);
            await flush;

            const fetchMock = fetch as ReturnType<typeof vi.fn>;
            const call = fetchMock.mock.calls.find(c => (c[0] as string).includes("/evaluate/analyse"))!;
            const body = JSON.parse(call[1].body);
            expect(body.mfccs).toHaveLength(2);
        });

        it("includes correct session_id and ClipMetadata in dispatched window", async () => {
            const ws   = new MockWebSocket();
            const { coord } = makeCoord(ws);
            const clip = makeClip("clip_01");
            mockFetchSuccess(makeBehaviourResult("s1", "s1:1", 0.0));

            coord.registerSession("s1", clip, vi.fn(), "nl");
            ws.open();
            for (let i = 0; i < 5; i++) coord.onFrame("s1", makeFrame("s1", i));

            const flush = coord.flushSession("s1");
            emitTranscript(ws, "tekst", true);
            await flush;

            const fetchMock = fetch as ReturnType<typeof vi.fn>;
            const call = fetchMock.mock.calls.find(c => (c[0] as string).includes("/evaluate/analyse"))!;
            const body = JSON.parse(call[1].body);
            expect(body.session_id).toBe("s1");
            expect(body.clip_metadata.clip_id).toBe("clip_01");
            expect(body.clip_metadata.audio_url).toBe("audio/clip_01");
        });

        it("stores the BehaviourResult as lastResult after a successful evaluation", async () => {
            const ws     = new MockWebSocket();
            const { coord } = makeCoord(ws);
            const result = makeBehaviourResult("s1", "s1:1", 0.4);
            mockFetchSuccess(result);

            coord.registerSession("s1", makeClip("clip_01"), vi.fn(), "nl");
            ws.open();
            for (let i = 0; i < 5; i++) coord.onFrame("s1", makeFrame("s1", i));

            const flush = coord.flushSession("s1");
            emitTranscript(ws, "tekst", true);
            await flush;

            expect(coord.getLastResult("s1")).toEqual(result);
        });

        it("does not reuse the previous clip's result when evaluation fails", async () => {
            const ws = new MockWebSocket();
            const { coord } = makeCoord(ws);

            mockFetchSuccess(makeBehaviourResult("s1", "s1:1", 0.9));
            coord.registerSession("s1", makeClip("clip_01"), vi.fn(), "nl");
            ws.open();
            let flush = coord.flushSession("s1");
            emitTranscript(ws, "tekst", true);
            await flush;
            expect(coord.getLastResult("s1")?.escalation_score).toBe(0.9);

            mockFetchFailure();
            flush = coord.flushSession("s1");
            emitTranscript(ws, "tekst", true);
            await flush;

            expect(coord.getLastResult("s1")).toBeNull();
        });

        it("does not reuse the previous clip's result when the transcription never resolves", async () => {
            vi.useFakeTimers();
            try {
                const ws = new MockWebSocket();
                const { coord } = makeCoord(ws);

                mockFetchSuccess(makeBehaviourResult("s1", "s1:1", 0.9));
                coord.registerSession("s1", makeClip("clip_01"), vi.fn(), "nl");
                ws.open();
                let flush = coord.flushSession("s1");
                emitTranscript(ws, "tekst", true);
                await flush;
                expect(coord.getLastResult("s1")?.escalation_score).toBe(0.9);

                // Next clip: the window never resolves, so the 5 s guard fires.
                await coord.resetSession("s1", makeClip("clip_02"));
                flush = coord.flushSession("s1");
                await vi.advanceTimersByTimeAsync(5_000);
                await flush;

                expect(coord.getLastResult("s1")).toBeNull();
            } finally {
                vi.useRealTimers();
            }
        });

        it("does not throw when the evaluation request fails", async () => {
            const ws = new MockWebSocket();
            const { coord } = makeCoord(ws);
            mockFetchFailure();

            coord.registerSession("s1", makeClip("clip_01"), vi.fn(), "nl");
            ws.open();
            for (let i = 0; i < 5; i++) coord.onFrame("s1", makeFrame("s1", i));

            const flush = coord.flushSession("s1");
            emitTranscript(ws, "tekst", true);

            await expect(flush).resolves.not.toThrow();
        });

        it("window_id sequence increments across clips", async () => {
            const ws = new MockWebSocket();
            const { coord } = makeCoord(ws);
            vi.stubGlobal("fetch", vi.fn()
                .mockResolvedValue({ ok: true, json: () => Promise.resolve(makeBehaviourResult("s1", "s1:1", 0.1)) }),
            );

            coord.registerSession("s1", makeClip("clip_01"), vi.fn(), "nl");
            ws.open();
            for (let i = 0; i < 5; i++) coord.onFrame("s1", makeFrame("s1", i));

            const flush1 = coord.flushSession("s1");
            emitTranscript(ws, "eerste clip", true);
            await flush1;

            await coord.resetSession("s1", makeClip("clip_02"));
            ws.open();

            for (let i = 0; i < 5; i++) coord.onFrame("s1", makeFrame("s1", i));
            const flush2 = coord.flushSession("s1");
            emitTranscript(ws, "tweede clip", true);
            await flush2;

            const fetchMock = fetch as ReturnType<typeof vi.fn>;
            const evaluateCalls = fetchMock.mock.calls.filter(c => (c[0] as string).includes("/evaluate/analyse"));
            expect(evaluateCalls).toHaveLength(2);
            expect(JSON.parse(evaluateCalls[0][1].body).window_id).toBe("s1:1");
            expect(JSON.parse(evaluateCalls[1][1].body).window_id).toBe("s1:2");
        });

        it("proceeds after timeout if the Transcription service never responds", async () => {
            vi.useFakeTimers();
            const ws = new MockWebSocket();
            const { coord } = makeCoord(ws);

            coord.registerSession("s1", makeClip("clip_01"), vi.fn(), "nl");
            ws.open();
            for (let i = 0; i < 5; i++) coord.onFrame("s1", makeFrame("s1", i));

            const flush = coord.flushSession("s1");
            vi.advanceTimersByTime(5_000);
            await expect(flush).resolves.not.toThrow();

            vi.useRealTimers();
        });

        // ── Debug header ──────────────────────────────────────────────────────

        it("does not send X-Debug header for a non-admin flush", async () => {
            const ws = new MockWebSocket();
            const { coord } = makeCoord(ws);
            mockFetchSuccess(makeBehaviourResult("s1", "s1:1", 0.0));

            coord.registerSession("s1", makeClip("clip_01"), vi.fn(), "nl");
            ws.open();
            for (let i = 0; i < 5; i++) coord.onFrame("s1", makeFrame("s1", i));

            const flush = coord.flushSession("s1", false);
            emitTranscript(ws, "tekst", true);
            await flush;

            const fetchMock = fetch as ReturnType<typeof vi.fn>;
            const call = fetchMock.mock.calls.find(c => (c[0] as string).includes("/evaluate/analyse"))!;
            expect(call[1].headers["X-Debug"]).toBeUndefined();
        });

        it("sends X-Debug: true header for an admin flush", async () => {
            const ws = new MockWebSocket();
            const { coord } = makeCoord(ws);
            mockFetchSuccess(makeBehaviourResult("s1", "s1:1", 0.0));

            coord.registerSession("s1", makeClip("clip_01"), vi.fn(), "nl");
            ws.open();
            for (let i = 0; i < 5; i++) coord.onFrame("s1", makeFrame("s1", i));

            const flush = coord.flushSession("s1", true);
            emitTranscript(ws, "tekst", true);
            await flush;

            const fetchMock = fetch as ReturnType<typeof vi.fn>;
            const call = fetchMock.mock.calls.find(c => (c[0] as string).includes("/evaluate/analyse"))!;
            expect(call[1].headers["X-Debug"]).toBe("true");
        });

        it("getLastDebug returns null for a non-admin flush", async () => {
            const ws = new MockWebSocket();
            const { coord } = makeCoord(ws);
            const debugPayload = { analyser_id: "stub", stages: { note: "stub" } };
            mockFetchSuccess(makeBehaviourResult("s1", "s1:1", 0.0), debugPayload);

            coord.registerSession("s1", makeClip("clip_01"), vi.fn(), "nl");
            ws.open();
            for (let i = 0; i < 5; i++) coord.onFrame("s1", makeFrame("s1", i));

            const flush = coord.flushSession("s1", false);
            emitTranscript(ws, "tekst", true);
            await flush;

            expect(coord.getLastDebug("s1")).toBeNull();
        });

        it("getLastDebug stores the debug payload for an admin flush", async () => {
            const ws = new MockWebSocket();
            const { coord } = makeCoord(ws);
            const debugPayload = { analyser_id: "stub", stages: { note: "stub analyser" } };
            mockFetchSuccess(makeBehaviourResult("s1", "s1:1", 0.0), debugPayload);

            coord.registerSession("s1", makeClip("clip_01"), vi.fn(), "nl");
            ws.open();
            for (let i = 0; i < 5; i++) coord.onFrame("s1", makeFrame("s1", i));

            const flush = coord.flushSession("s1", true);
            emitTranscript(ws, "tekst", true);
            await flush;

            const debug = coord.getLastDebug("s1");
            expect(debug?.analyser_id).toBe("stub");
            expect(debug?.stages).toEqual({ note: "stub analyser" });
        });

        it("debug field is not included in the BehaviourResult stored as lastResult", async () => {
            const ws = new MockWebSocket();
            const { coord } = makeCoord(ws);
            const result = makeBehaviourResult("s1", "s1:1", 0.3);
            const debugPayload = { analyser_id: "stub", stages: { note: "x" } };
            mockFetchSuccess(result, debugPayload);

            coord.registerSession("s1", makeClip("clip_01"), vi.fn(), "nl");
            ws.open();
            for (let i = 0; i < 5; i++) coord.onFrame("s1", makeFrame("s1", i));

            const flush = coord.flushSession("s1", true);
            emitTranscript(ws, "tekst", true);
            await flush;

            const stored = coord.getLastResult("s1") as Record<string, unknown>;
            expect(stored["debug"]).toBeUndefined();
            expect(stored.escalation_score).toBe(0.3);
        });

        it("getLastDebug returns null when evaluation fails", async () => {
            const ws = new MockWebSocket();
            const { coord } = makeCoord(ws);
            mockFetchFailure();

            coord.registerSession("s1", makeClip("clip_01"), vi.fn(), "nl");
            ws.open();
            for (let i = 0; i < 5; i++) coord.onFrame("s1", makeFrame("s1", i));

            const flush = coord.flushSession("s1", true);
            emitTranscript(ws, "tekst", true);
            await flush;

            expect(coord.getLastDebug("s1")).toBeNull();
        });
    });

    // ── Reset ─────────────────────────────────────────────────────────────────

    describe("resetSession", () => {
        it("closes the current ClipSession WebSocket on reset", async () => {
            vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true }));
            const ws = new MockWebSocket();
            const { coord } = makeCoord(ws);

            coord.registerSession("s1", makeClip("clip_01"), vi.fn(), "nl");
            await coord.resetSession("s1", makeClip("clip_02"));

            expect(ws.terminate).toHaveBeenCalled();
        });

        it("clears the accumulated transcript on reset", async () => {
            vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true }));
            const ws = new MockWebSocket();
            const { coord } = makeCoord(ws);

            coord.registerSession("s1", makeClip("clip_01"), vi.fn(), "nl");
            ws.open();

            mockFetchSuccess(makeBehaviourResult("s1", "s1:1", 0.0));
            const flush = coord.flushSession("s1");
            emitTranscript(ws, "some text", true);
            await flush;

            await coord.resetSession("s1", makeClip("clip_02"));

            expect(coord.getLastTranscript("s1")).toBeNull();
        });

        it("calls the evaluation reset endpoint", async () => {
            vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true }));
            const ws = new MockWebSocket();
            const { coord } = makeCoord(ws);

            coord.registerSession("s1", makeClip("clip_01"), vi.fn(), "nl");
            await coord.resetSession("s1", makeClip("clip_02"));

            const urls = (fetch as ReturnType<typeof vi.fn>).mock.calls.map(c => c[0] as string);
            expect(urls.some(u => u.includes("/evaluate/reset/s1"))).toBe(true);
        });

        it("calls the transcription reset endpoint", async () => {
            vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true }));
            const ws = new MockWebSocket();
            const { coord } = makeCoord(ws);

            coord.registerSession("s1", makeClip("clip_01"), vi.fn(), "nl");
            await coord.resetSession("s1", makeClip("clip_02"));

            const urls = (fetch as ReturnType<typeof vi.fn>).mock.calls.map(c => c[0] as string);
            expect(urls.some(u => u.includes("/transcription/reset/s1"))).toBe(true);
        });

        it("opens a new ClipSession for the next clip after reset", async () => {
            vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true }));
            const ws1 = new MockWebSocket();
            const ws2 = new MockWebSocket();
            const factory = vi.fn()
                .mockReturnValueOnce(ws1)
                .mockReturnValueOnce(ws2);
            const coord = new Coordinator(makeConfig(), factory);

            coord.registerSession("s1", makeClip("clip_01"), vi.fn(), "nl");
            await coord.resetSession("s1", makeClip("clip_02"));

            expect(factory).toHaveBeenCalledTimes(2);
        });

        it("preserves the session language across a clip reset", async () => {
            vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true }));
            const ws1 = new MockWebSocket();
            const ws2 = new MockWebSocket();
            const factory = vi.fn()
                .mockReturnValueOnce(ws1)
                .mockReturnValueOnce(ws2);
            const coord = new Coordinator(makeConfig(), factory);

            coord.registerSession("s1", makeClip("clip_01"), vi.fn(), "en");
            await coord.resetSession("s1", makeClip("clip_02"));

            // Both the first and second WebSocket should have language=en in the URL
            const [url1] = factory.mock.calls[0];
            const [url2] = factory.mock.calls[1];
            expect(url1).toContain("language=en");
            expect(url2).toContain("language=en");
        });
    });

    // ── Last result ───────────────────────────────────────────────────────────

    describe("last result", () => {
        it("returns null before any flush", () => {
            const ws = new MockWebSocket();
            const { coord } = makeCoord(ws);
            coord.registerSession("s1", makeClip("clip_01"), vi.fn(), "nl");
            expect(coord.getLastResult("s1")).toBeNull();
        });

        it("returns null for an unknown session", () => {
            const ws = new MockWebSocket();
            const { coord } = makeCoord(ws);
            expect(coord.getLastResult("unknown")).toBeNull();
        });

        it("returns null transcript for an unknown session", () => {
            const ws = new MockWebSocket();
            const { coord } = makeCoord(ws);
            expect(coord.getLastTranscript("unknown")).toBeNull();
        });

        it("getLastDebug returns null for an unknown session", () => {
            const ws = new MockWebSocket();
            const { coord } = makeCoord(ws);
            expect(coord.getLastDebug("unknown")).toBeNull();
        });

        it("getLastDebug returns null before any flush", () => {
            const ws = new MockWebSocket();
            const { coord } = makeCoord(ws);
            coord.registerSession("s1", makeClip("clip_01"), vi.fn(), "nl");
            expect(coord.getLastDebug("s1")).toBeNull();
        });
    });
});