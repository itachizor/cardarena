/**
 * Multi-game offline controller for CardArena 2.0.
 *
 * Drives any game registered in `@cardarena/games` against 0–3 AI opponents,
 * schedules bot decisions with natural turn pacing (and respects reduced
 * motion), triggers contextual WebAudio/haptic cues, and records per-game
 * personal statistics on completion.
 */
import {
  getGame,
  tryGetGame,
  rngFromSeed,
  randomSeedNow,
  type BaseView,
  type Difficulty,
  type GameAction,
  type GameId,
  type PlayerSpec,
} from '@cardarena/games';
import { getActiveLang } from '../../core/i18n.js';
import {
  computeAiThinkingDelayMs,
  getSettings,
  recordOfflineResult,
  recordRecentGame,
} from '../../core/settings.js';
import { playCue } from '../../core/sound.js';
import {
  OFFLINE_MULTI_STORAGE_KEY,
  canWriteOfflineSave,
  captureOfflineSaveIdentity,
  getOfflineSaveUserId,
  isFreshOfflineSaveTimestamp,
  readOfflineStorage,
  removeOfflineStorage,
  writeOfflineStorage,
  type OfflineSaveIdentity,
} from '../offline/persistence.js';
export { OFFLINE_MULTI_STORAGE_KEY };

const BOT_NAMES_EN = ['Simin', 'Rostam', 'Parviz'];
const BOT_NAMES_FA = ['سیمین', 'رستم', 'پرویز'];

const MAX_PERSISTED_MULTI_SESSIONS = 8;

export interface PersistedMultiOfflineSession {
  readonly schemaVersion: 2;
  readonly userId: string | null;
  readonly sessionId: string;
  readonly gameId: GameId;
  readonly difficulty: Difficulty;
  readonly playerCount: number;
  readonly aiSeed: number;
  readonly options?: Record<string, unknown>;
  readonly resultRecorded: boolean;
  readonly serializedState: unknown;
  readonly updatedAt: number;
}

interface PersistedMultiSessionStore {
  readonly schemaVersion: 2;
  readonly byGame: Record<string, PersistedMultiOfflineSession>;
}

function makeMultiSessionId(gameId: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${gameId}-${crypto.randomUUID()}`;
  }
  return `${gameId}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function readPersistedStore(): Record<string, PersistedMultiOfflineSession> {
  const raw = readOfflineStorage(OFFLINE_MULTI_STORAGE_KEY);
  if (!raw) return {};

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    removeOfflineStorage(OFFLINE_MULTI_STORAGE_KEY);
    return {};
  }

  if (
    !parsed ||
    typeof parsed !== 'object' ||
    Array.isArray(parsed) ||
    (parsed as Partial<PersistedMultiSessionStore>).schemaVersion !== 2 ||
    !(parsed as Partial<PersistedMultiSessionStore>).byGame ||
    typeof (parsed as Partial<PersistedMultiSessionStore>).byGame !== 'object' ||
    Array.isArray((parsed as Partial<PersistedMultiSessionStore>).byGame)
  ) {
    removeOfflineStorage(OFFLINE_MULTI_STORAGE_KEY);
    return {};
  }

  const source = (parsed as PersistedMultiSessionStore).byGame as Record<string, unknown>;
  const currentUserId = getOfflineSaveUserId();
  const valid: Record<string, PersistedMultiOfflineSession> = {};
  for (const [gameId, candidate] of Object.entries(source)) {
    if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate)) continue;
    const entry = candidate as Partial<PersistedMultiOfflineSession>;
    if (
      entry.schemaVersion !== 2 ||
      entry.gameId !== gameId ||
      entry.userId !== currentUserId ||
      typeof entry.sessionId !== 'string' ||
      !entry.sessionId ||
      !isFreshOfflineSaveTimestamp(entry.updatedAt)
    ) {
      continue;
    }
    valid[gameId] = entry as PersistedMultiOfflineSession;
  }

  if (Object.keys(valid).length !== Object.keys(source).length) {
    writePersistedStore(valid);
  }
  return valid;
}

function writePersistedStore(byGame: Record<string, PersistedMultiOfflineSession>): void {
  const entries = Object.entries(byGame).sort((a, b) => (b[1]?.updatedAt ?? 0) - (a[1]?.updatedAt ?? 0));
  const bounded: Record<string, PersistedMultiOfflineSession> = {};
  for (const [k, v] of entries.slice(0, MAX_PERSISTED_MULTI_SESSIONS)) {
    bounded[k] = v;
  }
  if (Object.keys(bounded).length === 0) {
    removeOfflineStorage(OFFLINE_MULTI_STORAGE_KEY);
    return;
  }
  const payload: PersistedMultiSessionStore = { schemaVersion: 2, byGame: bounded };
  writeOfflineStorage(OFFLINE_MULTI_STORAGE_KEY, JSON.stringify(payload));
}

export interface MultiOfflineOptions {
  readonly gameId: GameId;
  readonly playerCount?: number;
  readonly difficulty?: Difficulty;
  readonly seed?: number;
  readonly options?: Record<string, unknown>;
}

export class MultiOfflineSession {
  readonly gameId: GameId;
  readonly difficulty: Difficulty;
  readonly playerCount: number;
  options?: Record<string, unknown>;
  private sessionId: string;
  private readonly persistenceIdentity: OfflineSaveIdentity;
  private readonly aiSeed: number;
  private state: unknown;
  private timer: number | null = null;
  private thinkingSeat: number | null = null;
  private lastThinkingDelayMs: number | null = null;
  private readonly listeners = new Set<(view: BaseView) => void>();
  private readonly rng: () => number;
  private resultRecorded = false;
  private disposed = false;
  private persistEnabled = false;

  constructor(
    opts: MultiOfflineOptions,
    restored?: {
      sessionId: string;
      userId: string | null;
      aiSeed: number;
      state: unknown;
      resultRecorded: boolean;
    },
  ) {
    this.persistenceIdentity = restored
      ? captureOfflineSaveIdentity(restored.userId)
      : captureOfflineSaveIdentity();
    const def = getGame(opts.gameId);
    this.gameId = def.meta.id;
    this.difficulty = opts.difficulty ?? getSettings().difficulty;
    const requested = opts.playerCount ?? def.meta.maxPlayers;
    this.playerCount = Math.min(def.meta.maxPlayers, Math.max(def.meta.minPlayers, requested));
    this.options = opts.options ? { ...opts.options } : undefined;

    if (restored) {
      this.sessionId = restored.sessionId;
      this.aiSeed = restored.aiSeed;
      this.state = restored.state;
      this.resultRecorded = Boolean(restored.resultRecorded);
      const viewVersion = def.view(this.state, 0).version;
      this.rng = rngFromSeed((this.aiSeed + viewVersion * 2654435761) >>> 0);
      this.scheduleBotsIfNeeded();
      return;
    }

    this.sessionId = makeMultiSessionId(this.gameId);
    this.aiSeed = opts.seed ?? randomSeedNow();
    this.rng = rngFromSeed(this.aiSeed);

    const lang = getActiveLang();
    const humanName = getSettings().playerName.trim() || (lang === 'fa' ? 'شما' : 'You');
    const botNames = lang === 'fa' ? BOT_NAMES_FA : BOT_NAMES_EN;
    const players: PlayerSpec[] = Array.from({ length: this.playerCount }, (_, seat) => ({
      id: seat === 0 ? 'human' : `bot:${seat}`,
      name: seat === 0 ? humanName : botNames[(seat - 1) % botNames.length],
      seat,
      isBot: seat > 0,
    }));

    this.state = def.create({
      players,
      seed: opts.seed,
      options: opts.options,
    });
    recordRecentGame(this.gameId);
    playCue('deal');
    this.scheduleBotsIfNeeded();
  }

  static fromPersisted(
    persisted: PersistedMultiOfflineSession,
    restoredState: unknown,
  ): MultiOfflineSession {
    return new MultiOfflineSession(
      {
        gameId: persisted.gameId,
        playerCount: persisted.playerCount,
        difficulty: persisted.difficulty,
        options: persisted.options,
      },
      {
        sessionId: persisted.sessionId,
        userId: persisted.userId,
        aiSeed: persisted.aiSeed,
        state: restoredState,
        resultRecorded: persisted.resultRecorded,
      },
    );
  }

  getSessionId(): string {
    return this.sessionId;
  }

  enablePersistence(enabled = true): void {
    this.persistEnabled = enabled;
  }

  saveToStorage(): void {
    if (!this.persistEnabled || this.disposed || !canWriteOfflineSave(this.persistenceIdentity)) return;
    const def = getGame(this.gameId);
    const view = def.view(this.state, 0);
    const byGame = readPersistedStore();
    if (view.phase === 'matchOver' || def.outcome(this.state) !== null) {
      if (this.gameId in byGame) {
        delete byGame[this.gameId];
        writePersistedStore(byGame);
      }
      return;
    }
    byGame[this.gameId] = {
      schemaVersion: 2,
      userId: this.persistenceIdentity.userId,
      sessionId: this.sessionId,
      gameId: this.gameId,
      difficulty: this.difficulty,
      playerCount: this.playerCount,
      aiSeed: this.aiSeed,
      options: this.options ? { ...this.options } : undefined,
      resultRecorded: this.resultRecorded,
      serializedState: def.serialize(this.state),
      updatedAt: Date.now(),
    };
    writePersistedStore(byGame);
  }

  getView(): BaseView {
    const base = getGame(this.gameId).view(this.state, 0);
    return {
      ...base,
      thinkingSeat: this.thinkingSeat,
      thinkingDelayMs: this.lastThinkingDelayMs,
    };
  }

  getThinkingSeat(): number | null {
    return this.thinkingSeat;
  }

  getLastThinkingDelayMs(): number | null {
    return this.lastThinkingDelayMs;
  }

  getRawState(): unknown {
    return this.state;
  }

  subscribe(listener: (view: BaseView) => void): () => void {
    this.listeners.add(listener);
    if (!this.disposed && this.timer === null) {
      this.scheduleBotsIfNeeded();
    }
    const ended = this.finishBlockedDeal();
    if (this.checkCompletion() || ended) this.saveToStorage();
    listener(this.getView());
    return () => {
      this.listeners.delete(listener);
      if (this.listeners.size === 0) {
        this.cancelPendingTimer();
      }
    };
  }

  hasPendingTimer(): boolean {
    return this.timer !== null;
  }

  isDisposed(): boolean {
    return this.disposed;
  }

  cancelPendingTimer(): void {
    if (this.timer !== null) {
      window.clearTimeout(this.timer);
      this.timer = null;
    }
    this.thinkingSeat = null;
    this.lastThinkingDelayMs = null;
  }

  private emit(): void {
    if (this.disposed) return;
    const view = this.getView();
    for (const listener of this.listeners) listener(view);
  }

  act(action: GameAction): { ok: boolean; message?: string } {
    this.cancelPendingTimer();
    const def = getGame(this.gameId);
    const result = def.act(this.state, 0, action);
    if (!result.ok) {
      playCue('error');
      this.scheduleBotsIfNeeded();
      return { ok: false, message: result.error.message };
    }
    const previousOutcome = action.type === 'undo' && this.resultRecorded ? def.outcome(this.state) : null;
    if (previousOutcome && !def.outcome(result.value)) {
      recordOfflineResult(previousOutcome.winners.includes(0), this.gameId, -1);
      this.resultRecorded = false;
    }
    this.state = result.value;
    if (action.type === 'restart' || action.type === 'setDrawCount' || action.type === 'setSuitCount') {
      this.sessionId = makeMultiSessionId(this.gameId);
      this.resultRecorded = false;
    }
    if (action.type === 'setDrawCount' && (action.drawCount === 1 || action.drawCount === 3)) {
      this.options = { ...(this.options ?? {}), drawCount: action.drawCount };
    }
    if (
      action.type === 'setSuitCount' &&
      (action.suitCount === 1 || action.suitCount === 2 || action.suitCount === 4)
    ) {
      this.options = { ...(this.options ?? {}), suitCount: action.suitCount };
    }
    this.finishBlockedDeal();
    this.playFeedbackFor(action, result.events);
    this.checkCompletion();
    this.saveToStorage();
    this.scheduleBotsIfNeeded();
    this.emit();
    return { ok: true };
  }

  /** Ask the engine's AI for a hint for seat 0 (used in Solitaire & tutorials). */
  getHint(): GameAction | null {
    const def = getGame(this.gameId);
    return def.ai(this.state, 0, 'hard', this.rng);
  }

  private playFeedbackFor(action: GameAction, events: readonly { type: string; [k: string]: unknown }[]): void {
    const suri = events.some((e) => e.suri === true);
    if (suri) {
      playCue('suri');
      return;
    }
    const captured = events.some((e) => Array.isArray(e.captured) && e.captured.length > 0);
    if (captured || action.type === 'meld' || action.type === 'wasteToFoundation' || action.type === 'tableauToFoundation') {
      playCue('capture');
      return;
    }
    if (action.type === 'draw' || action.type === 'drawStock' || action.type === 'drawDiscard') {
      playCue('flip');
      return;
    }
    playCue('play');
  }

  private finishBlockedDeal(): boolean {
    if (this.playerCount !== 1 || this.disposed) return false;
    const def = getGame(this.gameId);
    const legal = def.legalActions(this.state, 0);
    if (!legal.some((action) => action.type === 'pass') ||
        legal.some((action) => !['pass', 'undo', 'restart', 'setDrawCount', 'setSuitCount'].includes(action.type))) return false;
    const result = def.act(this.state, 0, { type: 'pass' });
    if (!result.ok) return false;
    this.state = result.value;
    return true;
  }

  private checkCompletion(): boolean {
    if (this.resultRecorded) return false;
    const def = getGame(this.gameId);
    const outcome = def.outcome(this.state);
    if (!outcome) return false;
    this.resultRecorded = true;
    const myKey = outcome.byTeam ? 0 : 0;
    const won = outcome.winners.includes(myKey);
    recordOfflineResult(won, this.gameId);
    playCue(won ? 'win' : 'lose');
    return true;
  }

  private scheduleBotsIfNeeded(): void {
    if (this.disposed) return;
    this.cancelPendingTimer();
    if (this.listeners.size === 0) return;
    const def = getGame(this.gameId);
    const view = def.view(this.state, 0);
    if (
      view.phase === 'matchOver' ||
      view.phase === 'roundOver' ||
      view.phase === 'roundEnd' ||
      view.phase === 'dealOver'
    ) {
      return;
    }

    // Find any bot seat that currently has a legal move (handles simultaneous passing in Hearts, reaction windows in Slapjack/Snap, and turn-based games).
    let botSeat: number | null = null;
    if (this.playerCount > 1) {
      // First check if a reaction window is open for a bot in Slapjack or Snap
      for (let s = 1; s < this.playerCount; s += 1) {
        const legals = def.legalActions(this.state, s);
        if (legals.some((a) => a.type === 'slap' || a.type === 'snap')) {
          botSeat = s;
          break;
        }
      }
      if (botSeat === null && view.turn !== null && view.turn > 0) {
        if (def.legalActions(this.state, view.turn).length > 0) {
          botSeat = view.turn;
        }
      } else if (botSeat === null && view.turn === null) {
        for (let s = 1; s < this.playerCount; s += 1) {
          if (def.legalActions(this.state, s).length > 0) {
            botSeat = s;
            break;
          }
        }
      }
    }
    if (botSeat === null) return;

    const scheduledVersion = view.version;
    const delay = computeAiThinkingDelayMs(this.rng);
    this.thinkingSeat = botSeat;
    this.lastThinkingDelayMs = delay;

    this.timer = window.setTimeout(() => {
      this.timer = null;
      this.thinkingSeat = null;
      if (this.disposed) return;

      // Revalidate game state version and phase before committing the AI move
      const currentView = def.view(this.state, 0);
      if (
        currentView.version !== scheduledVersion ||
        currentView.phase === 'matchOver' ||
        currentView.phase === 'roundOver' ||
        currentView.phase === 'roundEnd' ||
        currentView.phase === 'dealOver'
      ) {
        this.emit();
        return;
      }

      const currentLegals = def.legalActions(this.state, botSeat!);
      if (currentLegals.length === 0) {
        this.emit();
        return;
      }

      const action = def.ai(this.state, botSeat!, this.difficulty, this.rng);
      if (!action) {
        this.emit();
        return;
      }

      const res = def.act(this.state, botSeat!, action);
      if (res.ok) {
        this.state = res.value;
        this.playFeedbackFor(action, res.events);
        this.checkCompletion();
        this.saveToStorage();
        this.scheduleBotsIfNeeded();
        this.emit();
      } else {
        this.emit();
      }
    }, delay);
  }

  dispose(): void {
    this.disposed = true;
    this.cancelPendingTimer();
    this.listeners.clear();
  }
}

let activeMultiSession: MultiOfflineSession | null = null;

export function clearPersistedMultiSession(gameId?: GameId): void {
  if (!gameId) {
    removeOfflineStorage(OFFLINE_MULTI_STORAGE_KEY);
    return;
  }
  const byGame = readPersistedStore();
  if (gameId in byGame) {
    delete byGame[gameId];
    writePersistedStore(byGame);
  }
}

export function setActiveMultiSession(
  session: MultiOfflineSession | null,
  options: { keepPersisted?: boolean; clearGameId?: GameId } = {},
): void {
  const prevGameId = activeMultiSession?.gameId;
  if (activeMultiSession && activeMultiSession !== session) {
    activeMultiSession.dispose();
  }
  activeMultiSession = session;
  if (session) {
    session.enablePersistence(true);
    session.saveToStorage();
  } else if (!options.keepPersisted) {
    clearPersistedMultiSession(options.clearGameId ?? prevGameId);
  }
}

export function getActiveMultiSession(): MultiOfflineSession | null {
  return activeMultiSession;
}

export function restorePersistedMultiSession(gameId: GameId): MultiOfflineSession | null {
  const def = tryGetGame(gameId);
  if (!def) return null;
  const byGame = readPersistedStore();
  const entry = byGame[def.meta.id];
  if (!entry) return null;
  try {
    if (
      entry.schemaVersion !== 2 ||
      entry.userId !== getOfflineSaveUserId() ||
      !isFreshOfflineSaveTimestamp(entry.updatedAt) ||
      entry.gameId !== def.meta.id ||
      typeof entry.sessionId !== 'string' ||
      !entry.sessionId ||
      !['easy', 'medium', 'hard'].includes(entry.difficulty) ||
      typeof entry.playerCount !== 'number' ||
      entry.playerCount < def.meta.minPlayers ||
      entry.playerCount > def.meta.maxPlayers ||
      typeof entry.aiSeed !== 'number' ||
      entry.serializedState === undefined ||
      entry.serializedState === null
    ) {
      clearPersistedMultiSession(def.meta.id);
      return null;
    }
    const restoredState = def.deserialize(entry.serializedState);
    const view = def.view(restoredState, 0);
    if (
      !view ||
      typeof view.version !== 'number' ||
      !Number.isFinite(view.version) ||
      view.version < 1 ||
      !Array.isArray(view.seats) ||
      !Array.isArray(view.hand) ||
      !Array.isArray(view.legal)
    ) {
      clearPersistedMultiSession(def.meta.id);
      return null;
    }
    if (view.phase === 'matchOver' || def.outcome(restoredState) !== null) {
      clearPersistedMultiSession(def.meta.id);
      return null;
    }
    const restored = MultiOfflineSession.fromPersisted(entry, restoredState);
    setActiveMultiSession(restored);
    return restored;
  } catch {
    clearPersistedMultiSession(def.meta.id);
    return null;
  }
}

/**
 * Simulates a full browser page reload for multi-game offline sessions by
 * disposing the in-memory singleton while leaving `localStorage` intact.
 */
export function simulateMultiOfflineReloadForTest(): void {
  if (activeMultiSession) {
    activeMultiSession.dispose();
    activeMultiSession = null;
  }
}
