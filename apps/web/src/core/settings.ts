import { setActiveLang, type Lang } from './i18n.js';

export type MotionPreference = 'system' | 'full' | 'reduced';
export type AnimationIntensity = 'full' | 'subtle' | 'minimal';
export type ThemeId = 'classic' | 'noir' | 'sand';
export type Difficulty = 'easy' | 'medium' | 'hard';

export interface Settings {
  lang: Lang;
  difficulty: Difficulty;
  sound: boolean;
  music: boolean;
  haptics: boolean;
  motion: MotionPreference;
  animationIntensity: AnimationIntensity;
  theme: ThemeId;
  playerName: string;
}

export interface OfflineStats {
  matches: number;
  wins: number;
  byGame?: Record<string, { matches: number; wins: number }>;
}

const SETTINGS_KEY = 'cardarena.settings.v1';
const STATS_KEY = 'cardarena.offlineStats.v1';
const FAVORITES_KEY = 'cardarena.favorites.v1';
const RECENT_KEY = 'cardarena.recentGames.v1';
const ONBOARDING_KEY = 'cardarena.onboarded.v1';

/** Defaults respect the OS language when it is Persian. */
function systemLang(): Lang {
  const languages = typeof navigator !== 'undefined' ? navigator.languages ?? [navigator.language] : [];
  return languages.some((l) => l?.toLowerCase().startsWith('fa')) ? 'fa' : 'en';
}

export const DEFAULT_SETTINGS: Settings = {
  lang: systemLang(),
  difficulty: 'medium',
  sound: true,
  music: false,
  haptics: true,
  motion: 'system',
  animationIntensity: 'full',
  theme: 'classic',
  playerName: '',
};

type Listener = (settings: Settings) => void;
const listeners = new Set<Listener>();

function readStorage(): Storage | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

export function loadSettings(): Settings {
  const raw = readStorage()?.getItem(SETTINGS_KEY);
  if (!raw) return { ...DEFAULT_SETTINGS };
  try {
    const parsed = JSON.parse(raw) as Partial<Settings>;
    const result = { ...DEFAULT_SETTINGS, ...parsed };
    if (result.lang !== 'en' && result.lang !== 'fa') result.lang = DEFAULT_SETTINGS.lang;
    if (!['easy', 'medium', 'hard'].includes(result.difficulty)) result.difficulty = 'medium';
    if (!['system', 'full', 'reduced'].includes(result.motion)) result.motion = 'system';
    if (!['full', 'subtle', 'minimal'].includes(result.animationIntensity)) result.animationIntensity = 'full';
    if (!['classic', 'noir', 'sand'].includes(result.theme)) result.theme = 'classic';
    if (typeof result.playerName !== 'string') result.playerName = '';
    result.sound = Boolean(result.sound);
    result.music = Boolean(result.music);
    result.haptics = parsed.haptics === undefined ? true : Boolean(parsed.haptics);
    return result;
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

let current: Settings = loadSettings();

export function getSettings(): Settings {
  return current;
}

export function updateSettings(patch: Partial<Settings>): Settings {
  current = { ...current, ...patch };
  readStorage()?.setItem(SETTINGS_KEY, JSON.stringify(current));
  applySettings(current);
  for (const listener of listeners) listener(current);
  return current;
}

export function resetSettings(): Settings {
  current = { ...DEFAULT_SETTINGS, lang: systemLang() };
  readStorage()?.setItem(SETTINGS_KEY, JSON.stringify(current));
  applySettings(current);
  for (const listener of listeners) listener(current);
  return current;
}

export function onSettingsChange(listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function applySettings(settings: Settings = current): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  const lang: Lang = settings.lang;
  setActiveLang(lang);
  root.setAttribute('lang', lang);
  root.setAttribute('dir', lang === 'fa' ? 'rtl' : 'ltr');
  root.setAttribute('data-theme', settings.theme);
  root.setAttribute('data-motion', settings.motion === 'system' ? 'system' : settings.motion);
  root.setAttribute('data-anim-intensity', settings.animationIntensity);
  root.setAttribute('data-testid', 'app-root');

  const prefersReduced =
    typeof window !== 'undefined' && window.matchMedia
      ? window.matchMedia('(prefers-reduced-motion: reduce)').matches
      : false;
  root.setAttribute(
    'data-motion-effective',
    settings.motion === 'reduced' ||
      settings.animationIntensity === 'minimal' ||
      (settings.motion === 'system' && prefersReduced)
      ? 'reduced'
      : 'full',
  );
}

/** Effective motion, accounting for the OS setting and animation intensity. */
export function motionIsReduced(): boolean {
  if (current.motion === 'reduced' || current.animationIntensity === 'minimal') return true;
  if (current.motion === 'full') return false;
  return typeof window !== 'undefined' && window.matchMedia
    ? window.matchMedia('(prefers-reduced-motion: reduce)').matches
    : false;
}

/* ------------------------------------------- AI thinking delay config --- */

export interface AiThinkingConfig {
  readonly minDelayMs: number;
  readonly maxDelayMs: number;
  readonly enabled: boolean;
  readonly reducedMotionDelayMs: number;
}

export const DEFAULT_AI_THINKING_CONFIG: AiThinkingConfig = {
  minDelayMs: 450,
  maxDelayMs: 900,
  enabled: true,
  reducedMotionDelayMs: 50,
};

let aiThinkingConfig: AiThinkingConfig = { ...DEFAULT_AI_THINKING_CONFIG };
let aiThinkingExplicitlyOverridden = false;

export function getAiThinkingConfig(): AiThinkingConfig {
  if (typeof window !== 'undefined') {
    const winOverride = (
      window as unknown as { __CARDARENA_AI_THINKING_CONFIG__?: Partial<AiThinkingConfig> }
    ).__CARDARENA_AI_THINKING_CONFIG__;
    if (winOverride && typeof winOverride === 'object') {
      return { ...aiThinkingConfig, ...winOverride };
    }
  }
  return { ...aiThinkingConfig };
}

export function setAiThinkingConfig(patch: Partial<AiThinkingConfig>): AiThinkingConfig {
  aiThinkingConfig = {
    ...aiThinkingConfig,
    ...patch,
  };
  aiThinkingExplicitlyOverridden = true;
  return getAiThinkingConfig();
}

export function resetAiThinkingConfig(): AiThinkingConfig {
  aiThinkingConfig = { ...DEFAULT_AI_THINKING_CONFIG };
  aiThinkingExplicitlyOverridden = false;
  return getAiThinkingConfig();
}

/**
 * Computes the AI thinking delay in milliseconds for the next bot decision.
 * Uses the configured `[minDelayMs, maxDelayMs]` range (default 2,000–5,000 ms)
 * in normal gameplay, while respecting explicit test overrides and reduced-motion.
 */
export function computeAiThinkingDelayMs(rng: () => number = Math.random): number {
  const cfg = getAiThinkingConfig();
  if (!cfg.enabled) return 0;
  if (!aiThinkingExplicitlyOverridden && motionIsReduced()) {
    return Math.max(0, cfg.reducedMotionDelayMs);
  }
  const min = Math.max(0, Math.min(cfg.minDelayMs, cfg.maxDelayMs));
  const max = Math.max(min, cfg.maxDelayMs);
  if (max === min) return min;
  const r = Math.min(0.999999, Math.max(0, rng()));
  return Math.floor(min + r * (max - min + 1));
}

export function loadOfflineStats(): OfflineStats {
  const raw = readStorage()?.getItem(STATS_KEY);
  if (!raw) return { matches: 0, wins: 0, byGame: {} };
  try {
    const parsed = JSON.parse(raw) as Partial<OfflineStats>;
    return {
      matches: Number.isFinite(parsed.matches) ? Math.max(0, Math.floor(parsed.matches as number)) : 0,
      wins: Number.isFinite(parsed.wins) ? Math.max(0, Math.floor(parsed.wins as number)) : 0,
      byGame: parsed.byGame && typeof parsed.byGame === 'object' ? parsed.byGame : {},
    };
  } catch {
    return { matches: 0, wins: 0, byGame: {} };
  }
}

export function recordOfflineResult(won: boolean, gameId = 'hokm', direction: 1 | -1 = 1): OfflineStats {
  const stats = loadOfflineStats();
  const byGame = { ...(stats.byGame ?? {}) };
  const prev = byGame[gameId] ?? { matches: 0, wins: 0 };
  if (direction === -1 && (!prev.matches || (won ? !prev.wins : prev.wins >= prev.matches))) return stats;
  const winsDelta = won ? direction : 0;
  byGame[gameId] = { matches: prev.matches + direction, wins: prev.wins + winsDelta };
  const next: OfflineStats = {
    matches: Math.max(0, stats.matches + direction),
    wins: Math.max(0, stats.wins + winsDelta),
    byGame,
  };
  readStorage()?.setItem(STATS_KEY, JSON.stringify(next));
  return next;
}

export function clearOfflineStats(): void {
  readStorage()?.removeItem(STATS_KEY);
}

/* ------------------------------------------- progression & preferences --- */

export function getFavorites(): string[] {
  const raw = readStorage()?.getItem(FAVORITES_KEY);
  if (!raw) return ['hokm', 'pasur'];
  try {
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

export function isFavoriteGame(gameId: string): boolean {
  return getFavorites().includes(gameId);
}

export function toggleFavoriteGame(gameId: string): boolean {
  const currentFavs = getFavorites();
  const next = currentFavs.includes(gameId)
    ? currentFavs.filter((id) => id !== gameId)
    : [...currentFavs, gameId];
  readStorage()?.setItem(FAVORITES_KEY, JSON.stringify(next));
  return next.includes(gameId);
}

export function getRecentGames(): string[] {
  const raw = readStorage()?.getItem(RECENT_KEY);
  if (!raw) return ['hokm'];
  try {
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr.filter((x): x is string => typeof x === 'string') : ['hokm'];
  } catch {
    return ['hokm'];
  }
}

export function recordRecentGame(gameId: string): void {
  const list = [gameId, ...getRecentGames().filter((id) => id !== gameId)].slice(0, 6);
  readStorage()?.setItem(RECENT_KEY, JSON.stringify(list));
}

export function hasSeenOnboarding(): boolean {
  return readStorage()?.getItem(ONBOARDING_KEY) === '1';
}

export function markOnboardingSeen(): void {
  readStorage()?.setItem(ONBOARDING_KEY, '1');
}
