// =============================================================================
// Page preview — DEV SERVER ONLY (approved). Opens every demo page on its own,
// with mock data and NO backend, so the design can be checked and clicked
// through like the Figma prototype.
//
//   http://localhost:5173/demo?preview            → page index
//   http://localhost:5173/demo?preview=<page>     → one page, e.g. ?preview=results
//
// The buttons on each page move through the flow (Intro → video →
// record → … → results → details → Try Again). Press Esc to go back to the
// index. Results and Details use MOCK_RESULTS / MOCK_REPORT (resultsData.ts):
// add texts=pending (LLM still writing) or texts=failed (Feedback unavailable),
// and turns=<n> for another number of turns. Nothing here talks to the server; the real training flow (Demo.tsx)
// is untouched. main.tsx only loads this file when running `npm run dev`, so
// it is never part of the production / Docker build.
// =============================================================================

import { useEffect, useState } from "react";
import type { ReactNode } from "react";
import type { AggressionLevel, ClipData, FeedbackReport, SessionResults } from "@ar-training/shared";
import { C, FONT, injectGlobalStyles } from "../theme.ts";
import { Stage } from "../Stage.tsx";
import { HomeScreen } from "../screens/HomeScreen.tsx";
import { IntroScreen } from "../screens/IntroScreen.tsx";
import { VideoScreen } from "../screens/VideoScreen.tsx";
import { RecordScreen } from "../screens/RecordScreen.tsx";
import { ResultsScreen } from "../screens/ResultsScreen.tsx";
import { DetailsScreen } from "../screens/DetailsScreen.tsx";
import {
    BootScreen, ResultsLoadingScreen, RewindLoadingScreen, RoundLoadingScreen, StatusScreen,
} from "../screens/LoadingScreens.tsx";
import { MOCK_REPORT, MOCK_RESULTS } from "../resultsData.ts";
import { FACE_ANIMATIONS } from "../faceVideos.ts";
import neutralVoice from "../assets/faces/Neutral.mp3";
import angryVoice from "../assets/faces/Angry.mp3";
import furiousVoice from "../assets/faces/Furious.mp3";
import lividVoice from "../assets/faces/Livid.mp3";
import { useFillProgress, useProgress } from "../hooks.ts";
import { abs, absFixed, text } from "../layout.ts";
import { Anchor, Box, Grid, Screen } from "../ui.tsx";
import { RewLoop, RewPixel, RewReels, RewScan, RewScrub } from "../variants/RewindIcons.tsx";
import { LoadingDossier } from "../variants/LoadingDossier.tsx";
import { LoadingTerminal } from "../variants/LoadingTerminal.tsx";
import { LoadingTargetLock } from "../variants/LoadingTargetLock.tsx";

injectGlobalStyles();

// ─── Mock data ────────────────────────────────────────────────────────────────

/** Sample voice clip per aggression level. */
const VOICES: Record<AggressionLevel, { audio: string; transcript: string; translation: string }> = {
    1: { audio: neutralVoice, transcript: "Hallo! Ik zou graag willen weten wat de status van mijn bestelling is?", translation: "Hi! I’d like to know what the status of my order is." },
    2: { audio: angryVoice, transcript: "Ik… ik… ik wacht al een hele tijd op een reactie van jullie.", translation: "I… I… I’ve been waiting quite a while for a response from you." },
    3: { audio: furiousVoice, transcript: "Het is echt schandalig hoe jullie met betalende klanten omgaan!", translation: "It’s absolutely disgraceful how you treat paying customers!" },
    4: { audio: lividVoice, transcript: "Geef mij nu per direct mijn geld terug, of ik sleep jullie voor de geschillencommissie. Stelletje prutsers!", translation: "Give me my money back right now, or I’m taking you to the consumer disputes board. You bunch of amateurs!" },
};
const LEVELS: AggressionLevel[] = [4, 3, 2, 1];

/** Aggression level used for video 1, 2, 3, 4 when clicking through the flow. */
const FLOW_LEVELS: AggressionLevel[] = [3, 4, 2, 1];
const FLOW_VIDEOS = FLOW_LEVELS.length;

function mockClip(n: number, levelParam: number): ClipData {
    const level = LEVELS.find(l => l === levelParam) ?? 4;
    return {
        type: "clip_data", session_id: "preview", scenario_id: "preview",
        clip_id: `preview_${n}_${level}`, aggression_level: level,
        // Absolute, so it is not resolved against the App server.
        audio_url: new URL(VOICES[level].audio, location.href).href,
        transcript: VOICES[level].transcript,
        translation: VOICES[level].translation,
        notable_features: [], branch_conditions: [],
    };
}

// ─── URL-based navigation (keeps the page alive so audio can autoplay) ───────

interface Route { page: string; params: URLSearchParams }

function readRoute(): Route {
    const params = new URLSearchParams(location.search);
    return { page: params.get("preview") ?? "", params };
}

function go(page: string, extra: Record<string, string | number> = {}) {
    const p = new URLSearchParams({ preview: page });
    for (const [k, v] of Object.entries(extra)) p.set(k, String(v));
    history.pushState(null, "", `${location.pathname}?${p.toString()}`);
    dispatchEvent(new PopStateEvent("popstate"));
}

// ─── Record page with a real camera preview (no backend) ─────────────────────

function RecordPreview({ n }: { n: number }) {
    const [stream, setStream] = useState<MediaStream | null>(null);
    useEffect(() => {
        let s: MediaStream | null = null;
        let cancelled = false;
        navigator.mediaDevices?.getUserMedia({ video: true, audio: true })
            .then(ms => { if (cancelled) ms.getTracks().forEach(t => t.stop()); else { s = ms; setStream(ms); } })
            .catch(e => console.warn("[preview] camera unavailable:", e));
        return () => { cancelled = true; s?.getTracks().forEach(t => t.stop()); };
    }, []);
    return (
        <RecordScreen
            stream={stream}
            responseNumber={n}
            onSubmit={() => go("round", { n })}
        />
    );
}

/** Between-round loading: the "backend" answers after 2 s; the bar then finishes, then the next video or the results. */
function RoundPreview({ n }: { n: number }) {
    const [ready, setReady] = useState(false);
    useEffect(() => {
        const id = setTimeout(() => setReady(true), 2000);
        return () => clearTimeout(id);
    }, []);
    const next = () => {
        if (n >= FLOW_VIDEOS) go("results-loading");
        else go("video", { n: n + 1, level: FLOW_LEVELS[n] });
    };
    return <RoundLoadingScreen ready={ready} onDone={next} />;
}

// ─── Mock results ─────────────────────────────────────────────────────────────

/** MOCK_RESULTS / MOCK_REPORT with `n` turns (the three mock turns repeated). */
function mockResults(n: number): { results: SessionResults; report: FeedbackReport } {
    const base = MOCK_RESULTS.turns;
    const turns = Array.from({ length: n }, (_, i) => ({ ...base[i % base.length]!, turn_id: i + 1 }));
    const texts = Array.from({ length: n }, (_, i) => {
        const t = MOCK_REPORT.turns[i % base.length]!;
        return { ...t, turn_id: i + 1, verdict: t.verdict.replace(/^Turn \d+/, `Turn ${i + 1}`) };
    });
    return {
        results: {
            ...MOCK_RESULTS,
            turns,
            criteria: MOCK_RESULTS.criteria.map(c => ({
                ...c, turn_scores: Array.from({ length: n }, (_, i) => c.turn_scores[i % base.length] ?? null),
            })),
        },
        report: { ...MOCK_REPORT, turns: texts },
    };
}

// ─── Preview app ──────────────────────────────────────────────────────────────

export function Preview() {
    const [route, setRoute] = useState<Route>(readRoute);
    const [viewed, setViewed] = useState<ReadonlySet<number>>(new Set());

    useEffect(() => {
        const onPop = () => setRoute(readRoute());
        const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") go(""); };
        addEventListener("popstate", onPop);
        addEventListener("keydown", onKey);
        return () => { removeEventListener("popstate", onPop); removeEventListener("keydown", onKey); };
    }, []);

    const num = (key: string, fallback: number) => {
        const v = Number(route.params.get(key));
        return Number.isFinite(v) && v > 0 ? v : fallback;
    };

    // Mock results: carried along when moving between Results and Details.
    const mode: Record<string, string> = {};
    for (const key of ["texts", "turns"]) {
        const v = route.params.get(key);
        if (v) mode[key] = v;
    }
    const mock = mockResults(Math.min(Math.max(num("turns", MOCK_RESULTS.turns.length), 1), 8));
    const report = mode["texts"] === "pending" || mode["texts"] === "failed" ? null : mock.report;
    const feedbackFailed = mode["texts"] === "failed";

    const openDetails = (index: number) => {
        setViewed(v => new Set(v).add(index));
        go("details", { ...mode, i: index + 1 });
    };

    let screen: ReactNode;
    switch (route.page) {
        case "":
            return <PreviewIndex />;
        case "boot":
            screen = <BootScreen ready onDone={() => go("intro")} />;
            break;
        case "intro":
            screen = <IntroScreen key="intro" onAccept={() => go("video", { n: 1, level: FLOW_LEVELS[0] })} />;
            break;
        case "intro-request":
            screen = <IntroScreen key="intro-request" skipBriefing onAccept={() => go("video", { n: 1, level: FLOW_LEVELS[0] })} />;
            break;
        case "home":
            screen = <HomeScreen key="home" onAccept={() => go("video", { n: 1, level: FLOW_LEVELS[0] })} />;
            break;
        case "popup":
            screen = <HomeScreen key="popup" initialPopupOpen onAccept={() => go("video", { n: 1, level: FLOW_LEVELS[0] })} />;
            break;
        case "video": {
            const n = num("n", 1);
            const level = num("level", FLOW_LEVELS[(n - 1) % FLOW_VIDEOS]);
            screen = <VideoScreen key={`${n}-${level}`} clip={mockClip(n, level)} videoNumber={n} onRecord={() => go("record", { n })} />;
            break;
        }
        case "rewind":
            screen = <RewindLoadingScreen onDone={() => go("video", { n: 1, level: FLOW_LEVELS[0] })} />;
            break;
        case "record": {
            const n = num("n", 1);
            screen = <RecordPreview key={n} n={n} />;
            break;
        }
        case "round":
            screen = <RoundPreview key={num("n", 1)} n={num("n", 1)} />;
            break;
        case "results-loading":
            screen = <ResultsLoadingScreen ready onDone={() => go("results", mode)} />;
            break;
        case "results":
            screen = <ResultsScreen results={mock.results} report={report} feedbackFailed={feedbackFailed} onDetails={() => openDetails(0)} />;
            break;
        case "details": {
            const last = mock.results.turns.length - 1;
            const index = Math.min(num("i", 1) - 1, last);
            screen = <DetailsScreen
                key={`details-${index}`}
                results={mock.results}
                report={report}
                feedbackFailed={feedbackFailed}
                index={index}
                onSelect={openDetails}
                onBack={() => go("results", mode)}
                showTryAgain={index === last || mock.results.turns.every((_, i) => viewed.has(i))}
                onTryAgain={() => { setViewed(new Set()); go("boot"); }}
            />;
            break;
        }
        case "variants-rewind":
            screen = <RewindGallery />;
            break;
        case "variants-loading":
            screen = <LoadingVariantDemo key={num("v", 1)} v={num("v", 1)} />;
            break;
        case "queue":
            screen = <StatusScreen title="IN QUEUE" lines={["QUEUE POSITION: 2", "ALL TRAINING SLOTS ARE IN USE. PLEASE STAND BY..."]}
                                   buttonLabel="CANCEL" onButton={() => go("home")} />;
            break;
        case "error":
            screen = <StatusScreen title="CONNECTION FAILED" lines={["THE TRAINING SERVER COULD NOT BE REACHED.", "CHECK THE CONNECTION AND TRY AGAIN."]}
                                   buttonLabel="RETRY" onButton={() => go("boot")} />;
            break;
        case "camera-denied":
            screen = <StatusScreen title="CAMERA ACCESS DENIED" lines={["THIS SIMULATION NEEDS YOUR CAMERA AND MICROPHONE.", "ALLOW ACCESS IN YOUR BROWSER AND TRY AGAIN."]}
                                   buttonLabel="RETRY" onButton={() => go("boot")} />;
            break;
        default:
            return <PreviewIndex unknown={route.page} />;
    }

    // Activate the "viewed" bookkeeping when a details page is opened directly by URL.
    if (route.page === "details") {
        const index = Math.min(num("i", 1) - 1, mock.results.turns.length - 1);
        if (!viewed.has(index)) setViewed(v => new Set(v).add(index));
    }

    return <Stage>{screen}</Stage>;
}

// ─── Index page ───────────────────────────────────────────────────────────────

interface Entry { label: string; page: string; params?: Record<string, string | number>; note?: string }

const GROUPS: { title: string; entries: Entry[] }[] = [
    {
        title: "START",
        entries: [
            { label: "Loading sequence", page: "boot", note: "→ Intro" },
            { label: "Intro — employee intake", page: "intro", note: "replaces Home" },
            { label: "Intro — access request", page: "intro-request", note: "briefing skipped" },
            { label: "Home (old, unused)", page: "home" },
            { label: "Home + camera popup (old, unused)", page: "popup" },
        ],
    },
    {
        title: "VIDEO PAGES (face + voice + transcript per aggression level)",
        entries: [
            ...LEVELS.map(level => ({
                label: `Video 1 (large) — ${FACE_ANIMATIONS[level].name}`, page: "video", params: { n: 1, level },
            })),
            ...LEVELS.map(level => ({
                label: `Video 2 (HUD layout) — ${FACE_ANIMATIONS[level].name}`, page: "video", params: { n: 2, level },
            })),
            { label: "Rewind loading (≤ 1 s)", page: "rewind" },
        ],
    },
    {
        title: "RECORDING",
        entries: [
            { label: "Camera Record", page: "record", params: { n: 1 }, note: "asks for camera access" },
            { label: "Between-round loading", page: "round", params: { n: 1 }, note: "→ next video after 2 s" },
        ],
    },
    {
        title: "RESULTS",
        entries: [
            { label: "Results loading", page: "results-loading" },
            { label: "Results", page: "results" },
            { label: "Results — texts still processing", page: "results", params: { texts: "pending" } },
            { label: "Results — feedback unavailable", page: "results", params: { texts: "failed" } },
            { label: "Results — 6 turns", page: "results", params: { turns: 6 } },
            ...MOCK_RESULTS.turns.map((t, i) => ({ label: `Details — Turn ${t.turn_id}`, page: "details", params: { i: i + 1 } })),
            { label: "Details — 6 turns", page: "details", params: { turns: 6, i: 5 } },
        ],
    },
    {
        title: "DESIGN VARIANTS (pick one of each)",
        entries: [
            { label: "Replay button icons R1–R5", page: "variants-rewind", note: "hover them" },
            { label: "Loading L1 — Subject dossier", page: "variants-loading", params: { v: 1 } },
            { label: "Loading L2 — Boot terminal", page: "variants-loading", params: { v: 2 } },
            { label: "Loading L3 — Target lock", page: "variants-loading", params: { v: 3 } },
        ],
    },
    {
        title: "STATUS SCREENS",
        entries: [
            { label: "In queue", page: "queue" },
            { label: "Connection failed", page: "error" },
            { label: "Camera access denied", page: "camera-denied" },
        ],
    },
];

function PreviewIndex({ unknown }: { unknown?: string }) {
    const link = (e: Entry) => {
        const p = new URLSearchParams({ preview: e.page });
        for (const [k, v] of Object.entries(e.params ?? {})) p.set(k, String(v));
        return `?${p.toString()}`;
    };
    return (
        <div className="at-scroll" style={{
            position: "fixed", inset: 0, overflowY: "auto", background: C.bg, color: C.cream,
            fontFamily: FONT, padding: "48px 64px",
        }}>
            <h1 style={{ fontSize: 40, fontWeight: 400, margin: 0, borderLeft: `14px solid ${C.red}`, paddingLeft: 16 }}>
                PAGE PREVIEW
            </h1>
            <p style={{ color: C.white60, fontSize: 18, margin: "16px 0 8px" }}>
                Every page with mock data and no backend (dev server only). Buttons click through the flow. Press Esc on any page to return here.
            </p>
            <p style={{ color: C.white60, fontSize: 18, margin: "0 0 32px" }}>
                The real training environment is the same URL without <span style={{ color: C.cream }}>?preview</span>.
            </p>
            {unknown && <p style={{ color: C.sysRed, fontSize: 18 }}>Unknown page "{unknown}".</p>}
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(380px, 1fr))", gap: 32 }}>
                {GROUPS.map(g => (
                    <section key={g.title} style={{ border: `1px solid ${C.cream60}`, padding: 20 }}>
                        <h2 style={{ fontSize: 18, fontWeight: 400, color: C.white60, margin: "0 0 14px" }}>{g.title}</h2>
                        {g.entries.map(e => (
                            <a key={link(e)} href={link(e)}
                               onClick={ev => { ev.preventDefault(); go(e.page, e.params); }}
                               style={{ display: "block", color: C.cream, fontSize: 20, textDecoration: "none", padding: "6px 0" }}>
                                ▸ {e.label}{e.note && <span style={{ color: C.white40, fontSize: 15 }}>  ({e.note})</span>}
                            </a>
                        ))}
                    </section>
                ))}
            </div>
        </div>
    );
}

// ─── Design variants (dev preview only) ───────────────────────────────────────

const REWIND_VARIANTS = [
    { id: "R1", name: "PIXEL GLYPH", note: "the current one: ◄◄ in red pixels", Icon: RewPixel },
    { id: "R2", name: "TAPE REELS", note: "reels turn backwards; faster on hover", Icon: RewReels },
    { id: "R3", name: "LOOP RETICLE", note: "segmented loop arrow around a red core", Icon: RewLoop },
    { id: "R4", name: "RASTER |◄◄", note: "CRT stripes with a red / cyan split", Icon: RewScan },
    { id: "R5", name: "TIMELINE SCRUB", note: "red playhead sliding back to the start", Icon: RewScrub },
];

/** All replay-button variants, each in a mock corner of the video window, at 1:1 and at 2×. */
function RewindGallery() {
    return (
        <Screen outer>
            <Anchor at={720}>
                <p style={{ ...absFixed(720 - 500, 40, 1000), ...text(32, C.cream), textAlign: "center" }}>REPLAY BUTTON — ICON VARIANTS</p>
                <p style={{ ...absFixed(720 - 500, 86, 1000), ...text(18, C.cream60), textAlign: "center" }}>
                    Same 137 × 83 button and outline as on the video page (top row 1:1, bottom row 1.8×). Hover a button to see its animation.
                </p>
                {REWIND_VARIANTS.map((v, i) => {
                    const x = 720 - 2.5 * 270 + i * 270 + 20;
                    return (
                        <div key={v.id}>
                            {/* 1:1, on a mock corner of the video window */}
                            <div style={{ ...absFixed(x, 150, 230, 170), overflow: "hidden" }}>
                                <Grid x={0} y={0} w={230} h={170} cellW={36.5} cellH={45} line={2} color={C.gridFaint} />
                                <div style={{ position: "absolute", left: 0, top: 0, width: 190, height: 140, borderRight: `2px solid ${C.cream80}`, borderBottom: `2px solid ${C.cream80}` }} />
                                <RewButton x={70} y={84}><v.Icon /></RewButton>
                            </div>
                            {/* 2× */}
                            <div style={{ ...absFixed(x - 8, 360, 247, 150) }}>
                                <div style={{ position: "absolute", left: 0, top: 0, transform: "scale(1.8)", transformOrigin: "0 0" }}>
                                    <RewButton x={0} y={0}><v.Icon /></RewButton>
                                </div>
                            </div>
                            <p style={{ ...absFixed(x - 22, 560, 274), ...text(26, C.cream), textAlign: "center" }}>{`${v.id} · ${v.name}`}</p>
                            <p style={{ ...absFixed(x - 22, 600, 274), ...text(16, C.cream60), textAlign: "center", whiteSpace: "normal" }}>{v.note}</p>
                        </div>
                    );
                })}
            </Anchor>
            <Box x={40} y={700} w={1360} h={2} border={0} bg="rgba(238,238,204,0.2)" />
            <p style={{ ...abs(40, 730, 1360, 30), ...text(18, C.cream60), textAlign: "center" }}>
                Esc → page index · demo?preview=variants-loading&amp;v=1 / 2 / 3 for the loading screens
            </p>
        </Screen>
    );
}

/** The replay button shell exactly as on the video page (137 × 83, 1 px outline), holding an icon. */
function RewButton({ x, y, children }: { x: number; y: number; children: ReactNode }) {
    return (
        <button type="button" className="at-btn at-rew" aria-label="Replay video"
                style={{ position: "absolute", left: x, top: y, width: 137, height: 83, background: C.bg, border: "1px solid rgba(238,238,204,0.35)", padding: 0 }}>
            {children}
        </button>
    );
}

/** A loading-screen variant; L2 (the live one) runs its bar once to 100 % and stays there (100 % is the finish line). */
function LoadingVariantDemo({ v }: { v: number }) {
    const blocks = useProgress(700, true);
    const progress = useFillProgress(3000, true);
    if (v === 2) return <LoadingTerminal progress={progress} />;
    if (v === 3) return <LoadingTargetLock blocks={blocks} />;
    return <LoadingDossier blocks={blocks} />;
}
