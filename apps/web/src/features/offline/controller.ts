import {
  createMatch,
  declareTrump,
  getMatchResult,
  mulberry32,
  playCard,
  projectFor,
  randomSeed,
  startNextRound,
  type GameState,
  type PlayerIndex,
  type PlayerView,
  type RuleErrorCode,
  type Suit,
} from '@cardarena/rules-engine';
import { chooseCard, chooseTrump, type Difficulty } from '@cardarena/ai';
import { getActiveLang, suitName, t, type StringKey } from '../../core/i18n.js';
import { playCue } from '../../core/sound.js';
import {
  computeAiThinkingDelayMs,
  recordOfflineResult,
  recordRecentGame,
} from '../../core/settings.js';
import type { SeatMeta, TableMeta } from '../game/hokm/table-view.js';
import {
  OFFLINE_HOKM_STORAGE_KEY,
  canWriteOfflineSave,
  captureOfflineSaveIdentity,
  getOfflineSaveUserId,
  isFreshOfflineSaveTimestamp,
  readOfflineStorage,
  removeOfflineStorage,
  writeOfflineStorage,
  type OfflineSaveIdentity,
} from './persistence.js';
export { OFFLINE_HOKM_STORAGE_KEY };

export const HUMAN_SEAT: PlayerIndex = 0;
const BOT_NAMES_EN = ['Rostam', 'Simin', 'Parviz'];
const BOT_NAMES_FA = ['رستم', 'سیمین', 'پرویز'];

export interface OfflineConfig {
  playerName: string;
  difficulty: Difficulty;
  targetScore: number;
  seed?: number;
}

export interface OfflineSnapshot {
  view: PlayerView;
  meta: TableMeta;
  pending: boolean;
  notice: string | null;
  finished: boolean;
}

export interface PersistedOfflineHokm {
  readonly schemaVersion: 2;
  readonly userId: string | null;
  readonly sessionId: string;
  readonly config: OfflineConfig;
  readonly matchSeed: number;
  readonly seed: number;
  readonly recorded: boolean;
  readonly state: GameState;
  readonly updatedAt: number;
}

function makeSessionId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `hokm-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export function isValidPersistedHokmState(raw: unknown): raw is GameState {
  if (!raw || typeof raw !== 'object') return false;
  const s = raw as Partial<GameState>;
  if (typeof s.version !== 'number' || !Number.isFinite(s.version) || s.version < 1) return false;
  if (
    s.phase !== 'awaitingTrump' &&
    s.phase !== 'playing' &&
    s.phase !== 'roundOver' &&
    s.phase !== 'matchOver'
  ) {
    return false;
  }
  if (!Array.isArray(s.players) || s.players.length !== 4) return false;
  if (!s.hands || typeof s.hands !== 'object') return false;
  try {
    const view = projectFor(s as GameState, HUMAN_SEAT);
    return (
      typeof view.version === 'number' &&
      Array.isArray(view.hand) &&
      Array.isArray(view.legalCardIds) &&
      Array.isArray(view.scores)
    );
  } catch {
    return false;
  }
}

const ERROR_MESSAGES: Partial<Record<RuleErrorCode, StringKey>> = {
  MUST_FOLLOW_SUIT: 'table.mustFollow',
  CARD_NOT_IN_HAND: 'common.error',
  NOT_YOUR_TURN: 'common.error',
  WRONG_PHASE: 'common.error',
  GAME_OVER: 'table.matchEnd.spectator',
};

export class OfflineGame {
  private state: GameState;
  private listeners = new Set<(snapshot: OfflineSnapshot) => void>();
  private timer: number | null = null;
  private thinkingSeat: PlayerIndex | null = null;
  private lastThinkingDelayMs: number | null = null;
  private pending = false;
  private notice: string | null;
  private recorded: boolean;
  private disposed = false;
  private seed: number;
  private matchSeed: number;
  private sessionId: string;
  private persistenceIdentity: OfflineSaveIdentity;
  private persistEnabled = false;

  constructor(
    readonly config: OfflineConfig,
    private readonly onMatchEnd?: (won: boolean) => void,
    restored?: PersistedOfflineHokm,
  ) {
    this.persistenceIdentity = restored
      ? captureOfflineSaveIdentity(restored.userId)
      : captureOfflineSaveIdentity();
    if (restored) {
      this.sessionId = restored.sessionId;
      this.seed = restored.seed;
      this.matchSeed = restored.matchSeed;
      this.recorded = Boolean(restored.recorded);
      this.notice = null;
      this.state = restored.state;
      this.schedule();
      return;
    }
    this.sessionId = makeSessionId();
    this.seed = config.seed ?? randomSeed();
    this.matchSeed = this.seed;
    this.recorded = false;
    this.notice = null;
    this.state = this.createState(config.seed);
    recordRecentGame('hokm');
    this.schedule();
  }

  static fromPersisted(
    persisted: PersistedOfflineHokm,
    onMatchEnd?: (won: boolean) => void,
  ): OfflineGame {
    return new OfflineGame(persisted.config, onMatchEnd, persisted);
  }

  getSessionId(): string {
    return this.sessionId;
  }

  enablePersistence(enabled = true): void {
    this.persistEnabled = enabled;
  }

  saveToStorage(): void {
    if (!this.persistEnabled || this.disposed || !canWriteOfflineSave(this.persistenceIdentity)) return;
    if (this.state.phase === 'matchOver') {
      removeOfflineStorage(OFFLINE_HOKM_STORAGE_KEY);
      return;
    }
    const payload: PersistedOfflineHokm = {
      schemaVersion: 2,
      userId: this.persistenceIdentity.userId,
      sessionId: this.sessionId,
      config: this.config,
      matchSeed: this.matchSeed,
      seed: this.seed,
      recorded: this.recorded,
      state: this.state,
      updatedAt: Date.now(),
    };
    writeOfflineStorage(OFFLINE_HOKM_STORAGE_KEY, JSON.stringify(payload));
  }

  private createState(seed?: number): GameState {
    const lang = getActiveLang();
    const botNames = lang === 'fa' ? BOT_NAMES_FA : BOT_NAMES_EN;
    const fallbackHuman = lang === 'fa' ? 'شما' : 'You';
    const players = [
      {
        id: 'human',
        name: this.config.playerName.trim() || fallbackHuman,
        seat: HUMAN_SEAT,
        isBot: false,
      },
      ...botNames.map((name, index) => ({
        id: `bot-${index + 1}`,
        name,
        seat: (index + 1) as PlayerIndex,
        isBot: true,
      })),
    ] as unknown as GameState['players'];
    return createMatch({
      players,
      seed,
      rules: { targetScore: this.config.targetScore },
    });
  }

  getView(): PlayerView {
    return projectFor(this.state, HUMAN_SEAT);
  }

  getRawState(): GameState {
    return this.state;
  }

  getMeta(): TableMeta {
    const players: SeatMeta[] = this.state.players.map((player) => ({
      seat: player.seat,
      name: player.seat === HUMAN_SEAT ? this.config.playerName.trim() || player.name : player.name,
      isBot: player.isBot,
      connected: true,
    }));
    return {
      source: 'offline',
      connection: 'offline',
      players,
      hostSeat: HUMAN_SEAT,
      pending: this.pending,
      notice: this.notice,
      thinkingSeat: this.thinkingSeat,
      thinkingDelayMs: this.lastThinkingDelayMs,
    };
  }

  getThinkingSeat(): PlayerIndex | null {
    return this.thinkingSeat;
  }

  getLastThinkingDelayMs(): number | null {
    return this.lastThinkingDelayMs;
  }

  snapshot(): OfflineSnapshot {
    return {
      view: this.getView(),
      meta: this.getMeta(),
      pending: this.pending,
      notice: this.notice,
      finished: this.state.phase === 'matchOver',
    };
  }

  subscribe(listener: (snapshot: OfflineSnapshot) => void): () => void {
    this.listeners.add(listener);
    if (!this.disposed && this.timer === null) {
      this.schedule();
    }
    listener(this.snapshot());
    return () => {
      this.listeners.delete(listener);
      if (this.listeners.size === 0) {
        this.clearTimer();
      }
    };
  }

  hasPendingTimer(): boolean {
    return this.timer !== null;
  }

  isDisposed(): boolean {
    return this.disposed;
  }

  private emit(): void {
    if (this.disposed) return;
    const snapshot = this.snapshot();
    for (const listener of this.listeners) listener(snapshot);
  }

  private clearTimer(): void {
    if (this.timer !== null) {
      window.clearTimeout(this.timer);
      this.timer = null;
    }
    this.thinkingSeat = null;
    this.lastThinkingDelayMs = null;
  }

  private rngFor(salt: number) {
    return mulberry32((this.matchSeed + this.state.version * 2654435761 + salt) >>> 0);
  }

  private schedule(): void {
    this.clearTimer();
    if (this.disposed || this.listeners.size === 0) return;
    const state = this.state;

    if (state.phase === 'matchOver') {
      this.pending = false;
      this.finishIfNeeded();
      this.emit();
      return;
    }
    if (state.phase === 'roundOver') {
      this.pending = false;
      this.emit();
      return;
    }
    if (state.phase === 'awaitingTrump' && state.hakem !== HUMAN_SEAT) {
      const scheduledVersion = state.version;
      const delay = computeAiThinkingDelayMs(this.rngFor(13));
      this.pending = true;
      this.thinkingSeat = state.hakem;
      this.lastThinkingDelayMs = delay;
      this.emit();
      this.timer = window.setTimeout(() => this.botDeclareTrump(scheduledVersion), delay);
      return;
    }
    if (state.phase === 'playing' && state.turn !== HUMAN_SEAT && state.turn !== null) {
      const scheduledVersion = state.version;
      const delay = computeAiThinkingDelayMs(this.rngFor(state.turn + 19));
      this.pending = true;
      this.thinkingSeat = state.turn;
      this.lastThinkingDelayMs = delay;
      this.emit();
      this.timer = window.setTimeout(() => this.botPlay(scheduledVersion), delay);
      return;
    }
    this.pending = false;
    this.emit();
  }

  private finishIfNeeded(): void {
    this.saveToStorage();
    if (this.recorded) return;
    const result = getMatchResult(this.state);
    if (!result) return;
    this.recorded = true;
    const won = result.winnerTeam === HUMAN_SEAT % 2;
    recordOfflineResult(won, 'hokm');
    playCue(won ? 'win' : 'lose');
    this.onMatchEnd?.(won);
  }

  private botDeclareTrump(scheduledVersion: number): void {
    this.timer = null;
    this.thinkingSeat = null;
    if (this.disposed) return;
    const state = this.state;
    if (
      state.version !== scheduledVersion ||
      state.phase !== 'awaitingTrump' ||
      state.hakem === HUMAN_SEAT
    ) {
      this.schedule();
      return;
    }
    const view = projectFor(state, state.hakem);
    const suit = chooseTrump(view, this.config.difficulty, this.rngFor(1));
    const result = declareTrump(state, state.hakem, suit);
    if (!result.ok) {
      this.notice = result.error.code;
      this.pending = false;
      this.emit();
      return;
    }
    this.state = result.value;
    this.saveToStorage();
    playCue('trump');
    this.schedule();
  }

  private botPlay(scheduledVersion: number): void {
    this.timer = null;
    this.thinkingSeat = null;
    if (this.disposed) return;
    const state = this.state;
    if (
      state.version !== scheduledVersion ||
      state.phase !== 'playing' ||
      state.turn === HUMAN_SEAT ||
      state.turn === null
    ) {
      this.schedule();
      return;
    }
    const seat = state.turn;
    const view = projectFor(state, seat);
    if (view.legalCardIds.length === 0) {
      this.schedule();
      return;
    }
    const decision = chooseCard(view, this.config.difficulty, this.rngFor(seat + 7));
    if (!view.legalCardIds.includes(decision.card.id)) {
      this.notice = 'AI ILLEGAL_MOVE';
      this.pending = false;
      this.emit();
      return;
    }
    const result = playCard(state, seat, decision.card.id);
    if (!result.ok) {
      // A rejected AI move is a bug; surface it instead of hiding it.
      this.notice = `AI ${result.error.code}`;
      this.pending = false;
      this.emit();
      return;
    }
    this.state = result.value;
    this.saveToStorage();
    if (result.events.some((event) => event.type === 'trickCompleted')) playCue('deal');
    else playCue('play');
    this.schedule();
  }

  playHumanCard(cardId: string): boolean {
    if (this.disposed || this.pending) return false;
    const result = playCard(this.state, HUMAN_SEAT, cardId);
    if (!result.ok) {
      if (result.error.code === 'MUST_FOLLOW_SUIT' && this.state.ledSuit) {
        this.notice = t('table.mustFollow', { suit: suitName(this.state.ledSuit) });
      } else {
        const key = ERROR_MESSAGES[result.error.code] ?? 'common.error';
        this.notice = t(key);
      }
      playCue('error');
      this.emit();
      return false;
    }
    this.notice = null;
    this.state = result.value;
    this.saveToStorage();
    if (result.events.some((event) => event.type === 'trickCompleted')) playCue('deal');
    else playCue('play');
    if (result.events.some((event) => event.type === 'roundCompleted')) {
      const summary = result.events.find((event) => event.type === 'roundCompleted');
      if (summary && summary.type === 'roundCompleted') {
        playCue(summary.summary.winningTeam === HUMAN_SEAT % 2 ? 'ready' : 'deal');
      }
    }
    this.schedule();
    return true;
  }

  declareHumanTrump(suit: Suit): boolean {
    if (this.disposed) return false;
    const result = declareTrump(this.state, HUMAN_SEAT, suit);
    if (!result.ok) {
      this.notice = t('common.error');
      this.emit();
      return false;
    }
    this.notice = null;
    this.state = result.value;
    this.saveToStorage();
    playCue('trump');
    this.schedule();
    return true;
  }

  nextRound(): boolean {
    if (this.state.phase !== 'roundOver') return false;
    this.seed = randomSeed();
    const result = startNextRound(this.state);
    if (!result.ok) {
      this.notice = t('common.error');
      this.emit();
      return false;
    }
    this.state = result.value;
    this.notice = null;
    this.saveToStorage();
    playCue('deal');
    this.schedule();
    return true;
  }

  restart(): void {
    this.clearTimer();
    this.recorded = false;
    this.notice = null;
    this.sessionId = makeSessionId();
    this.seed = randomSeed();
    this.matchSeed = this.seed;
    this.state = this.createState();
    this.saveToStorage();
    this.emit();
    this.schedule();
  }

  dispose(): void {
    this.disposed = true;
    this.clearTimer();
    this.listeners.clear();
  }
}

/* -------------------------------------------------------------------------
   Module-level active game + localStorage persistence so both route navigation
   and full browser refreshes restore the active Hokm match cleanly.
   ------------------------------------------------------------------------- */
let active: OfflineGame | null = null;

export function clearPersistedOfflineGame(): void {
  removeOfflineStorage(OFFLINE_HOKM_STORAGE_KEY);
}

export function setActiveOfflineGame(
  game: OfflineGame | null,
  options: { keepPersisted?: boolean } = {},
): void {
  if (active && active !== game) {
    active.dispose();
  }
  active = game;
  if (game) {
    game.enablePersistence(true);
    game.saveToStorage();
  } else if (!options.keepPersisted) {
    clearPersistedOfflineGame();
  }
}

export function getActiveOfflineGame(): OfflineGame | null {
  return active;
}

export function restorePersistedOfflineGame(
  onMatchEnd?: (won: boolean) => void,
): OfflineGame | null {
  const raw = readOfflineStorage(OFFLINE_HOKM_STORAGE_KEY);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<PersistedOfflineHokm>;
    if (
      parsed?.schemaVersion !== 2 ||
      (parsed.userId !== null && (typeof parsed.userId !== 'string' || !parsed.userId)) ||
      parsed.userId !== getOfflineSaveUserId() ||
      !isFreshOfflineSaveTimestamp(parsed.updatedAt) ||
      typeof parsed.sessionId !== 'string' ||
      !parsed.sessionId ||
      !parsed.config ||
      typeof parsed.config.playerName !== 'string' ||
      !['easy', 'medium', 'hard'].includes(parsed.config.difficulty) ||
      typeof parsed.config.targetScore !== 'number' ||
      !Number.isFinite(parsed.config.targetScore) ||
      typeof parsed.matchSeed !== 'number' ||
      !Number.isFinite(parsed.matchSeed) ||
      typeof parsed.seed !== 'number' ||
      !Number.isFinite(parsed.seed) ||
      typeof parsed.recorded !== 'boolean' ||
      !isValidPersistedHokmState(parsed.state)
    ) {
      clearPersistedOfflineGame();
      return null;
    }
    if (parsed.state.phase === 'matchOver') {
      clearPersistedOfflineGame();
      return null;
    }
    const restored = OfflineGame.fromPersisted(parsed as PersistedOfflineHokm, onMatchEnd);
    setActiveOfflineGame(restored);
    return restored;
  } catch {
    clearPersistedOfflineGame();
    return null;
  }
}

/**
 * Simulates a full browser page reload for offline Hokm by disposing the
 * in-memory singleton while leaving `localStorage` persistence intact.
 */
export function simulateOfflineHokmReloadForTest(): void {
  if (active) {
    active.dispose();
    active = null;
  }
}
