/**
 * Room lifecycle + authoritative multi-game match application.
 *
 * Rooms live in memory (single-node modular monolith); durable outcomes are
 * written to PostgreSQL. Every game transition is applied here, never by clients.
 * Hokm rooms continue to expose the original `PlayerView` wire format so
 * existing clients and tests remain 100% compatible; rooms created for any of
 * the other online games (`pasur`, `spades`, `hearts`, `rummy`, `crazy-eights`,
 * `go-fish`, `sevens`, `blackjack`) run through the registered `@cardarena/games`
 * engine and project per-seat `BaseView` payloads with zero hidden-card leakage.
 */
import { randomInt, randomUUID } from 'node:crypto';
import {
  COMMITMENT_DOMAIN,
  computeDealCommitment,
  constantTimeEqualHex,
  createDeck,
  createMatch,
  declareTrump,
  deriveCommittedDeck,
  generateShuffleSeedHex,
  isValidHex256,
  playCard as enginePlayCard,
  projectFor,
  startNextRound,
  verifyDealCommitment,
  type Card,
  type DealCommitmentContext,
  type DealCommitmentVerificationInput,
  type GameState,
  type PlayerIndex,
  type PlayerView,
  type RuleErrorCode,
  type Suit,
} from '@cardarena/rules-engine';
import { chooseCard, chooseTrump } from '@cardarena/ai';
import {
  PRIMARY_RELEASE_GAME_IDS,
  createSpiderDeck104,
  createUnshuffledCanastaDeck108,
  createUnshuffledPinochleDeck48,
  tryGetGame,
  type BaseView,
  type GameAction,
  type GameId,
} from '@cardarena/games';
import { ROOM_CODE_ALPHABET, ROOM_CODE_LENGTH, type RoomState } from '@cardarena/protocol';
import type { AuthUser } from './features/auth/auth-service.js';
import type { ServerConfig } from './config.js';
import type { Db, SqlExecutor } from './db.js';
import { AppError } from './errors.js';
import { log } from './logger.js';
import { RateLimiter } from './rateLimit.js';
import { invalidateLeaderboardCache } from './stats.js';

export type RoomStatus = RoomState['status'];

export interface Seat {
  userId: string;
  displayName: string;
  seat: PlayerIndex;
  ready: boolean;
  connected: boolean;
  joinedAt: string;
  disconnectedAt?: string | null;
  consecutiveTimeouts?: number;
  afk?: boolean;
}

export interface Room {
  code: string;
  gameType: GameId;
  hostUserId: string;
  status: RoomStatus;
  seats: (Seat | null)[];
  /** Authoritative Hokm state when `gameType === 'hokm'`. */
  game: GameState | null;
  /** Authoritative generic state for non-Hokm games. */
  engineState: { version: number; [key: string]: unknown } | null;
  /** Synthesized match-over outcome when a non-Hokm match ends via forfeit. */
  forfeitOutcome?: {
    winners: readonly number[];
    scores: readonly number[];
    byTeam: boolean;
    summary: { en: string; fa: string };
  } | null;
  gameId: string | null;
  moveCount: number;
  eventSeq: number;
  createdAt: string;
  updatedAt: string;
  lastActivity: number;
  resultSaved: boolean;
  startedAt: string | null;
}

const TARGET_SCORE = 7;
const MAX_RETAINED_DEAL_SECRETS = 2_000;

export function getCanonicalBaseDeckForGame(gameType: string): readonly Card[] {
  if (gameType === 'pinochle') {
    return createUnshuffledPinochleDeck48();
  }
  if (gameType === 'canasta') {
    return createUnshuffledCanastaDeck108();
  }
  if (gameType === 'spider-solitaire') {
    return createSpiderDeck104(1);
  }
  return createDeck();
}

export interface RoundDealSecret {
  readonly roundNumber: number;
  readonly shuffleSeedHex: string;
  readonly deck: readonly Card[];
  readonly dealCommitment: string;
}

export interface RoundCommitmentSummary {
  readonly roundNumber: number;
  readonly dealCommitment: string;
  readonly canonicalCardCount: number;
  readonly verified: boolean;
}

interface MatchDealSecret {
  readonly matchId: string;
  readonly roomCode: string;
  readonly gameType: string;
  readonly roundNumber: number;
  readonly shuffleSeedHex: string;
  readonly deck: readonly Card[];
  readonly dealCommitment: string;
  readonly rounds: RoundDealSecret[];
  readonly participantIds: ReadonlySet<string>;
  status: 'active' | 'completed';
  verifiedAt?: string;
}

export interface MatchDealVerificationSummary {
  readonly matchId: string;
  readonly roomCode: string;
  readonly game: string;
  readonly roundNumber: number;
  readonly commitmentScheme: string;
  readonly dealCommitment: string;
  readonly verified: boolean;
  readonly canonicalCardCount: number;
  readonly roundCommitments?: readonly RoundCommitmentSummary[];
}

function nowIso(): string {
  return new Date().toISOString();
}

export class RoomService {
  private rooms = new Map<string, Room>();
  private userRoom = new Map<string, string>();
  private codesInUse = new Set<string>();
  private roomLocks = new Map<string, Promise<unknown>>();
  private dealSecrets = new Map<string, MatchDealSecret>();
  private turnTimers = new Map<string, NodeJS.Timeout>();
  private disconnectTimers = new Map<string, NodeJS.Timeout>();
  private listeners = new Set<(code: string) => void>();
  private sweeper: NodeJS.Timeout | null = null;
  private roomJoinLimiter: RateLimiter;

  constructor(
    private readonly db: Db,
    private readonly config: ServerConfig,
  ) {
    this.roomJoinLimiter = new RateLimiter({
      windowMs: 60_000,
      max: config.rateLimits.roomJoinsPerMinute ?? 15,
    });
    this.sweeper = setInterval(() => {
      this.cleanupIdleRooms().catch((error) => {
        log.warn('room.cleanup_failed', { message: (error as Error).message });
      });
    }, 60_000);
    this.sweeper.unref?.();
  }

  checkRoomJoinRateLimit(userId: string, ip = 'unknown'): void {
    const userKey = `roomJoinUser:${userId}`;
    const ipKey = `roomJoinIp:${ip}`;
    const userOk = this.roomJoinLimiter.hit(userKey);
    const ipOk = this.roomJoinLimiter.hit(ipKey);
    if (!userOk || !ipOk) {
      const retryAfter = Math.max(
        this.roomJoinLimiter.retryAfterSeconds(userKey),
        this.roomJoinLimiter.retryAfterSeconds(ipKey),
      );
      throw AppError.tooMany(
        'Too many room join attempts; please wait before trying again',
        retryAfter,
      );
    }
  }

  /**
   * Serializes asynchronous operations targeting the same room code so
   * concurrent actions, joins, starts, forfeits, and idle cleanups never
   * interleave across `await` boundaries.
   */
  private async withRoomLock<T>(code: string, fn: () => Promise<T>): Promise<T> {
    const key = code.toUpperCase();
    const prev = this.roomLocks.get(key) ?? Promise.resolve();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const chain = prev.then(() => gate);
    this.roomLocks.set(key, chain);
    await prev;
    try {
      return await fn();
    } finally {
      release();
      if (this.roomLocks.get(key) === chain) {
        this.roomLocks.delete(key);
      }
    }
  }

  onRoomChanged(listener: (code: string) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private notify(code: string): void {
    for (const listener of this.listeners) listener(code);
  }

  private generateCode(): string {
    for (let attempt = 0; attempt < 50; attempt += 1) {
      let code = '';
      for (let i = 0; i < ROOM_CODE_LENGTH; i += 1) {
        code += ROOM_CODE_ALPHABET[randomInt(ROOM_CODE_ALPHABET.length)];
      }
      if (!this.codesInUse.has(code) && !this.rooms.has(code)) return code;
    }
    throw new AppError(500, 'INTERNAL', 'Could not allocate a room code');
  }

  isGameEnabled(gameId: string): boolean {
    const enabled = this.config.enabledGames ?? PRIMARY_RELEASE_GAME_IDS;
    return enabled.includes(gameId as GameId);
  }

  async createRoom(user: AuthUser, options: { gameType?: string } = {}): Promise<Room> {
    const existing = this.getRoomForUser(user.id);
    if (existing && existing.status === 'finished') {
      await this.leaveRoom(user.id);
    } else if (existing && existing.status !== 'closed') {
      throw AppError.conflict('ALREADY_STARTED', 'You are already seated in a room');
    }
    const requestedType = (options.gameType ?? 'hokm') as GameId;
    const def = tryGetGame(requestedType);
    if (!def) {
      throw AppError.badRequest('VALIDATION', `Unknown game "${requestedType}"`);
    }
    if (!this.isGameEnabled(def.meta.id)) {
      throw new AppError(400, 'GAME_DISABLED', `Game "${def.meta.id}" is not enabled on this server`);
    }
    if (!def.meta.online) {
      throw new AppError(400, 'INVALID_STATE', `${def.meta.name.en} is a single-player offline game`);
    }

    const code = this.generateCode();
    const timestamp = nowIso();
    const room: Room = {
      code,
      gameType: def.meta.id,
      hostUserId: user.id,
      status: 'waiting',
      seats: [
        {
          userId: user.id,
          displayName: user.displayName,
          seat: 0,
          ready: false,
          connected: true,
          joinedAt: timestamp,
        },
        null,
        null,
        null,
      ],
      game: null,
      engineState: null,
      gameId: null,
      moveCount: 0,
      eventSeq: 0,
      createdAt: timestamp,
      updatedAt: timestamp,
      lastActivity: Date.now(),
      resultSaved: false,
      startedAt: null,
    };
    this.rooms.set(code, room);
    this.userRoom.set(user.id, code);
    this.codesInUse.add(code);
    try {
      await this.db.query(
        `INSERT INTO rooms (id, code, game, host_user_id, status, created_at, updated_at)
         VALUES ($1, $2, $3, $4, 'waiting', $5, $6)`,
        [randomUUID(), code, room.gameType, user.id, timestamp, timestamp],
      );
    } catch (error) {
      this.rooms.delete(code);
      this.userRoom.delete(user.id);
      this.codesInUse.delete(code);
      throw error;
    }
    log.info('room.created', { code, gameType: room.gameType, hostUserId: user.id });
    this.notify(code);
    return room;
  }

  getRoom(code: string): Room | null {
    return this.rooms.get(code.toUpperCase()) ?? null;
  }

  getRoomForUser(userId: string): Room | null {
    const code = this.userRoom.get(userId);
    return code ? this.rooms.get(code) ?? null : null;
  }

  requireRoomForUser(userId: string): Room {
    const room = this.getRoomForUser(userId);
    if (!room) throw new AppError(404, 'ROOM_NOT_FOUND', 'You are not in a room');
    return room;
  }

  private canRoomBeReady(room: Room): boolean {
    const def = tryGetGame(room.gameType)!;
    const occupied = room.seats.filter((s): s is Seat => s !== null);
    if (occupied.length < def.meta.minPlayers || occupied.length > def.meta.maxPlayers) return false;
    if (room.gameType === 'pasur' && occupied.length === 3) return false;
    return occupied.every((s) => s.ready);
  }

  async joinRoom(codeRaw: string, user: AuthUser): Promise<Room> {
    const code = codeRaw.trim().toUpperCase();
    const initialRoom = this.getRoom(code);
    if (!initialRoom) throw new AppError(404, 'ROOM_NOT_FOUND', 'No room with that code');
    if (initialRoom.status === 'closed') throw new AppError(409, 'ALREADY_STARTED', 'That room is closed');

    const otherRoom = this.getRoomForUser(user.id);
    if (otherRoom && otherRoom.code !== code && otherRoom.status !== 'closed') {
      if (otherRoom.status === 'playing') {
        throw AppError.conflict('ALREADY_STARTED', 'You are already seated in an active match');
      }
      await this.leaveRoom(user.id);
    }

    return this.withRoomLock(code, async () => {
      const room = this.getRoom(code);
      if (!room) throw new AppError(404, 'ROOM_NOT_FOUND', 'No room with that code');
      if (room.status === 'closed') throw new AppError(409, 'ALREADY_STARTED', 'That room is closed');

      const existingSeat = room.seats.find((seat) => seat?.userId === user.id);
      if (existingSeat) {
        existingSeat.connected = true;
        existingSeat.displayName = user.displayName;
        room.lastActivity = Date.now();
        this.userRoom.set(user.id, room.code);
        this.notify(room.code);
        return room;
      }

      if (room.status === 'playing' || room.status === 'finished') {
        throw new AppError(409, 'ALREADY_STARTED', 'That match has already started');
      }
      const def = tryGetGame(room.gameType)!;
      const occupiedCount = room.seats.filter((s) => s !== null).length;
      const emptyIndex = room.seats.findIndex((seat) => seat === null);
      if (emptyIndex < 0 || occupiedCount >= def.meta.maxPlayers) {
        throw new AppError(409, 'ROOM_FULL', 'That room is full');
      }
      room.seats[emptyIndex] = {
        userId: user.id,
        displayName: user.displayName,
        seat: emptyIndex as PlayerIndex,
        ready: false,
        connected: true,
        joinedAt: nowIso(),
      };
      room.status = this.canRoomBeReady(room) ? 'ready' : 'waiting';
      room.updatedAt = nowIso();
      room.lastActivity = Date.now();
      this.userRoom.set(user.id, room.code);
      await this.logRoomUpdate(room);
      log.info('room.joined', { code: room.code, userId: user.id, seat: emptyIndex });
      this.notify(room.code);
      return room;
    });
  }

  setReady(userId: string, ready: boolean): Room {
    const room = this.requireRoomForUser(userId);
    if (room.status === 'playing' || room.status === 'finished') {
      throw AppError.conflict('ALREADY_STARTED', 'The match has already started');
    }
    const seat = room.seats.find((candidate) => candidate?.userId === userId);
    if (!seat) throw new AppError(403, 'NOT_IN_ROOM', 'You do not hold a seat in this room');
    seat.ready = ready;
    room.status = this.canRoomBeReady(room) ? 'ready' : 'waiting';
    room.updatedAt = nowIso();
    room.lastActivity = Date.now();
    this.notify(room.code);
    return room;
  }

  setConnected(userId: string, connected: boolean): Room | null {
    const room = this.getRoomForUser(userId);
    if (!room) return null;
    const seat = room.seats.find((candidate) => candidate?.userId === userId);
    if (!seat) return room;

    if (connected) {
      this.clearDisconnectTimer(room.code, userId);
      seat.disconnectedAt = null;
      seat.afk = false;
    } else if (seat.connected) {
      seat.disconnectedAt = nowIso();
      if (room.status === 'playing' && !room.resultSaved) {
        this.scheduleDisconnectTimer(room, userId);
      }
    }

    if (seat.connected === connected) return room;
    seat.connected = connected;
    room.lastActivity = Date.now();
    if (room.status === 'playing' && !room.resultSaved && this.getPendingActorSeat(room) === seat.seat) {
      this.scheduleTurnTimer(room);
    }
    log.info('room.presence', { code: room.code, userId, connected, disconnectedAt: seat.disconnectedAt ?? null });
    this.notify(room.code);
    return room;
  }

  activeTimerCount(): { turnTimers: number; disconnectTimers: number; sweeper: number } {
    return {
      turnTimers: this.turnTimers.size,
      disconnectTimers: this.disconnectTimers.size,
      sweeper: this.sweeper ? 1 : 0,
    };
  }

  private clearTurnTimer(code: string): void {
    const key = code.toUpperCase();
    const timer = this.turnTimers.get(key);
    if (timer) {
      clearTimeout(timer);
      this.turnTimers.delete(key);
    }
  }

  private clearDisconnectTimer(code: string, userId: string): void {
    const key = `${code.toUpperCase()}:${userId}`;
    const timer = this.disconnectTimers.get(key);
    if (timer) {
      clearTimeout(timer);
      this.disconnectTimers.delete(key);
    }
  }

  private clearRoomTimers(code: string): void {
    const normalized = code.toUpperCase();
    this.clearTurnTimer(normalized);
    const prefix = `${normalized}:`;
    for (const [key, timer] of this.disconnectTimers.entries()) {
      if (key.startsWith(prefix)) {
        clearTimeout(timer);
        this.disconnectTimers.delete(key);
      }
    }
  }

  private scheduleDisconnectTimer(room: Room, userId: string): void {
    this.clearDisconnectTimer(room.code, userId);
    const graceSec = this.config.reconnectGraceSeconds ?? 60;
    if (graceSec <= 0 || room.status !== 'playing' || room.resultSaved) return;
    const key = `${room.code.toUpperCase()}:${userId}`;
    const delayMs = Math.max(10, Math.round(graceSec * 1000));
    const timer = setTimeout(() => {
      this.disconnectTimers.delete(key);
      this.handleDisconnectGraceExpired(room.code, userId).catch((error) => {
        log.warn('room.disconnect_grace_failed', {
          code: room.code,
          userId,
          message: (error as Error).message,
        });
      });
    }, delayMs);
    timer.unref?.();
    this.disconnectTimers.set(key, timer);
  }

  private async handleDisconnectGraceExpired(code: string, userId: string): Promise<void> {
    const room = this.getRoom(code);
    if (!room || room.status !== 'playing' || room.resultSaved) return;
    const seat = room.seats.find((candidate) => candidate?.userId === userId);
    if (!seat || seat.connected) return;
    log.info('room.disconnect_grace_expired', { code: room.code, userId, seat: seat.seat });
    await this.leaveRoom(userId);
  }

  getPendingActorSeat(room: Room): PlayerIndex | null {
    if (room.status !== 'playing' || room.resultSaved) return null;
    if (room.gameType === 'hokm') {
      if (!room.game) return null;
      if (room.game.phase === 'awaitingTrump') return room.game.hakem;
      if (room.game.phase === 'playing') return room.game.turn;
      if (room.game.phase === 'roundOver') {
        return room.seats.find((s): s is Seat => s !== null)?.seat ?? 0;
      }
      return null;
    }
    if (!room.engineState) return null;
    const def = tryGetGame(room.gameType);
    if (!def || def.outcome(room.engineState)) return null;
    const v0 = def.view(room.engineState, 0);
    if (typeof v0.turn === 'number' && room.seats[v0.turn]) {
      const vt = def.view(room.engineState, v0.turn);
      if (vt.legal.length > 0) return v0.turn as PlayerIndex;
    }
    const candidates = room.seats.filter(
      (s): s is Seat => s !== null && def.view(room.engineState!, s.seat).legal.length > 0,
    );
    if (candidates.length === 0) return null;
    const afkCandidate = candidates.find((s) => !s.connected || s.afk || (s.consecutiveTimeouts ?? 0) > 0);
    return (afkCandidate ?? candidates[0]!).seat;
  }

  private isRoundTransitionPhase(room: Room): boolean {
    if (room.gameType === 'hokm') {
      return room.game?.phase === 'roundOver';
    }
    const phase = (room.engineState as { phase?: unknown } | null)?.phase;
    return phase === 'roundOver' || phase === 'dealOver' || phase === 'roundEnd';
  }

  private scheduleTurnTimer(room: Room): void {
    this.clearTurnTimer(room.code);
    if (room.status !== 'playing' || room.resultSaved) return;
    const turnSec = this.config.turnTimeoutSeconds ?? 35;
    if (turnSec <= 0) return;
    const actorSeat = this.getPendingActorSeat(room);
    if (actorSeat === null) return;
    const seat = room.seats[actorSeat];
    const isTransition = this.isRoundTransitionPhase(room);
    const isFast =
      isTransition || Boolean(seat && (!seat.connected || seat.afk || (seat.consecutiveTimeouts ?? 0) > 0));
    const afkSec = this.config.afkTurnTimeoutSeconds ?? 5;
    const effectiveSec = isFast ? Math.min(turnSec, afkSec > 0 ? afkSec : turnSec) : turnSec;
    const delayMs = Math.max(10, Math.round(effectiveSec * 1000));
    const expectedVersion = room.game?.version ?? room.engineState?.version ?? 0;
    const key = room.code.toUpperCase();
    const timer = setTimeout(() => {
      this.turnTimers.delete(key);
      this.handleTurnTimeout(room.code, expectedVersion, actorSeat).catch((error) => {
        log.warn('room.turn_timeout_failed', {
          code: room.code,
          message: (error as Error).message,
        });
      });
    }, delayMs);
    timer.unref?.();
    this.turnTimers.set(key, timer);
  }

  private async handleTurnTimeout(
    code: string,
    expectedVersion: number,
    _expectedSeat: PlayerIndex,
  ): Promise<void> {
    await this.withRoomLock(code, async () => {
      const room = this.getRoom(code);
      if (!room || room.status !== 'playing' || room.resultSaved) return;
      const currentVersion = room.game?.version ?? room.engineState?.version ?? -1;
      if (currentVersion !== expectedVersion) return;

      const actorSeat = this.getPendingActorSeat(room);
      if (actorSeat === null) return;
      const seat = room.seats[actorSeat];
      const isTransition = this.isRoundTransitionPhase(room);
      if (!isTransition && seat) {
        seat.consecutiveTimeouts = (seat.consecutiveTimeouts ?? 0) + 1;
        if (seat.consecutiveTimeouts >= (this.config.maxConsecutiveAfkTurns ?? 3)) {
          seat.afk = true;
        }
      }

      if (room.gameType === 'hokm' && room.game) {
        if (room.game.phase === 'awaitingTrump') {
          const view = projectFor(room.game, actorSeat);
          const suit = chooseTrump(view, 'medium');
          const res = declareTrump(room.game, actorSeat, suit);
          if (!res.ok) return;
          room.game = res.value;
          room.moveCount += 1;
          await this.recordMoveEvent(
            room,
            actorSeat,
            'ai',
            { type: 'declareTrump', suit },
            room.game.version,
          );
          log.info('room.turn_timeout_fallback', {
            code: room.code,
            game: 'hokm',
            seat: actorSeat,
            action: 'declareTrump',
            suit,
          });
          await this.afterGameChange(room);
          return;
        }
        if (room.game.phase === 'playing') {
          const view = projectFor(room.game, actorSeat);
          const decision = chooseCard(view, 'medium');
          const res = enginePlayCard(room.game, actorSeat, decision.card.id);
          if (!res.ok) return;
          room.game = res.value;
          room.moveCount += 1;
          await this.recordMoveEvent(
            room,
            actorSeat,
            'ai',
            { type: 'playCard', cardId: decision.card.id },
            room.game.version,
          );
          log.info('room.turn_timeout_fallback', {
            code: room.code,
            game: 'hokm',
            seat: actorSeat,
            action: 'playCard',
            cardId: decision.card.id,
          });
          await this.afterGameChange(room);
          return;
        }
        if (room.game.phase === 'roundOver') {
          await this.advanceHokmRoundUnlocked(room);
          return;
        }
        return;
      }

      if (room.engineState) {
        const def = tryGetGame(room.gameType);
        if (!def) return;
        const view = def.view(room.engineState, actorSeat);
        if (view.legal.length === 0) return;
        const aiAction = def.ai(room.engineState, actorSeat, 'medium', Math.random) ?? view.legal[0]!;
        const res = def.act(room.engineState, actorSeat, aiAction);
        const chosenAction = res.ok ? aiAction : view.legal[0]!;
        const applied = res.ok ? res : def.act(room.engineState, actorSeat, chosenAction);
        if (!applied.ok) return;
        room.engineState = applied.value as { version: number; [key: string]: unknown };
        room.moveCount += 1;
        room.updatedAt = nowIso();
        room.lastActivity = Date.now();
        await this.recordMoveEvent(
          room,
          actorSeat,
          'ai',
          chosenAction as unknown as Record<string, unknown>,
          room.engineState.version,
        );
        log.info('room.turn_timeout_fallback', {
          code: room.code,
          game: room.gameType,
          seat: actorSeat,
          action: aiAction.type,
        });
        const outcome = def.outcome(room.engineState);
        if (outcome && !room.resultSaved) {
          await this.finalizeGenericMatch(room, outcome.scores, outcome.winners, outcome.byTeam, 'completed');
        } else {
          this.scheduleTurnTimer(room);
        }
        this.notify(room.code);
      }
    });
  }

  hasMetValidMatchThreshold(room: Room, nowMs = Date.now()): boolean {
    const minMoves = Math.max(0, this.config.minValidMatchMoves ?? 4);
    const minSeconds = Math.max(0, this.config.minValidMatchSeconds ?? 30);
    const startedAtMs = room.startedAt ? Date.parse(room.startedAt) : nowMs;
    const elapsedSeconds = Number.isFinite(startedAtMs)
      ? Math.max(0, (nowMs - startedAtMs) / 1000)
      : 0;
    return room.moveCount >= minMoves && elapsedSeconds >= minSeconds;
  }

  async leaveRoom(userId: string): Promise<{ room: Room | null; closed: boolean }> {
    const initialRoom = this.getRoomForUser(userId);
    if (!initialRoom) return { room: null, closed: false };
    return this.withRoomLock(initialRoom.code, async () => {
      const room = this.getRoomForUser(userId);
      if (!room) return { room: null, closed: false };
      const seatIndex = room.seats.findIndex((seat) => seat?.userId === userId);
      if (seatIndex < 0) {
        this.userRoom.delete(userId);
        return { room, closed: false };
      }

      if (room.status === 'playing') {
        const activeSeatsBeforeLeave = room.seats.filter((seat): seat is Seat => seat !== null);
        const playerCount = activeSeatsBeforeLeave.length;
        const def = tryGetGame(room.gameType);
        const isTeamGame =
          room.gameType === 'hokm' ||
          (room.gameType === 'pasur' && playerCount === 4) ||
          (Boolean(def?.meta.teamPlay) && playerCount === 4);
        const thresholdMet = this.hasMetValidMatchThreshold(room);
        const forfeitingTeam = seatIndex % 2;
        const winnerTeam = (1 - forfeitingTeam) as 0 | 1;
        const nextSeats = room.seats.slice();
        nextSeats[seatIndex] = null;
        const remainingAfterForfeit = nextSeats.filter((seat): seat is Seat => seat !== null);

        if (!thresholdMet) {
          // Early abandonment before MIN_VALID_MATCH_MOVES / MIN_VALID_MATCH_SECONDS -> void match.
          if (room.gameType === 'hokm') {
            await this.finalizeMatch(room, null, 'abandoned', {
              status: 'void',
              voidReason: 'insufficient_progress',
              forfeitedSeats: [seatIndex],
            });
            if (room.game) {
              room.game = {
                ...room.game,
                version: room.game.version + 1,
                phase: 'matchOver',
                turn: null,
              };
            }
          } else {
            const maybeScores = (room.engineState as { scores?: unknown } | null)?.scores;
            const rawScores = Array.isArray(maybeScores) ? (maybeScores as number[]) : [0, 0];
            await this.finalizeGenericMatch(room, rawScores, [], isTeamGame, 'abandoned', {
              status: 'void',
              voidReason: 'insufficient_progress',
              forfeitedSeats: [seatIndex],
            });
            if (room.engineState) {
              room.engineState = {
                ...room.engineState,
                version: room.engineState.version + 1,
              };
            }
            room.forfeitOutcome = {
              winners: [],
              scores: rawScores,
              byTeam: isTeamGame,
              summary: {
                en: 'Match voided due to early departure.',
                fa: 'مسابقه به دلیل خروج زودهنگام باطل شد.',
              },
            };
          }
        } else if (room.gameType === 'hokm') {
          await this.finalizeMatch(room, winnerTeam, 'forfeit', {
            status: 'completed',
            voidReason: null,
            forfeitedSeats: [seatIndex],
          });
          if (room.game) {
            room.game = {
              ...room.game,
              version: room.game.version + 1,
              phase: 'matchOver',
              turn: null,
              result: {
                winnerTeam,
                scores: room.game.scores,
                roundsPlayed: Math.max(1, room.game.roundHistory.length),
                completedAtVersion: room.game.version + 1,
              },
            };
          }
        } else if (isTeamGame) {
          const maybeScores = (room.engineState as { scores?: unknown } | null)?.scores;
          const rawScores = Array.isArray(maybeScores) ? (maybeScores as number[]) : [0, 0];
          await this.finalizeGenericMatch(room, rawScores, [winnerTeam], true, 'forfeit', {
            status: 'completed',
            voidReason: null,
            forfeitedSeats: [seatIndex],
          });
          if (room.engineState) {
            room.engineState = {
              ...room.engineState,
              version: room.engineState.version + 1,
            };
          }
          room.forfeitOutcome = {
            winners: [winnerTeam],
            scores: rawScores,
            byTeam: true,
            summary: {
              en: 'Match ended by opponent team forfeit.',
              fa: 'مسابقه با انصراف تیم حریف پایان یافت.',
            },
          };
        } else if (playerCount === 2 && remainingAfterForfeit.length === 1) {
          // 2-player head-to-head match after minimum progress threshold: remaining player wins by forfeit.
          const remainingWinner = [remainingAfterForfeit[0]!.seat];
          const maybeScores = (room.engineState as { scores?: unknown } | null)?.scores;
          const rawScores = Array.isArray(maybeScores) ? (maybeScores as number[]) : [0, 0];
          await this.finalizeGenericMatch(room, rawScores, remainingWinner, false, 'forfeit', {
            status: 'completed',
            voidReason: null,
            forfeitedSeats: [seatIndex],
          });
          if (room.engineState) {
            room.engineState = {
              ...room.engineState,
              version: room.engineState.version + 1,
            };
          }
          room.forfeitOutcome = {
            winners: remainingWinner,
            scores: rawScores,
            byTeam: false,
            summary: {
              en: 'Match ended by opponent forfeit.',
              fa: 'مسابقه با انصراف حریف پایان یافت.',
            },
          };
        } else {
          // 3+ player Free-For-All match abandonment: do NOT grant free wins to every remaining player.
          const maybeScores = (room.engineState as { scores?: unknown } | null)?.scores;
          const rawScores = Array.isArray(maybeScores) ? (maybeScores as number[]) : [0, 0];
          await this.finalizeGenericMatch(room, rawScores, [], false, 'abandoned', {
            status: 'void',
            voidReason: 'ffa_abandonment',
            forfeitedSeats: [seatIndex],
          });
          if (room.engineState) {
            room.engineState = {
              ...room.engineState,
              version: room.engineState.version + 1,
            };
          }
          room.forfeitOutcome = {
            winners: [],
            scores: rawScores,
            byTeam: false,
            summary: {
              en: 'Match voided after a player abandoned the free-for-all table.',
              fa: 'مسابقه به دلیل خروج یکی از بازیکنان باطل شد.',
            },
          };
        }

        this.clearRoomTimers(room.code);
        this.userRoom.delete(userId);
        room.seats = nextSeats;
        if (room.hostUserId === userId && remainingAfterForfeit.length > 0) {
          room.hostUserId = remainingAfterForfeit[0].userId;
        }
        room.status = 'finished';
        room.updatedAt = nowIso();
        await this.logRoomUpdate(room);
        log.info('room.forfeit', { code: room.code, userId, thresholdMet, moveCount: room.moveCount });
        this.notify(room.code);
        return { room, closed: true };
      }

      this.clearDisconnectTimer(room.code, userId);
      this.userRoom.delete(userId);
      room.seats[seatIndex] = null;
      room.updatedAt = nowIso();
      room.lastActivity = Date.now();

      const remaining = room.seats.filter((seat): seat is Seat => seat !== null);
      if (remaining.length === 0) {
        await this.closeRoomUnlocked(room, 'empty');
        return { room, closed: true };
      }
      if (room.hostUserId === userId) {
        room.hostUserId = remaining[0].userId;
      }
      if (room.status === 'ready') {
        room.status = this.canRoomBeReady(room) ? 'ready' : 'waiting';
      }
      log.info('room.left', { code: room.code, userId });
      this.notify(room.code);
      return { room, closed: false };
    });
  }

  async startMatch(userId: string, options: { seed?: unknown } = {}): Promise<Room> {
    if (options && typeof options === 'object' && options.seed !== undefined) {
      throw AppError.badRequest(
        'VALIDATION',
        'Client-controlled shuffle seeds are forbidden for authoritative online matches',
      );
    }
    const initialRoom = this.requireRoomForUser(userId);
    return this.withRoomLock(initialRoom.code, async () => {
      const room = this.requireRoomForUser(userId);
      if (room.hostUserId !== userId) throw new AppError(403, 'FORBIDDEN', 'Only the host can start the match');
      if (room.status === 'playing' || room.status === 'finished' || room.status === 'closed') {
        throw AppError.conflict('ALREADY_STARTED', 'The match has already started');
      }

      const def = tryGetGame(room.gameType)!;
      const occupied = room.seats.filter((seat): seat is Seat => seat !== null);
      if (occupied.length < def.meta.minPlayers || occupied.length > def.meta.maxPlayers) {
        throw new AppError(
          409,
          'INVALID_STATE',
          `${def.meta.minPlayers === def.meta.maxPlayers ? def.meta.minPlayers : `${def.meta.minPlayers}–${def.meta.maxPlayers}`} players are required to start ${def.meta.name.en}`,
        );
      }
      if (room.gameType === 'pasur' && occupied.length === 3) {
        throw new AppError(409, 'INVALID_STATE', 'Pasur requires either 2 or 4 players');
      }
      if (!occupied.every((seat) => seat.ready)) {
        throw new AppError(409, 'INVALID_STATE', 'Every player must be ready');
      }

      // Prepare compacted seat copies without mutating `room.seats` before DB commit succeeds
      const compactedSeats = occupied.map((seat, idx) => ({
        ...seat,
        seat: idx as PlayerIndex,
      }));

      const matchId = randomUUID();
      const startedAt = nowIso();
      const shuffleSeedHex = generateShuffleSeedHex();
      const baseDeck = getCanonicalBaseDeckForGame(room.gameType);
      const commitmentContext: DealCommitmentContext = {
        matchId,
        roomCode: room.code,
        gameType: room.gameType,
        roundNumber: 1,
      };
      const committedDeck = deriveCommittedDeck(shuffleSeedHex, commitmentContext, baseDeck);
      const dealCommitment = computeDealCommitment({
        shuffleSeedHex,
        deck: committedDeck,
        context: commitmentContext,
        expectedDeckLength: committedDeck.length,
      });

      let nextGame: GameState | null = null;
      let nextEngineState: { version: number; [key: string]: unknown } | null = null;
      if (room.gameType === 'hokm') {
        const players = compactedSeats.map((seat) => ({
          id: seat.userId,
          name: seat.displayName,
          seat: seat.seat,
          isBot: false,
        })) as unknown as NonNullable<Parameters<typeof createMatch>[0]['players']>;
        nextGame = createMatch({
          players,
          deck: committedDeck,
          rules: { targetScore: TARGET_SCORE },
        });
      } else {
        const players = compactedSeats.map((seat, idx) => ({
          id: seat.userId,
          name: seat.displayName,
          seat: idx,
          isBot: false,
        }));
        nextEngineState = def.create({
          players,
          deck: committedDeck,
        }) as { version: number; [key: string]: unknown };
      }

      await this.db.tx(async (tx) => {
        await tx.query(
          `INSERT INTO matches (id, game, room_code, status, score_team0, score_team1, rounds, started_at, created_at)
           VALUES ($1, $2, $3, 'in_progress', 0, 0, 0, $4, $5)`,
          [matchId, room.gameType, room.code, startedAt, startedAt],
        );
        for (const seat of compactedSeats) {
          await tx.query(
            `INSERT INTO match_participants (match_id, user_id, seat, team, won, forfeited)
             VALUES ($1, $2, $3, $4, 0, FALSE)`,
            [matchId, seat.userId, seat.seat, seat.seat % 2],
          );
        }
        await this.recordEvent(
          matchId,
          1,
          'match.started',
          {
            roomCode: room.code,
            game: room.gameType,
            dealCommitment,
            roundNumber: 1,
            canonicalCardCount: committedDeck.length,
            commitmentScheme: COMMITMENT_DOMAIN,
          },
          tx,
          true,
        );
        await tx.query(
          'UPDATE rooms SET status = $1, updated_at = $2 WHERE code = $3',
          ['playing', startedAt, room.code],
        );
        await tx.query('DELETE FROM room_invitations WHERE room_code = $1', [room.code]);
      });

      // Commit in-memory state only after the database transaction succeeded
      room.seats = [
        compactedSeats[0] ?? null,
        compactedSeats[1] ?? null,
        compactedSeats[2] ?? null,
        compactedSeats[3] ?? null,
      ];
      if (this.dealSecrets.size >= MAX_RETAINED_DEAL_SECRETS) {
        const oldestKey = this.dealSecrets.keys().next().value;
        if (oldestKey !== undefined) {
          this.dealSecrets.delete(oldestKey);
        }
      }
      this.dealSecrets.set(matchId, {
        matchId,
        roomCode: room.code,
        gameType: room.gameType,
        roundNumber: 1,
        shuffleSeedHex,
        deck: committedDeck,
        dealCommitment,
        rounds: [
          {
            roundNumber: 1,
            shuffleSeedHex,
            deck: committedDeck,
            dealCommitment,
          },
        ],
        participantIds: new Set(compactedSeats.map((seat) => seat.userId)),
        status: 'active',
      });
      room.game = nextGame;
      room.engineState = nextEngineState;
      room.gameId = matchId;
      room.moveCount = 0;
      room.eventSeq = 1;
      room.status = 'playing';
      room.forfeitOutcome = null;
      room.resultSaved = false;
      room.startedAt = startedAt;
      room.updatedAt = startedAt;
      room.lastActivity = Date.now();
      this.scheduleTurnTimer(room);

      log.info('room.match_started', { code: room.code, game: room.gameType, matchId });
      this.notify(room.code);
      return room;
    });
  }

  /** Generic action entry point used by all 9 online games (and optionally Hokm). */
  async applyAction(
    userId: string,
    action: GameAction,
    expectedVersion: number,
  ): Promise<{ room: Room; events: readonly unknown[] }> {
    const { room: initialRoom } = this.requireSeat(userId);
    if (initialRoom.gameType === 'hokm') {
      if (action.type === 'declareTrump') {
        return this.declareTrump(userId, String(action.suit) as Suit, expectedVersion);
      }
      if (action.type === 'playCard' || action.type === 'play') {
        return this.playCard(userId, String(action.cardId), expectedVersion);
      }
      if (action.type === 'nextRound') {
        return this.nextRound(userId, expectedVersion);
      }
      throw new AppError(400, 'ILLEGAL_MOVE', `Unknown Hokm action "${action.type}"`);
    }

    return this.withRoomLock(initialRoom.code, async () => {
      const { room, seat } = this.requireSeat(userId);
      if (!room.engineState || room.status !== 'playing') {
        throw AppError.conflict('INVALID_STATE', 'No active match in this room');
      }
      if (room.engineState.version !== expectedVersion) {
        throw new AppError(409, 'STALE_STATE', 'The game state moved on; refresh before acting', {
          version: room.engineState.version,
          roomCode: room.code,
        });
      }
      const def = tryGetGame(room.gameType)!;
      const result = def.act(room.engineState, seat, action);
      if (!result.ok) {
        const status = result.error.code === 'GAME_OVER' || result.error.code === 'WRONG_PHASE' ? 409 : 400;
        throw new AppError(status, 'ILLEGAL_MOVE', result.error.message, { rule: result.error.code });
      }
      const seatObj = room.seats[seat];
      if (seatObj) {
        seatObj.consecutiveTimeouts = 0;
        seatObj.afk = false;
      }
      room.engineState = result.value as { version: number; [key: string]: unknown };
      room.moveCount += 1;
      room.updatedAt = nowIso();
      room.lastActivity = Date.now();
      await this.recordMoveEvent(
        room,
        seat,
        'human',
        action as unknown as Record<string, unknown>,
        room.engineState.version,
      );
      const outcome = def.outcome(room.engineState);
      if (outcome && !room.resultSaved) {
        await this.finalizeGenericMatch(room, outcome.scores, outcome.winners, outcome.byTeam, 'completed');
      } else {
        this.scheduleTurnTimer(room);
      }
      this.notify(room.code);
      return { room, events: result.events };
    });
  }

  async declareTrump(
    userId: string,
    suit: Suit,
    expectedVersion: number,
  ): Promise<{ room: Room; events: readonly unknown[] }> {
    const { room: initialRoom } = this.requireSeat(userId);
    return this.withRoomLock(initialRoom.code, async () => {
      const { room, seat } = this.requireSeat(userId);
      const game = this.requireGame(room);
      this.assertVersion(room, game, expectedVersion);
      const result = declareTrump(game, seat, suit);
      if (!result.ok) throw this.ruleError(result.error.code, result.error.message);
      const seatObj = room.seats[seat];
      if (seatObj) {
        seatObj.consecutiveTimeouts = 0;
        seatObj.afk = false;
      }
      room.game = result.value;
      room.moveCount += 1;
      await this.recordMoveEvent(
        room,
        seat,
        'human',
        { type: 'declareTrump', suit },
        room.game.version,
      );
      await this.afterGameChange(room);
      return { room, events: result.events };
    });
  }

  async playCard(
    userId: string,
    cardId: string,
    expectedVersion: number,
  ): Promise<{ room: Room; events: readonly unknown[] }> {
    const { room: initialRoom } = this.requireSeat(userId);
    return this.withRoomLock(initialRoom.code, async () => {
      const { room, seat } = this.requireSeat(userId);
      const game = this.requireGame(room);
      this.assertVersion(room, game, expectedVersion);
      if (!game.hands[seat].some((card) => card.id === cardId)) {
        throw new AppError(400, 'ILLEGAL_MOVE', 'That card is not in your hand');
      }
      const result = enginePlayCard(game, seat, cardId);
      if (!result.ok) throw this.ruleError(result.error.code, result.error.message);
      const seatObj = room.seats[seat];
      if (seatObj) {
        seatObj.consecutiveTimeouts = 0;
        seatObj.afk = false;
      }
      room.game = result.value;
      room.moveCount += 1;
      await this.recordMoveEvent(
        room,
        seat,
        'human',
        { type: 'playCard', cardId },
        room.game.version,
      );
      await this.afterGameChange(room);
      return { room, events: result.events };
    });
  }

  private async advanceHokmRoundUnlocked(room: Room): Promise<readonly unknown[]> {
    const game = this.requireGame(room);
    const nextRoundNum = game.roundNumber + 1;
    const secret = room.gameId ? this.dealSecrets.get(room.gameId) : undefined;
    let roundDeck: Card[] | undefined;
    let roundSecretEntry: RoundDealSecret | undefined;
    if (secret && room.gameId) {
      const roundSeedHex = generateShuffleSeedHex();
      const baseDeck = getCanonicalBaseDeckForGame(room.gameType);
      const commitmentContext: DealCommitmentContext = {
        matchId: room.gameId,
        roomCode: room.code,
        gameType: room.gameType,
        roundNumber: nextRoundNum,
      };
      roundDeck = deriveCommittedDeck(roundSeedHex, commitmentContext, baseDeck);
      const dealCommitment = computeDealCommitment({
        shuffleSeedHex: roundSeedHex,
        deck: roundDeck,
        context: commitmentContext,
        expectedDeckLength: roundDeck.length,
      });
      roundSecretEntry = {
        roundNumber: nextRoundNum,
        shuffleSeedHex: roundSeedHex,
        deck: roundDeck,
        dealCommitment,
      };
    }

    const result = startNextRound(game, roundDeck ? { deck: roundDeck } : undefined);
    if (!result.ok) throw this.ruleError(result.error.code, result.error.message);
    if (secret && roundSecretEntry && room.gameId) {
      const nextSeq = room.eventSeq + 1;
      await this.recordEvent(
        room.gameId,
        nextSeq,
        'match.round_started',
        {
          roomCode: room.code,
          game: room.gameType,
          dealCommitment: roundSecretEntry.dealCommitment,
          roundNumber: nextRoundNum,
          canonicalCardCount: roundSecretEntry.deck.length,
          commitmentScheme: COMMITMENT_DOMAIN,
        },
        this.db,
        true,
      );
      room.eventSeq = nextSeq;
      secret.rounds.push(roundSecretEntry);
    }
    room.game = result.value;
    room.moveCount += 1;
    await this.afterGameChange(room);
    return result.events;
  }

  async nextRound(
    userId: string,
    expectedVersion: number,
  ): Promise<{ room: Room; events: readonly unknown[] }> {
    const { room: initialRoom } = this.requireSeat(userId);
    return this.withRoomLock(initialRoom.code, async () => {
      const { room, seat } = this.requireSeat(userId);
      const game = this.requireGame(room);
      this.assertVersion(room, game, expectedVersion);
      const seatObj = room.seats[seat];
      if (seatObj) {
        seatObj.consecutiveTimeouts = 0;
        seatObj.afk = false;
      }
      const events = await this.advanceHokmRoundUnlocked(room);
      return { room, events };
    });
  }

  private requireSeat(userId: string): { room: Room; seat: PlayerIndex } {
    const room = this.requireRoomForUser(userId);
    const seat = room.seats.find((candidate) => candidate?.userId === userId);
    if (!seat) throw new AppError(403, 'FORBIDDEN', 'You do not hold a seat in this room');
    return { room, seat: seat.seat };
  }

  private requireGame(room: Room): GameState {
    if (!room.game || room.status !== 'playing') {
      throw AppError.conflict('INVALID_STATE', 'No active match in this room');
    }
    return room.game;
  }

  private assertVersion(room: Room, game: GameState, expectedVersion: number): void {
    if (game.version !== expectedVersion) {
      throw new AppError(409, 'STALE_STATE', 'The game state moved on; refresh before acting', {
        version: game.version,
        roomCode: room.code,
      });
    }
  }

  private ruleError(code: RuleErrorCode, message: string): AppError {
    const status = code === 'GAME_OVER' || code === 'WRONG_PHASE' ? 409 : 400;
    return new AppError(status, 'ILLEGAL_MOVE', message, { rule: code });
  }

  private async afterGameChange(room: Room): Promise<void> {
    const game = room.game;
    if (!game) return;
    room.updatedAt = nowIso();
    room.lastActivity = Date.now();
    if (game.phase === 'matchOver' && !room.resultSaved) {
      const result = game.result;
      if (result) {
        await this.finalizeMatch(room, result.winnerTeam, 'completed');
      }
    } else if (room.status === 'playing' && !room.resultSaved) {
      this.scheduleTurnTimer(room);
    }
    this.notify(room.code);
  }

  private computeDealAttestation(
    matchId: string,
    reason: 'completed' | 'forfeit' | 'abandoned',
  ): {
    dealCommitment?: string;
    recomputedCommitment?: string;
    commitmentVerified?: boolean;
    commitmentScheme?: string;
    canonicalCardCount?: number;
    roundCommitments?: readonly RoundCommitmentSummary[];
  } {
    const secret = this.dealSecrets.get(matchId);
    if (!secret || reason !== 'completed') return {};
    const baseDeck = getCanonicalBaseDeckForGame(secret.gameType);
    const roundCommitments: RoundCommitmentSummary[] = secret.rounds.map((r) => {
      const check = verifyDealCommitment({
        commitment: r.dealCommitment,
        shuffleSeedHex: r.shuffleSeedHex,
        deck: r.deck,
        baseDeck,
        context: {
          matchId: secret.matchId,
          roomCode: secret.roomCode,
          gameType: secret.gameType,
          roundNumber: r.roundNumber,
        },
      });
      return {
        roundNumber: r.roundNumber,
        dealCommitment: r.dealCommitment,
        canonicalCardCount: r.deck.length,
        verified: check.valid,
      };
    });
    const verification = verifyDealCommitment({
      commitment: secret.dealCommitment,
      shuffleSeedHex: secret.shuffleSeedHex,
      deck: secret.deck,
      baseDeck,
      context: {
        matchId: secret.matchId,
        roomCode: secret.roomCode,
        gameType: secret.gameType,
        roundNumber: secret.roundNumber,
      },
    });
    const allVerified = verification.valid && roundCommitments.every((rc) => rc.verified);
    return {
      dealCommitment: secret.dealCommitment,
      recomputedCommitment: verification.recomputedCommitment,
      commitmentVerified: allVerified,
      commitmentScheme: COMMITMENT_DOMAIN,
      canonicalCardCount: secret.deck.length,
      roundCommitments,
    };
  }

  private commitDealSecretSettlement(
    matchId: string,
    reason: 'completed' | 'forfeit' | 'abandoned',
    endedAt: string,
  ): void {
    const secret = this.dealSecrets.get(matchId);
    if (!secret) return;
    if (reason !== 'completed') {
      // Never retain or reveal unplayed deals from forfeited or abandoned matches.
      this.dealSecrets.delete(matchId);
      return;
    }
    secret.status = 'completed';
    secret.verifiedAt = endedAt;
  }

  private async finalizeMatch(
    room: Room,
    winnerTeam: 0 | 1 | null,
    reason: 'completed' | 'forfeit' | 'abandoned',
    options: {
      status?: 'completed' | 'void' | 'abandoned';
      voidReason?: string | null;
      forfeitedSeats?: readonly number[];
    } = {},
  ): Promise<void> {
    if ((!room.game && !room.engineState) || !room.gameId || room.resultSaved) return;
    const endedAt = nowIso();
    const scores: [number, number] = room.game ? [room.game.scores[0], room.game.scores[1]] : [0, 0];
    const rounds = room.game ? room.game.roundHistory.length : 1;
    const matchId = room.gameId;
    const effectiveStatus =
      options.status ?? (reason === 'abandoned' || winnerTeam === null ? 'void' : 'completed');
    const effectiveVoidReason =
      effectiveStatus === 'void'
        ? options.voidReason ?? (reason === 'abandoned' ? 'room_abandoned' : 'void')
        : null;
    const effectiveWinnerTeam = effectiveStatus === 'completed' ? winnerTeam : null;
    const forfeitedSeats = options.forfeitedSeats ?? [];
    const commitmentAttestation = this.computeDealAttestation(matchId, reason);
    const finalSeq = Math.max(2, room.eventSeq + 1);
    const s0 = Math.round(scores[0]);
    const s1 = Math.round(scores[1]);

    await this.db.tx(async (tx) => {
      await tx.query(
        `UPDATE matches
         SET status = $1, void_reason = $2, winner_team = $3, score_team0 = $4, score_team1 = $5, rounds = $6, ended_at = $7
         WHERE id = $8`,
        [
          effectiveStatus,
          effectiveVoidReason,
          effectiveWinnerTeam,
          Math.max(0, s0),
          Math.max(0, s1),
          rounds,
          endedAt,
          matchId,
        ],
      );
      await tx.query(
        'UPDATE match_participants SET score = CASE WHEN team = 0 THEN $2::int ELSE $3::int END WHERE match_id = $1',
        [matchId, s0, s1],
      );
      if (effectiveStatus === 'completed' && effectiveWinnerTeam !== null) {
        await tx.query(
          'UPDATE match_participants SET won = $1 WHERE match_id = $2 AND team = $3',
          [1, matchId, effectiveWinnerTeam],
        );
      } else {
        await tx.query('UPDATE match_participants SET won = 0 WHERE match_id = $1', [matchId]);
      }
      if (forfeitedSeats.length > 0) {
        await tx.query(
          'UPDATE match_participants SET forfeited = TRUE, won = 0 WHERE match_id = $1 AND seat = ANY($2::int[])',
          [matchId, forfeitedSeats],
        );
      }
      await this.recordEvent(
        matchId,
        finalSeq,
        `match.${reason}`,
        {
          status: effectiveStatus,
          voidReason: effectiveVoidReason,
          winnerTeam: effectiveWinnerTeam,
          forfeitedSeats,
          moveCount: room.moveCount,
          scores,
          rounds,
          ...commitmentAttestation,
        },
        tx,
        true,
      );
      await tx.query(
        'UPDATE rooms SET status = $1, updated_at = $2 WHERE code = $3',
        ['finished', endedAt, room.code],
      );
    });

    room.eventSeq = finalSeq;
    this.clearRoomTimers(room.code);
    room.resultSaved = true;
    room.status = 'finished';
    room.updatedAt = endedAt;
    if (effectiveStatus === 'completed') {
      invalidateLeaderboardCache();
    }
    this.commitDealSecretSettlement(matchId, reason, endedAt);
    log.info('match.finalized', {
      code: room.code,
      matchId,
      status: effectiveStatus,
      voidReason: effectiveVoidReason,
      winnerTeam: effectiveWinnerTeam,
      reason,
    });
  }

  private async finalizeGenericMatch(
    room: Room,
    rawScores: readonly number[],
    winners: readonly number[],
    byTeam: boolean,
    reason: 'completed' | 'forfeit' | 'abandoned',
    options: {
      status?: 'completed' | 'void' | 'abandoned';
      voidReason?: string | null;
      forfeitedSeats?: readonly number[];
    } = {},
  ): Promise<void> {
    if (!room.gameId || room.resultSaved) return;
    const endedAt = nowIso();
    const s0 = Math.max(0, Math.round(rawScores[0] ?? 0));
    const s1 = Math.max(0, Math.round(rawScores[1] ?? 0));
    const effectiveStatus =
      options.status ?? (reason === 'abandoned' || winners.length === 0 ? 'void' : 'completed');
    const effectiveVoidReason =
      effectiveStatus === 'void'
        ? options.voidReason ?? (reason === 'abandoned' ? 'room_abandoned' : 'void')
        : null;
    const effectiveWinners = effectiveStatus === 'completed' ? winners : [];
    const winnerTeam: 0 | 1 | null =
      effectiveWinners.length > 0 ? (((effectiveWinners[0] ?? 0) % 2) as 0 | 1) : null;
    const forfeitedSeats = options.forfeitedSeats ?? [];
    const rawRound =
      (room.engineState as { round?: unknown; deal?: unknown } | null)?.round ??
      (room.engineState as { deal?: unknown } | null)?.deal;
    const rounds =
      typeof rawRound === 'number' && Number.isFinite(rawRound) && rawRound >= 1 ? Math.round(rawRound) : 1;
    const matchId = room.gameId;
    const commitmentAttestation = this.computeDealAttestation(matchId, reason);
    const finalSeq = Math.max(2, room.eventSeq + 1);

    await this.db.tx(async (tx) => {
      await tx.query(
        `UPDATE matches
         SET status = $1, void_reason = $2, winner_team = $3, score_team0 = $4, score_team1 = $5, rounds = $6, ended_at = $7
         WHERE id = $8`,
        [effectiveStatus, effectiveVoidReason, winnerTeam, s0, s1, rounds, endedAt, matchId],
      );
      if (byTeam) {
        await tx.query(
          'UPDATE match_participants SET score = CASE WHEN team = 0 THEN $2::int ELSE $3::int END WHERE match_id = $1',
          [matchId, Math.round(rawScores[0] ?? 0), Math.round(rawScores[1] ?? 0)],
        );
      } else {
        for (let seatIdx = 0; seatIdx < rawScores.length; seatIdx += 1) {
          const seatScore = rawScores[seatIdx];
          if (typeof seatScore === 'number' && Number.isFinite(seatScore)) {
            await tx.query(
              'UPDATE match_participants SET score = $3::int WHERE match_id = $1 AND seat = $2::int',
              [matchId, seatIdx, Math.round(seatScore)],
            );
          }
        }
      }
      if (effectiveStatus !== 'completed') {
        await tx.query('UPDATE match_participants SET won = 0 WHERE match_id = $1', [matchId]);
      } else if (byTeam && winnerTeam !== null) {
        await tx.query(
          'UPDATE match_participants SET won = 1 WHERE match_id = $1 AND team = $2',
          [matchId, winnerTeam],
        );
      } else if (!byTeam) {
        for (const w of effectiveWinners) {
          await tx.query(
            'UPDATE match_participants SET won = 1 WHERE match_id = $1 AND seat = $2',
            [matchId, w],
          );
        }
      }
      if (forfeitedSeats.length > 0) {
        await tx.query(
          'UPDATE match_participants SET forfeited = TRUE, won = 0 WHERE match_id = $1 AND seat = ANY($2::int[])',
          [matchId, forfeitedSeats],
        );
      }
      await this.recordEvent(
        matchId,
        finalSeq,
        `match.${reason}`,
        {
          status: effectiveStatus,
          voidReason: effectiveVoidReason,
          winners: effectiveWinners,
          forfeitedSeats,
          moveCount: room.moveCount,
          scores: rawScores,
          ...commitmentAttestation,
        },
        tx,
        true,
      );
      await tx.query(
        'UPDATE rooms SET status = $1, updated_at = $2 WHERE code = $3',
        ['finished', endedAt, room.code],
      );
    });

    room.eventSeq = finalSeq;
    this.clearRoomTimers(room.code);
    room.resultSaved = true;
    room.status = 'finished';
    room.updatedAt = endedAt;
    if (effectiveStatus === 'completed') {
      invalidateLeaderboardCache();
    }
    this.commitDealSecretSettlement(matchId, reason, endedAt);
    log.info('match.finalized', {
      code: room.code,
      game: room.gameType,
      matchId,
      status: effectiveStatus,
      voidReason: effectiveVoidReason,
      winners: effectiveWinners,
      reason,
    });
  }

  /**
   * Safely retries finalization for a room whose match state reached completion
   * (`matchOver` / non-null `outcome`) while a previous DB transaction failed.
   * Idempotent: returns `false` if already saved (`room.resultSaved === true`).
   */
  async retryFinalizeMatch(code: string): Promise<boolean> {
    const normalized = code.trim().toUpperCase();
    return this.withRoomLock(normalized, async () => {
      const room = this.rooms.get(normalized);
      if (!room || !room.gameId || room.resultSaved) return false;
      if (room.gameType === 'hokm') {
        if (!room.game || room.game.phase !== 'matchOver' || !room.game.result) return false;
        await this.finalizeMatch(room, room.game.result.winnerTeam, 'completed');
        this.notify(room.code);
        return true;
      }
      if (!room.engineState) return false;
      const def = tryGetGame(room.gameType);
      if (!def) return false;
      const outcome = def.outcome(room.engineState);
      if (!outcome) return false;
      await this.finalizeGenericMatch(room, outcome.scores, outcome.winners, outcome.byTeam, 'completed');
      this.notify(room.code);
      return true;
    });
  }

  /**
   * Retrieve the cryptographic deal proof for a conclusively completed match.
   * Rejects non-participants (`403 FORBIDDEN`), active matches (`409 INVALID_STATE`),
   * and forfeited/abandoned matches (`409 INVALID_STATE`).
   */
  getCompletedDealProof(
    matchId: string,
    userId: string,
    roundNumber = 1,
  ): DealCommitmentVerificationInput {
    const secret = this.dealSecrets.get(matchId);
    if (!secret) {
      throw new AppError(
        409,
        'INVALID_STATE',
        'Deal proof is unavailable (match was not completed or proof has expired)',
      );
    }
    if (!secret.participantIds.has(userId)) {
      throw AppError.forbidden('Only participants of this match can verify its deal');
    }
    if (secret.status !== 'completed') {
      throw new AppError(
        409,
        'INVALID_STATE',
        'Match is still active; deal verification is unavailable until the match concludes',
      );
    }
    const roundSecret =
      secret.rounds.find((r) => r.roundNumber === roundNumber) ?? secret.rounds[0];
    const targetRound = roundSecret?.roundNumber ?? secret.roundNumber;
    return {
      commitment: roundSecret?.dealCommitment ?? secret.dealCommitment,
      shuffleSeedHex: roundSecret?.shuffleSeedHex ?? secret.shuffleSeedHex,
      deck: (roundSecret?.deck ?? secret.deck).slice(),
      baseDeck: getCanonicalBaseDeckForGame(secret.gameType),
      context: {
        matchId: secret.matchId,
        roomCode: secret.roomCode,
        gameType: secret.gameType,
        roundNumber: targetRound,
      },
    };
  }

  /**
   * Authenticated post-match deal commitment verification.
   * Recomputes the committed deck order and SHA-256 commitment for a completed
   * match and returns a safe verification summary without exposing raw seeds.
   */
  async verifyMatchDeal(matchId: string, userId: string): Promise<MatchDealVerificationSummary> {
    const matchRow = await this.db.one<{
      id: string;
      game: string;
      room_code: string;
      ended_at: string | null;
    }>('SELECT id, game, room_code, ended_at FROM matches WHERE id = $1', [matchId]);
    if (!matchRow) {
      throw AppError.notFound('No match with that id');
    }
    const participant = await this.db.one<{ user_id: string }>(
      'SELECT user_id FROM match_participants WHERE match_id = $1 AND user_id = $2',
      [matchId, userId],
    );
    if (!participant) {
      throw AppError.forbidden('Only participants of this match can verify its deal');
    }
    if (!matchRow.ended_at) {
      throw new AppError(
        409,
        'INVALID_STATE',
        'Match is still active; deal verification is unavailable until the match concludes',
      );
    }

    const events = await this.db.many<{ seq: number; type: string; payload: Record<string, unknown> }>(
      'SELECT seq, type, payload FROM match_events WHERE match_id = $1 ORDER BY seq ASC',
      [matchId],
    );
    const startEvt = events.find((e) => e.type === 'match.started');
    const roundStartEvts = events.filter((e) => e.type === 'match.round_started');
    const endEvt = events.find((e) => e.type === 'match.completed');
    if (!endEvt) {
      throw new AppError(
        409,
        'INVALID_STATE',
        'Deal verification is only available for matches that completed normally',
      );
    }
    const startedCommitment = String(startEvt?.payload?.dealCommitment ?? '');
    const completedCommitment = String(endEvt.payload?.dealCommitment ?? '');
    const recomputedCommitment = String(
      endEvt.payload?.recomputedCommitment ?? completedCommitment,
    );
    const commitmentConsistent =
      isValidHex256(startedCommitment) &&
      isValidHex256(completedCommitment) &&
      isValidHex256(recomputedCommitment) &&
      constantTimeEqualHex(startedCommitment, completedCommitment) &&
      constantTimeEqualHex(startedCommitment, recomputedCommitment);

    const secret = this.dealSecrets.get(matchId);
    if (secret && secret.status === 'completed') {
      const baseDeck = getCanonicalBaseDeckForGame(secret.gameType);
      const roundCommitments: RoundCommitmentSummary[] = secret.rounds.map((r) => {
        const rcCheck = verifyDealCommitment({
          commitment: r.dealCommitment,
          shuffleSeedHex: r.shuffleSeedHex,
          deck: r.deck,
          baseDeck,
          context: {
            matchId: secret.matchId,
            roomCode: secret.roomCode,
            gameType: secret.gameType,
            roundNumber: r.roundNumber,
          },
        });
        const expectedPersistedEvt =
          r.roundNumber === 1
            ? startEvt
            : roundStartEvts.find((e) => Number(e.payload?.roundNumber) === r.roundNumber);
        const persistedRoundHex = String(expectedPersistedEvt?.payload?.dealCommitment ?? '');
        const matchesPersistedEvt =
          isValidHex256(persistedRoundHex) &&
          constantTimeEqualHex(r.dealCommitment, persistedRoundHex);
        return {
          roundNumber: r.roundNumber,
          dealCommitment: r.dealCommitment,
          canonicalCardCount: r.deck.length,
          verified: rcCheck.valid && matchesPersistedEvt,
        };
      });
      const check = verifyDealCommitment({
        commitment: secret.dealCommitment,
        shuffleSeedHex: secret.shuffleSeedHex,
        deck: secret.deck,
        baseDeck,
        context: {
          matchId: secret.matchId,
          roomCode: secret.roomCode,
          gameType: secret.gameType,
          roundNumber: secret.roundNumber,
        },
      });
      return {
        matchId: secret.matchId,
        roomCode: secret.roomCode,
        game: secret.gameType,
        roundNumber: secret.roundNumber,
        commitmentScheme: COMMITMENT_DOMAIN,
        dealCommitment: secret.dealCommitment,
        verified:
          check.valid &&
          commitmentConsistent &&
          constantTimeEqualHex(secret.dealCommitment, startedCommitment) &&
          roundCommitments.every((rc) => rc.verified),
        canonicalCardCount: secret.deck.length,
        roundCommitments,
      };
    }

    const dealCommitment = isValidHex256(startedCommitment)
      ? startedCommitment
      : completedCommitment;
    const persistedRoundCommitments = Array.isArray(endEvt.payload?.roundCommitments)
      ? (endEvt.payload.roundCommitments as RoundCommitmentSummary[])
      : undefined;
    const roundsValid = persistedRoundCommitments
      ? persistedRoundCommitments.every((rc) => {
          if (!isValidHex256(rc.dealCommitment) || rc.verified !== true) return false;
          const expectedEvt =
            rc.roundNumber === 1
              ? startEvt
              : roundStartEvts.find((e) => Number(e.payload?.roundNumber) === rc.roundNumber);
          if (!expectedEvt) return false;
          const evtCommitment = String(expectedEvt.payload?.dealCommitment ?? '');
          return (
            isValidHex256(evtCommitment) &&
            constantTimeEqualHex(rc.dealCommitment, evtCommitment)
          );
        })
      : true;
    const verified = Boolean(
      endEvt.payload?.commitmentVerified === true && commitmentConsistent && roundsValid,
    );
    const defaultCardCount = getCanonicalBaseDeckForGame(matchRow.game).length;
    const rawCardCount =
      startEvt?.payload?.canonicalCardCount ?? endEvt.payload?.canonicalCardCount;
    const canonicalCardCount =
      typeof rawCardCount === 'number' && Number.isInteger(rawCardCount) && rawCardCount > 0
        ? rawCardCount
        : defaultCardCount;
    return {
      matchId: matchRow.id,
      roomCode: matchRow.room_code,
      game: matchRow.game,
      roundNumber: Number(startEvt?.payload?.roundNumber ?? 1),
      commitmentScheme: String(startEvt?.payload?.commitmentScheme ?? COMMITMENT_DOMAIN),
      dealCommitment,
      verified,
      canonicalCardCount,
      ...(persistedRoundCommitments ? { roundCommitments: persistedRoundCommitments } : {}),
    };
  }

  private async recordMoveEvent(
    room: Room,
    seat: number,
    actor: 'human' | 'ai',
    action: Record<string, unknown>,
    version: number,
  ): Promise<void> {
    if (!this.config.logMatchMoves || !room.gameId) return;
    room.eventSeq += 1;
    const seq = room.eventSeq;
    const safeAction: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(action)) {
      if (k === 'seed' || k === 'shuffleSeedHex' || k === 'deck' || k === 'hands') continue;
      safeAction[k] = v;
    }
    await this.recordEvent(
      room.gameId,
      seq,
      'match.move',
      {
        seat,
        actor,
        action: safeAction,
        version,
        moveCount: room.moveCount,
      },
      this.db,
      false,
    );
  }

  private async recordEvent(
    matchId: string,
    seq: number,
    type: string,
    payload: unknown,
    executor: SqlExecutor = this.db,
    rethrowOnError = false,
  ): Promise<void> {
    try {
      await executor.query(
        `INSERT INTO match_events (match_id, seq, type, payload, created_at)
         VALUES ($1, $2, $3, $4::jsonb, $5)
         ON CONFLICT (match_id, seq) DO NOTHING`,
        [matchId, seq, type, JSON.stringify(payload), nowIso()],
      );
    } catch (error) {
      log.warn('match.event_persist_failed', { matchId, type, message: (error as Error).message });
      if (rethrowOnError) throw error;
    }
  }

  private async logRoomUpdate(room: Room): Promise<void> {
    try {
      await this.db.query(
        'UPDATE rooms SET status = $1, updated_at = $2 WHERE code = $3',
        [room.status, room.updatedAt, room.code],
      );
    } catch (error) {
      log.warn('room.persist_failed', { code: room.code, message: (error as Error).message });
    }
  }

  async closeRoom(room: Room, reason: string): Promise<void> {
    await this.withRoomLock(room.code, async () => {
      await this.closeRoomUnlocked(room, reason);
    });
  }

  private async closeRoomUnlocked(room: Room, reason: string): Promise<void> {
    this.clearRoomTimers(room.code);
    if (room.status === 'closed') return;
    if (room.status === 'playing') {
      if (room.gameType === 'hokm') {
        await this.finalizeMatch(room, null, 'abandoned');
      } else {
        const maybeScores = (room.engineState as { scores?: unknown } | null)?.scores;
        const rawScores = Array.isArray(maybeScores) ? (maybeScores as number[]) : [0, 0];
        await this.finalizeGenericMatch(room, rawScores, [], false, 'abandoned');
      }
    }
    room.status = 'closed';
    room.updatedAt = nowIso();
    for (const seat of room.seats) {
      if (seat) this.userRoom.delete(seat.userId);
    }
    await this.logRoomUpdate(room);
    await this.db.query('UPDATE rooms SET closed_at = $1 WHERE code = $2', [nowIso(), room.code]);
    await this.db.query('DELETE FROM room_invitations WHERE room_code = $1', [room.code]).catch(() => undefined);
    log.info('room.closed', { code: room.code, reason });
    this.codesInUse.delete(room.code);
    this.notify(room.code);
  }

  async cleanupIdleRooms(now = Date.now()): Promise<number> {
    const idleMs = this.config.roomIdleMinutes * 60_000;
    let closed = 0;
    for (const room of Array.from(this.rooms.values())) {
      await this.withRoomLock(room.code, async () => {
        if (room.status === 'closed') {
          this.rooms.delete(room.code);
          this.codesInUse.delete(room.code);
          return;
        }
        const connected = room.seats.some((seat) => seat?.connected);
        const idle = now - room.lastActivity;
        if ((!connected && idle > Math.min(idleMs, 5 * 60_000)) || idle > idleMs) {
          await this.closeRoomUnlocked(room, 'idle');
          this.rooms.delete(room.code);
          closed += 1;
        }
      });
    }
    return closed;
  }

  roomState(room: Room): RoomState {
    const def = tryGetGame(room.gameType);
    return {
      code: room.code,
      status: room.status,
      hostUserId: room.hostUserId,
      seats: room.seats.map((seat) =>
        seat
          ? {
              seat: seat.seat,
              userId: seat.userId,
              displayName: seat.displayName,
              ready: seat.ready,
              connected: seat.connected,
              isHost: seat.userId === room.hostUserId,
            }
          : null,
      ) as RoomState['seats'],
      createdAt: room.createdAt,
      gameVersion: room.game?.version ?? room.engineState?.version ?? 0,
      gameId: room.gameId,
      gameType: room.gameType,
      minPlayers: def?.meta.minPlayers ?? 4,
      maxPlayers: def?.meta.maxPlayers ?? 4,
    };
  }

  playerView(room: Room, userId: string): PlayerView | BaseView | null {
    const seat = room.seats.find((candidate) => candidate?.userId === userId);
    if (!seat) return null;
    if (room.game) {
      return projectFor(room.game, seat.seat);
    }
    if (room.engineState) {
      const def = tryGetGame(room.gameType);
      if (!def) return null;
      const base = def.view(room.engineState, seat.seat);
      if (room.status === 'finished' && room.forfeitOutcome && base.phase !== 'matchOver') {
        return {
          ...base,
          version: room.engineState.version,
          phase: 'matchOver',
          turn: null,
          canAct: false,
          legal: [],
          status: room.forfeitOutcome.summary,
          outcome: room.forfeitOutcome,
        };
      }
      return base;
    }
    return null;
  }

  activeRoomsForUser(userId: string): RoomState[] {
    const room = this.getRoomForUser(userId);
    return room && room.status !== 'closed' && room.status !== 'finished' ? [this.roomState(room)] : [];
  }

  /**
   * Idempotently reconcile stale rooms, unfinished matches, and orphaned room invitations
   * left behind by a previous process crash or restart.
   */
  async reconcileStaleStateOnStartup(): Promise<{
    staleRoomsClosed: number;
    staleMatchesVoided: number;
    staleInvitesExpired: number;
  }> {
    const now = nowIso();
    const activeCodes = [...this.rooms.keys()];
    const activeMatchIds = [...this.rooms.values()]
      .map((r) => r.gameId)
      .filter((id): id is string => Boolean(id));

    return this.db.tx(async (tx) => {
      // 1. Close stale waiting/ready/playing rooms not present in memory
      const roomRes = await tx.query<{ code: string }>(
        `UPDATE rooms
         SET status = 'closed', updated_at = $1
         WHERE status IN ('waiting', 'ready', 'playing')
           AND NOT (code = ANY($2::text[]))
         RETURNING code`,
        [now, activeCodes],
      );
      const staleRoomsClosed = roomRes.rowCount ?? 0;

      // 2. Void unfinished matches not active in memory so no wins or losses are awarded
      const staleMatches = await tx.many<{ id: string }>(
        `SELECT id
         FROM matches
         WHERE ended_at IS NULL
           AND NOT (id = ANY($1::text[]))`,
        [activeMatchIds],
      );
      let staleMatchesVoided = 0;
      for (const m of staleMatches) {
        await tx.query(
          `UPDATE matches
           SET status = 'void',
               void_reason = COALESCE(void_reason, 'server_restart'),
               winner_team = NULL,
               ended_at = COALESCE(ended_at, $2)
           WHERE id = $1`,
          [m.id, now],
        );
        await tx.query('UPDATE match_participants SET won = 0 WHERE match_id = $1', [m.id]);
        const seqRow = await tx.one<{ next_seq: number }>(
          'SELECT COALESCE(MAX(seq), 1) + 1 AS next_seq FROM match_events WHERE match_id = $1',
          [m.id],
        );
        const nextSeq = Number(seqRow?.next_seq ?? 2);
        await this.recordEvent(
          m.id,
          nextSeq,
          'match.voided',
          {
            status: 'void',
            voidReason: 'server_restart',
            reconciledAt: now,
          },
          tx,
          false,
        );
        staleMatchesVoided += 1;
      }

      // 3. Delete orphaned room invitations pointing to non-open rooms
      const invRes = await tx.query(
        `DELETE FROM room_invitations
         WHERE room_code NOT IN (
           SELECT code FROM rooms WHERE status IN ('waiting', 'ready')
         )`,
      );
      const staleInvitesExpired = invRes.rowCount ?? 0;

      if (staleRoomsClosed > 0 || staleMatchesVoided > 0 || staleInvitesExpired > 0) {
        log.info('rooms.startup_reconciled', {
          staleRoomsClosed,
          staleMatchesVoided,
          staleInvitesExpired,
        });
      }

      return { staleRoomsClosed, staleMatchesVoided, staleInvitesExpired };
    });
  }

  dispose(): void {
    if (this.sweeper) clearInterval(this.sweeper);
    this.sweeper = null;
    this.roomJoinLimiter.dispose();
    for (const timer of this.turnTimers.values()) clearTimeout(timer);
    this.turnTimers.clear();
    for (const timer of this.disconnectTimers.values()) clearTimeout(timer);
    this.disconnectTimers.clear();
    this.rooms.clear();
    this.userRoom.clear();
    this.codesInUse.clear();
    this.roomLocks.clear();
    this.dealSecrets.clear();
    this.listeners.clear();
  }
}
