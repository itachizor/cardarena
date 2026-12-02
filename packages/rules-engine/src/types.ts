import type { Card, Suit } from './cards.js';

export type PlayerIndex = 0 | 1 | 2 | 3;
export type Team = 0 | 1;

export interface PlayerInfo {
  /** Stable identity (account id for online play, `bot:1` etc. offline). */
  readonly id: string;
  readonly name: string;
  readonly seat: PlayerIndex;
  readonly isBot: boolean;
}

export type Phase = 'awaitingTrump' | 'playing' | 'roundOver' | 'matchOver';

export interface PlayedCard {
  readonly player: PlayerIndex;
  readonly card: Card;
}

export interface CompletedTrick {
  readonly leader: PlayerIndex;
  readonly ledSuit: Suit;
  readonly plays: readonly PlayedCard[];
  readonly winner: PlayerIndex;
}

export interface RoundSummary {
  readonly roundNumber: number;
  readonly hakem: PlayerIndex;
  readonly trumpSuit: Suit;
  readonly tricksByTeam: readonly [number, number];
  readonly tricksByPlayer: readonly [number, number, number, number];
  readonly winningTeam: Team;
  readonly pointsAwarded: number;
  readonly sweep: boolean;
  readonly scoresAfter: readonly [number, number];
}

export interface MatchResult {
  readonly winnerTeam: Team;
  readonly scores: readonly [number, number];
  readonly roundsPlayed: number;
  readonly completedAtVersion: number;
}

export interface GameRules {
  /** Round-points needed to win the match. */
  readonly targetScore: number;
  /** Points for a sweep by the hakem team. */
  readonly sweepBonus: number;
  /** Older saved matches omit this field and retain full-hand scoring. */
  readonly roundMode?: 'first-seven' | 'all-tricks';
  readonly dealMode?: 'packets' | 'individual';
}

export const DEFAULT_RULES: GameRules = Object.freeze({ targetScore: 7, sweepBonus: 2, roundMode: 'first-seven', dealMode: 'packets' });

export interface GameState {
  readonly matchId: string;
  readonly rules: GameRules;
  readonly players: readonly [PlayerInfo, PlayerInfo, PlayerInfo, PlayerInfo];
  readonly phase: Phase;
  readonly roundNumber: number;
  readonly hakem: PlayerIndex;
  readonly trumpSuit: Suit | null;
  /** Authoritative private hands. Never broadcast this object as-is. */
  readonly hands: readonly [readonly Card[], readonly Card[], readonly Card[], readonly Card[]];
  /** Unexposed cards left in the deck (internal; never projected to clients). */
  readonly undealt: readonly Card[];
  readonly turn: PlayerIndex | null;
  readonly ledSuit: Suit | null;
  readonly trick: readonly PlayedCard[];
  readonly completedTricks: readonly CompletedTrick[];
  readonly lastTrick: CompletedTrick | null;
  readonly tricksByTeam: readonly [number, number];
  readonly tricksByPlayer: readonly [number, number, number, number];
  readonly scores: readonly [number, number];
  readonly roundHistory: readonly RoundSummary[];
  readonly result: MatchResult | null;
  /** Monotonic state version used for optimistic concurrency on the wire. */
  readonly version: number;
  /** Seed for this round's deal; retained for replay/audit. */
  readonly seed: number | null;
}

export type RuleErrorCode =
  | 'GAME_OVER'
  | 'WRONG_PHASE'
  | 'NOT_YOUR_TURN'
  | 'NOT_HAKEM'
  | 'TRUMP_ALREADY_SET'
  | 'INVALID_SUIT'
  | 'CARD_NOT_IN_HAND'
  | 'MUST_FOLLOW_SUIT'
  | 'INVALID_ACTION';

export interface RuleError {
  readonly code: RuleErrorCode;
  readonly message: string;
}

export type RuleResult<T> =
  | { readonly ok: true; readonly value: T; readonly events: readonly GameEvent[] }
  | { readonly ok: false; readonly error: RuleError };

export type GameEvent =
  | { readonly type: 'roundStarted'; readonly roundNumber: number; readonly hakem: PlayerIndex }
  | { readonly type: 'trumpDeclared'; readonly player: PlayerIndex; readonly suit: Suit }
  | { readonly type: 'cardPlayed'; readonly player: PlayerIndex; readonly card: Card }
  | { readonly type: 'trickCompleted'; readonly trick: CompletedTrick }
  | { readonly type: 'roundCompleted'; readonly summary: RoundSummary }
  | { readonly type: 'matchCompleted'; readonly result: MatchResult };

export interface NewMatchOptions {
  readonly matchId?: string;
  readonly players: readonly [PlayerInfo, PlayerInfo, PlayerInfo, PlayerInfo];
  readonly rules?: Partial<GameRules>;
  readonly startingHakem?: PlayerIndex;
  /** Fixed seed for deterministic play (tests, replays). */
  readonly seed?: number;
  /**
   * Optional explicit deck order for deterministic tests. The first element is
   * the first card dealt. Must be a permutation of the standard 52-card deck.
   */
  readonly deck?: readonly Card[];
}

export function teamOf(seat: PlayerIndex): Team {
  return (seat % 2) as Team;
}

export function nextSeat(seat: PlayerIndex): PlayerIndex {
  return ((seat + 1) % 4) as PlayerIndex;
}

export function isValidSeat(value: unknown): value is PlayerIndex {
  return value === 0 || value === 1 || value === 2 || value === 3;
}
