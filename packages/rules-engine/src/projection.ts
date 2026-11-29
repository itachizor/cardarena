/**
 * State projection — the single chokepoint for private-information isolation.
 *
 * The authoritative GameState contains every hand and the undealt deck. Nothing
 * outside the rules engine may hand that object to a client or an AI. These
 * functions produce per-seat views instead:
 *
 *   projectFor(state, seat)  -> that seat's own hand + public table state
 *   projectPublic(state)     -> spectator view with hand counts only
 *
 * Server tests assert that no foreign card id can ever appear in a projection.
 */

import type { Card, Suit } from './cards.js';
import { getLegalMoves } from './engine.js';
import type {
  CompletedTrick,
  GameRules,
  GameState,
  MatchResult,
  Phase,
  PlayerIndex,
  PlayerInfo,
  RoundSummary,
  Team,
} from './types.js';

export interface PublicPlayer {
  readonly id: string;
  /** Display name; safe to broadcast (players chose it at the table). */
  readonly name: string;
  readonly seat: PlayerIndex;
  readonly isBot: boolean;
  readonly handCount: number;
}

export interface TableState {
  readonly matchId: string;
  readonly rules: GameRules;
  readonly phase: Phase;
  readonly roundNumber: number;
  readonly hakem: PlayerIndex;
  readonly trumpSuit: Suit | null;
  readonly players: readonly [PublicPlayer, PublicPlayer, PublicPlayer, PublicPlayer];
  readonly turn: PlayerIndex | null;
  readonly ledSuit: Suit | null;
  readonly trick: readonly { readonly player: PlayerIndex; readonly card: Card }[];
  readonly lastTrick: CompletedTrick | null;
  readonly completedTrickCount: number;
  /** Every card already played this round (public information). */
  readonly playedCards: readonly Card[];
  readonly tricksByTeam: readonly [number, number];
  readonly tricksByPlayer: readonly [number, number, number, number];
  readonly scores: readonly [number, number];
  readonly roundHistory: readonly RoundSummary[];
  readonly result: MatchResult | null;
  readonly version: number;
}

export interface PlayerView extends TableState {
  readonly you: PlayerIndex;
  readonly yourTeam: Team;
  readonly hand: readonly Card[];
  /** Legal card ids for this seat in the current state (empty when not acting). */
  readonly legalCardIds: readonly string[];
  readonly canDeclareTrump: boolean;
}

export function projectPublic(state: GameState): TableState {
  const players = state.players.map((p: PlayerInfo) => ({
    id: p.id,
    name: p.name,
    seat: p.seat,
    isBot: p.isBot,
    handCount: state.hands[p.seat].length,
  })) as unknown as TableState['players'];

  return {
    matchId: state.matchId,
    rules: state.rules,
    phase: state.phase,
    roundNumber: state.roundNumber,
    hakem: state.hakem,
    trumpSuit: state.trumpSuit,
    players,
    turn: state.turn,
    ledSuit: state.ledSuit,
    trick: state.trick.map((p) => ({ player: p.player, card: p.card })),
    lastTrick: state.lastTrick,
    completedTrickCount: state.completedTricks.length,
    playedCards: state.completedTricks.flatMap((t) => t.plays.map((p) => p.card)),
    tricksByTeam: [state.tricksByTeam[0], state.tricksByTeam[1]],
    tricksByPlayer: [...state.tricksByPlayer] as [number, number, number, number],
    scores: [state.scores[0], state.scores[1]],
    roundHistory: state.roundHistory,
    result: state.result,
    version: state.version,
  };
}

export function projectFor(state: GameState, seat: PlayerIndex): PlayerView {
  if (seat !== 0 && seat !== 1 && seat !== 2 && seat !== 3) {
    throw new Error('seat must be 0..3');
  }
  const base = projectPublic(state);
  return {
    ...base,
    you: seat,
    yourTeam: (seat % 2) as Team,
    hand: state.hands[seat].slice(),
    legalCardIds: getLegalMoves(state, seat).map((c) => c.id),
    canDeclareTrump: state.phase === 'awaitingTrump' && state.hakem === seat,
  };
}

/** All card ids visible in a projection (used by isolation tests). */
export function visibleCardIds(view: PlayerView | TableState): string[] {
  const ids: string[] = [];
  if ('hand' in view) ids.push(...view.hand.map((c) => c.id));
  ids.push(...view.trick.map((p) => p.card.id));
  ids.push(...view.playedCards.map((c) => c.id));
  if (view.lastTrick) ids.push(...view.lastTrick.plays.map((p) => p.card.id));
  return ids;
}
