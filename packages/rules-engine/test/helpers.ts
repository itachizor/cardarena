import {
  assertInvariants,
  createMatch,
  declareTrump,
  getLegalMoves,
  mulberry32,
  playCard,
  startNextRound,
  SUITS,
  type Card,
  type GameState,
  type PlayerIndex,
  type PlayerInfo,
  type Rng,
} from '../src/index.js';

export const TEST_PLAYERS: readonly [PlayerInfo, PlayerInfo, PlayerInfo, PlayerInfo] = [
  { id: 'p0', name: 'North', seat: 0, isBot: false },
  { id: 'p1', name: 'East', seat: 1, isBot: true },
  { id: 'p2', name: 'South', seat: 2, isBot: true },
  { id: 'p3', name: 'West', seat: 3, isBot: true },
];

export function choose<T>(items: readonly T[], rng: Rng): T {
  if (items.length === 0) throw new Error('choose() on empty array');
  return items[Math.floor(rng() * items.length)];
}

export function newSeededMatch(seed: number, targetScore = 7): GameState {
  return createMatch({ players: TEST_PLAYERS, startingHakem: 0, seed, rules: { targetScore } });
}

/** Declare trump if needed, then play random legal cards until the round ends. */
export function playRoundRandomly(
  stateIn: GameState,
  rng: Rng,
  trumpSuit: string = SUITS[Math.floor(rng() * 4)],
): { state: GameState; cardsPlayed: number } {
  let state = stateIn;
  if (state.phase === 'awaitingTrump') {
    const result = declareTrump(state, state.hakem, trumpSuit as (typeof SUITS)[number]);
    if (!result.ok) throw new Error(`declareTrump failed: ${result.error.code}`);
    state = result.value;
  }
  let cardsPlayed = 0;
  let guard = 0;
  while (state.phase === 'playing') {
    if (guard++ > 60) throw new Error('round did not terminate');
    const seat = state.turn as PlayerIndex;
    const legal: Card[] = getLegalMoves(state, seat);
    if (legal.length === 0) throw new Error('no legal moves for active player');
    const result = playCard(state, seat, choose(legal, rng).id);
    if (!result.ok) throw new Error(`legal move rejected: ${result.error.code}`);
    state = result.value;
    cardsPlayed += 1;
    assertInvariants(state);
  }
  return { state, cardsPlayed };
}

export function playMatchRandomly(
  seed: number,
  options: { targetScore?: number; maxRounds?: number } = {},
): { state: GameState; actions: number } {
  const rng = mulberry32((seed * 2654435761) >>> 0);
  let state = newSeededMatch(seed, options.targetScore ?? 7);
  let actions = 0;
  let guard = 0;
  while (state.phase !== 'matchOver' && guard++ < (options.maxRounds ?? 40)) {
    const played = playRoundRandomly(state, rng);
    state = played.state;
    actions += played.cardsPlayed;
    if (state.phase === 'roundOver') {
      const next = startNextRound(state, { seed: (seed + state.roundNumber * 7919) >>> 0 });
      if (!next.ok) throw new Error(`startNextRound failed: ${next.error.code}`);
      state = next.value;
    }
    assertInvariants(state);
  }
  return { state, actions };
}
