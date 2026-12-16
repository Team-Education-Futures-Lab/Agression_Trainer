// =============================================================================
// typingSound — the sound played while text is "typed out" on a page. Called by
// useTypewriter (hooks.ts) for every visible character it types.
//
// The sound is the user's own clip, assets/faces/"Digital Typing Sound
// Effect.mp3" (user request). Only its FIRST 8 SECONDS are used: they are one
// continuous stream of digital typing, so instead of one sound per letter the
// clip LOOPS for as long as text keeps typing, and fades out shortly after the
// typing stops. When typing starts again, the clip carries on from where it
// stopped, so each line doesn't open with the same keystrokes.
//
// Adjusted as asked: played lower (PITCH 0.7 ≈ 6 semitones down; slowing the
// clip is what lowers it, so its rhythm is 30 % slower too), with its sharpest
// highs softened (DARKEN_HZ), and at 30 % of the clip's own volume (VOLUME).
//
// If the clip can't be loaded, a soft synthesised "bip" per character is
// played instead (scheduleBlip, the previous sound).
//
// The sound is muted while a face video is playing (approved), so it never
// plays over the actor's voice: FaceMedia (VideoScreen.tsx) calls
// setVideoPlaying.
//
// Browsers only allow sound after the user has clicked or pressed a key on the
// page. Before that (e.g. the boot screen on first load) typing stays silent;
// the first click or key press unlocks it.
// =============================================================================

import clipUrl from "./assets/faces/Digital Typing Sound Effect.mp3?url";

/** Loudness: exactly 30 % of the clip's own volume (user request; was 35 %). */
const VOLUME = 0.3;
/** Playback rate: below 1 lowers the pitch (0.7 ≈ 6 semitones lower; was 0.8, user request). */
const PITCH = 0.7;
/** Gentle low-pass, in Hz: takes the edge off the highest frequencies so it sounds less high-pitched. */
const DARKEN_HZ = 3500;
/**
 * The part of the clip that loops, in seconds of the original file: the first
 * 8 seconds, trimmed to the short silences at either end so the loop joins
 * without a click (the file is silent until 0.06 s, and at 7.90 s).
 */
const LOOP_START_S = 0.06;
const LOOP_END_S = 7.9;
/** Typing counts as stopped after this long without a new character (spaces are silent). */
const STOP_AFTER_S = 0.18;
/** Fade-in and fade-out times, so starting and stopping never click. */
const FADE_IN_S = 0.02;
const FADE_OUT_S = 0.08;

let ctx: AudioContext | null = null;
let videoPlaying = false;

// The decoded clip (first 8 seconds only); null until loaded, or if it failed.
let clip: AudioBuffer | null = null;
let clipFailed = false;
let clipLoading = false;

// The loop while it plays.
let loop: { source: AudioBufferSourceNode; gain: GainNode; startedAt: number; offset: number } | null = null;
/** Where in the clip (seconds) the next start picks up. */
let resumeAt = 0;
/** Audio time of the last typed character. */
let lastTyped = 0;
let stopTimer: number | undefined;

/** Called by the face player: true while the face video / voice clip is playing. */
export function setVideoPlaying(playing: boolean): void {
    videoPlaying = playing;
    if (playing) stopLoop(0.02);
}

/** True on the video pages: no typing sound there at all (user request), not even after the voice ends. */
let silentPage = false;

/** Called by the video pages on open (true) and close (false). */
export function setTypingSilent(silent: boolean): void {
    silentPage = silent;
    if (silent) stopLoop(0.02);
}

function getContext(): AudioContext | null {
    if (!ctx) {
        try {
            ctx = new AudioContext();
        } catch {
            return null;
        }
        // Unlock on the first user gesture (browser autoplay rule).
        const unlock = () => { ctx?.resume().catch(() => undefined); };
        window.addEventListener("pointerdown", unlock);
        window.addEventListener("keydown", unlock);
    }
    if (ctx.state === "suspended") ctx.resume().catch(() => undefined);
    return ctx;
}

/** Loads the clip once and keeps only its first 8 seconds. */
function loadClip(c: AudioContext): void {
    if (clip || clipFailed || clipLoading) return;
    clipLoading = true;
    fetch(clipUrl)
        .then(r => r.arrayBuffer())
        .then(data => c.decodeAudioData(data))
        .then(full => {
            const from = Math.floor(LOOP_START_S * full.sampleRate);
            const to = Math.min(full.length, Math.floor(LOOP_END_S * full.sampleRate));
            const part = c.createBuffer(full.numberOfChannels, to - from, full.sampleRate);
            for (let ch = 0; ch < full.numberOfChannels; ch++) {
                part.copyToChannel(full.getChannelData(ch).subarray(from, to), ch);
            }
            clip = part;
        })
        .catch(() => { clipFailed = true; })
        .finally(() => { clipLoading = false; });
}

/** Called for every visible character typed (silently skipped if sound isn't allowed yet). */
export function playTypeClick(): void {
    if (videoPlaying || silentPage) return;
    const c = getContext();
    if (!c) return;
    loadClip(c);
    if (c.state !== "running") return;

    if (clipFailed) {
        playFallbackBlip(c);
        return;
    }
    if (!clip) return; // still loading: the first characters stay silent

    lastTyped = c.currentTime;
    if (!loop) startLoop(c, clip);
    scheduleStopCheck();
}

function startLoop(c: AudioContext, buffer: AudioBuffer): void {
    const now = c.currentTime;
    const source = c.createBufferSource();
    source.buffer = buffer;
    source.loop = true;
    source.playbackRate.value = PITCH;

    const gain = c.createGain();
    gain.gain.setValueAtTime(0, now);
    gain.gain.linearRampToValueAtTime(VOLUME, now + FADE_IN_S);
    const darken = c.createBiquadFilter();
    darken.type = "lowpass";
    darken.frequency.value = DARKEN_HZ;
    darken.Q.value = 0.5;
    source.connect(darken).connect(gain).connect(c.destination);

    source.start(now, resumeAt);
    loop = { source, gain, startedAt: now, offset: resumeAt };
}

/** Fades the loop out and remembers where it got to. */
function stopLoop(fade: number): void {
    if (stopTimer !== undefined) { clearTimeout(stopTimer); stopTimer = undefined; }
    if (!loop || !ctx) return;
    const { source, gain, startedAt, offset } = loop;
    const now = ctx.currentTime;
    const length = source.buffer?.duration ?? 1;
    resumeAt = (offset + (now - startedAt) * PITCH) % length;

    gain.gain.cancelScheduledValues(now);
    gain.gain.setValueAtTime(gain.gain.value, now);
    gain.gain.linearRampToValueAtTime(0, now + fade);
    source.stop(now + fade + 0.01);
    loop = null;
}

/** Stops the loop once no character has been typed for STOP_AFTER_S. */
function scheduleStopCheck(): void {
    if (stopTimer !== undefined) return;
    stopTimer = window.setTimeout(function check() {
        stopTimer = undefined;
        if (!ctx || !loop) return;
        const idle = ctx.currentTime - lastTyped;
        if (idle >= STOP_AFTER_S) stopLoop(FADE_OUT_S);
        else stopTimer = window.setTimeout(check, (STOP_AFTER_S - idle) * 1000 + 10);
    }, STOP_AFTER_S * 1000);
}

// ---- Fallback: synthesised blip (previous sound), only if the clip fails ----

/** Fallback blips closer together than this are skipped (at most ~18 a second). */
const BLIP_GAP_S = 0.055;
let lastBlip = 0;

function playFallbackBlip(c: AudioContext): void {
    const now = c.currentTime;
    if (now - lastBlip < BLIP_GAP_S) return;
    lastBlip = now;
    scheduleBlip(c, c.destination, now);
}

/**
 * Schedules one soft digital "bip" at time `t`, into `dest`: 8 ms fade-in,
 * triangle tone + a sine an octave below, low-pass 1.8 kHz, 6 % pitch drop,
 * 70 ms tail. Used as the fallback, and can be rendered offline.
 */
export function scheduleBlip(c: BaseAudioContext, dest: AudioNode, t: number): void {
    const notes = [523, 587, 659, 784, 880];
    const note = notes[Math.floor(Math.random() * notes.length)];
    const end = t + 0.07;

    const envelope = c.createGain();
    envelope.gain.setValueAtTime(0, t);
    envelope.gain.linearRampToValueAtTime(0.1, t + 0.008);
    envelope.gain.exponentialRampToValueAtTime(0.0001, end);
    const soften = c.createBiquadFilter();
    soften.type = "lowpass";
    soften.frequency.value = 1800;
    soften.Q.value = 0.5;
    soften.connect(envelope).connect(dest);

    const tone = c.createOscillator();
    tone.type = "triangle";
    tone.frequency.setValueAtTime(note, t);
    tone.frequency.exponentialRampToValueAtTime(note * 0.94, end);
    tone.connect(soften);

    const body = c.createOscillator();
    body.type = "sine";
    body.frequency.setValueAtTime(note / 2, t);
    body.frequency.exponentialRampToValueAtTime((note / 2) * 0.94, end);
    const bodyGain = c.createGain();
    bodyGain.gain.value = 0.5;
    body.connect(bodyGain).connect(soften);

    for (const osc of [tone, body]) {
        osc.start(t);
        osc.stop(end + 0.01);
    }
}
