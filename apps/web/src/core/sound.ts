/**
 * WebAudio cue synth, optional ambient music pad, and Android/mobile haptics.
 * No external audio files, no network, no autoplay before user interaction.
 */
import { getSettings, onSettingsChange } from './settings.js';

export type Cue = 'deal' | 'play' | 'win' | 'lose' | 'error' | 'ready' | 'trump' | 'capture' | 'suri' | 'flip';

let context: AudioContext | null = null;
let musicTimer: number | null = null;
let renderingBfCacheRestore = false;
let suspendedForPageHide = false;
let audioWasRunningAtPageHide = false;
let musicWasRunningAtPageHide = false;

function ensureContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctor =
    window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  if (!context) context = new Ctor();
  if (context.state === 'suspended') void context.resume().catch(() => undefined);
  return context;
}

function tone(freq: number, start: number, duration: number, gain = 0.05, type: OscillatorType = 'sine'): void {
  if (!getSettings().sound) return;
  const audio = ensureContext();
  if (!audio) return;
  const osc = audio.createOscillator();
  const amp = audio.createGain();
  const t0 = audio.currentTime + start;
  osc.type = type;
  osc.frequency.setValueAtTime(freq, t0);
  amp.gain.setValueAtTime(0.0001, t0);
  amp.gain.exponentialRampToValueAtTime(gain, t0 + 0.012);
  amp.gain.exponentialRampToValueAtTime(0.0001, t0 + duration);
  osc.connect(amp).connect(audio.destination);
  osc.start(t0);
  osc.stop(t0 + duration + 0.02);
}

/** Gentle haptic pulse on supported Android/mobile browsers. */
export function triggerHaptic(pattern: number | number[] = 12): void {
  if (!getSettings().haptics) return;
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate(pattern);
    }
  } catch {
    // Ignore on desktop browsers that disallow vibrate.
  }
}

export function playCue(cue: Cue): void {
  if (cue === 'play' || cue === 'capture') triggerHaptic(10);
  else if (cue === 'win' || cue === 'suri') triggerHaptic([18, 40, 28]);
  else if (cue === 'error') triggerHaptic([25, 30, 25]);

  if (!getSettings().sound) return;
  switch (cue) {
    case 'deal':
    case 'flip':
      tone(340, 0, 0.06, 0.024, 'triangle');
      break;
    case 'play':
      tone(230, 0, 0.08, 0.048, 'triangle');
      tone(345, 0.015, 0.06, 0.02, 'sine');
      break;
    case 'capture':
      tone(330, 0, 0.08, 0.04, 'sine');
      tone(495, 0.06, 0.12, 0.04, 'sine');
      break;
    case 'suri':
      [440, 554.37, 659.25, 880].forEach((f, i) => tone(f, i * 0.08, 0.22, 0.05, 'triangle'));
      break;
    case 'trump':
      tone(392, 0, 0.12, 0.04, 'sine');
      tone(523.25, 0.09, 0.18, 0.04, 'sine');
      break;
    case 'ready':
      tone(440, 0, 0.08, 0.03, 'sine');
      tone(660, 0.08, 0.1, 0.03, 'sine');
      break;
    case 'win':
      [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => tone(f, i * 0.11, 0.24, 0.045, 'sine'));
      break;
    case 'lose':
      [392, 349.23, 293.66].forEach((f, i) => tone(f, i * 0.14, 0.3, 0.04, 'sine'));
      break;
    case 'error':
      tone(180, 0, 0.14, 0.05, 'square');
      break;
    default:
      break;
  }
}

function playAmbientChord(): void {
  if (!getSettings().music) return;
  const audio = ensureContext();
  if (!audio) return;
  // Soft A-minor / D-dorian salon chord pad at very low gain.
  const notes = [220, 261.63, 329.63, 392];
  for (const freq of notes) {
    const osc = audio.createOscillator();
    const amp = audio.createGain();
    const t0 = audio.currentTime;
    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq, t0);
    amp.gain.setValueAtTime(0.0001, t0);
    amp.gain.linearRampToValueAtTime(0.008, t0 + 1.2);
    amp.gain.exponentialRampToValueAtTime(0.0001, t0 + 4.4);
    osc.connect(amp).connect(audio.destination);
    osc.start(t0);
    osc.stop(t0 + 4.5);
  }
}

function syncMusicLoop(): void {
  if (typeof window === 'undefined') return;
  if (musicTimer !== null) {
    window.clearInterval(musicTimer);
    musicTimer = null;
  }
  if (getSettings().music && context) {
    playAmbientChord();
    musicTimer = window.setInterval(playAmbientChord, 4600);
  }
}

export function suspendAudioResources(): void {
  if (!suspendedForPageHide) {
    const settings = getSettings();
    audioWasRunningAtPageHide =
      Boolean(context && context.state === 'running') && (settings.sound || settings.music);
    musicWasRunningAtPageHide = musicTimer !== null && settings.music;
    suspendedForPageHide = true;
  }
  if (musicTimer !== null && typeof window !== 'undefined') {
    window.clearInterval(musicTimer);
    musicTimer = null;
  }
  if (context && context.state === 'running' && typeof context.suspend === 'function') {
    void context.suspend().catch(() => undefined);
  }
}

/** Suppress screen-level `unlockAudio()` calls while a persisted page is re-rendered. */
export function beginBfCacheRestoreRender(): void {
  renderingBfCacheRestore = true;
}

/** Resume only resources that were already active before pagehide and remain enabled. */
export function finishBfCacheRestoreRender(): void {
  renderingBfCacheRestore = false;
  if (!suspendedForPageHide) return;

  const shouldResumeAudio = audioWasRunningAtPageHide;
  const shouldResumeMusic = musicWasRunningAtPageHide;
  suspendedForPageHide = false;
  audioWasRunningAtPageHide = false;
  musicWasRunningAtPageHide = false;

  const settings = getSettings();
  if (!shouldResumeAudio || (!settings.sound && !settings.music) || !context) return;

  const resume = context.state === 'running' ? Promise.resolve() : context.resume();
  void resume
    .then(() => {
      if (shouldResumeMusic && getSettings().music && context?.state === 'running') {
        syncMusicLoop();
      }
    })
    .catch(() => undefined);
}

export function hasActiveMusicLoopForTest(): boolean {
  return musicTimer !== null;
}

onSettingsChange(() => syncMusicLoop());

if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', () => {
    suspendAudioResources();
  });
}

/** Call from a click handler once so mobile browsers allow audio later. */
export function unlockAudio(): void {
  if (renderingBfCacheRestore) return;
  // A normal user-driven screen entry supersedes any stale snapshot left by a
  // non-persisted pagehide or a test/manual suspension.
  suspendedForPageHide = false;
  audioWasRunningAtPageHide = false;
  musicWasRunningAtPageHide = false;
  if (getSettings().sound || getSettings().music) {
    ensureContext();
    syncMusicLoop();
  }
}
