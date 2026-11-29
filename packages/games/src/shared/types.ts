/**
 * Shared contract for every CardArena game.
 *
 * Design rules:
 *  - Each game owns its own state type and rules module. Nothing here encodes
 *    mechanics; this file only describes the *shape* of a game so the registry,
 *    the offline runner, the online server and the UI can treat them uniformly.
 *  - Engines are pure: `act` returns a new state, never mutates the input.
 *  - `view` is the only way state leaves an engine. A view for seat N contains
 *    seat N's private cards and only public information about everyone else.
 */

import type { Card } from '@cardarena/rules-engine';
import type { GameId } from './game-ids.js';
export { GAME_IDS } from './game-ids.js';
export type { GameId } from './game-ids.js';

/** A string that exists in both supported languages. */
export interface LocalizedText {
  readonly en: string;
  readonly fa: string;
}

export type Difficulty = 'easy' | 'medium' | 'hard';

export interface GameMeta {
  readonly id: GameId;
  readonly name: LocalizedText;
  readonly tagline: LocalizedText;
  readonly description: LocalizedText;
  /** Bullet rules, shown on the game-detail screen. */
  readonly rules: { readonly en: readonly string[]; readonly fa: readonly string[] };
  readonly minPlayers: number;
  readonly maxPlayers: number;
  readonly teamPlay: boolean;
  /** True only when the offline mode is actually implemented and tested. */
  readonly offline: boolean;
  /** True only when the authoritative online server supports this game. */
  readonly online: boolean;
  readonly difficulty: 1 | 2 | 3;
  /** Accent colour used for tiles and table chrome. */
  readonly accent: string;
  readonly minutes: number;
  readonly order: number;
}

export interface SeatView {
  readonly seat: number;
  readonly name: string;
  readonly isBot: boolean;
  readonly handCount: number;
  readonly connected?: boolean;
  readonly team?: number;
  /** Short game-specific badge, e.g. "Bid 4", "2 books", "Passed". */
  readonly label?: LocalizedText;
  readonly active?: boolean;
}

/** A serialisable player intent. `type` is game-specific. */
export interface GameAction {
  readonly type: string;
  readonly [key: string]: unknown;
}

export interface Outcome {
  /** Winning seats (individual games) or winning teams, depending on `byTeam`. */
  readonly winners: readonly number[];
  readonly byTeam: boolean;
  readonly scores: readonly number[];
  readonly summary: LocalizedText;
}

/**
 * The common envelope every game view shares. Game modules extend it with
 * their own public/private fields; the UI shell renders seats, status, hand and
 * outcome generically and the per-game renderer draws the table itself.
 */
export interface BaseView {
  readonly gameId: GameId;
  readonly version: number;
  /** Viewing seat, or -1 for a spectator/table preview. */
  readonly you: number;
  readonly turn: number | null;
  readonly phase: string;
  readonly seats: readonly SeatView[];
  /** Your own cards. Never another player's. */
  readonly hand: readonly Card[];
  readonly legal: readonly GameAction[];
  readonly status: LocalizedText;
  readonly outcome: Outcome | null;
  /** Team scores for partnership games, otherwise per-seat scores. */
  readonly scores: readonly number[];
  readonly scoresBySeat?: readonly number[];
  /** True when the viewing seat may act right now. */
  readonly canAct: boolean;
  /** Seat index of an AI opponent currently in its thinking window, if any. */
  readonly thinkingSeat?: number | null;
  /** Duration in milliseconds of the active or most recent AI thinking window. */
  readonly thinkingDelayMs?: number | null;
}

export interface GameError {
  readonly code: string;
  readonly message: string;
}

export type GameEvent = { readonly type: string; readonly [key: string]: unknown };

export type ApplyResult<S> =
  | { readonly ok: true; readonly value: S; readonly events: readonly GameEvent[] }
  | { readonly ok: false; readonly error: GameError };

export interface PlayerSpec {
  readonly id: string;
  readonly name: string;
  readonly seat: number;
  readonly isBot: boolean;
}

export interface CreateOptions {
  readonly players: readonly PlayerSpec[];
  /** Deterministic deal for tests and replays. */
  readonly seed?: number;
  /** Explicit deck order (tests only). First element is dealt first. */
  readonly deck?: readonly Card[];
  /** Match target where the game has one. */
  readonly targetScore?: number;
  /** Game-specific options (draw three, passing direction, ...). */
  readonly options?: Readonly<Record<string, unknown>>;
}

export interface GameDefinition<S = unknown, V extends BaseView = BaseView> {
  readonly meta: GameMeta;
  create(options: CreateOptions): S;
  /** Apply one action for `seat`. Pure: returns a new state. */
  act(state: S, seat: number, action: GameAction): ApplyResult<S>;
  legalActions(state: S, seat: number): readonly GameAction[];
  /** Per-seat projection. seat = -1 gives a spectator view with no private cards. */
  view(state: S, seat: number): V;
  outcome(state: S): Outcome | null;
  ai(state: S, seat: number, difficulty: Difficulty, rng: () => number): GameAction | null;
  serialize(state: S): unknown;
  deserialize(data: unknown): S;
}

export const ok = <S>(value: S, events: readonly GameEvent[] = []): ApplyResult<S> => ({
  ok: true,
  value,
  events,
});

export const fail = <S>(code: string, message: string): ApplyResult<S> => ({
  ok: false,
  error: { code, message },
});

/** Runs an action through an engine and throws on rejection (tests, AI). */
export function applyOrThrow<S>(def: GameDefinition<S, BaseView>, state: S, seat: number, action: GameAction): S {
  const result = def.act(state, seat, action);
  if (!result.ok) throw new Error(`[${def.meta.id}] ${result.error.code}: ${result.error.message}`);
  return result.value;
}

export interface BaseState {
  readonly version: number;
}
