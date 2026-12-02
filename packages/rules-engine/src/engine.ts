/**
 * Hokm rules engine — pure functions over immutable game state.
 *
 * There is intentionally no timer, no animation, no networking and no storage
 * in this module. Every transition is deterministic, validated server-side, and
 * returns a typed RuleResult. See docs/game-rules.md for the exact variant.
 */

import { createDeck, type Card, type Suit, cardById, isSuit, sortHand } from './cards.js';
import { cryptoRandomInt, cryptoShuffle, mulberry32, shuffle, type Rng } from './rng.js';
import {
  DEFAULT_RULES,
  nextSeat,
  teamOf,
  type CompletedTrick,
  type GameEvent,
  type GameRules,
  type GameState,
  type NewMatchOptions,
  type Phase,
  type PlayerIndex,
  type RoundSummary,
  type RuleError,
  type RuleErrorCode,
  type RuleResult,
  type Team,
} from './types.js';

const CARDS_PER_PLAYER = 13;
const HAKEM_INITIAL_CARDS = 5;
const TRICKS_PER_ROUND = 13;
const TRICKS_TO_WIN = 7;

function fail(code: RuleErrorCode, message: string): { ok: false; error: RuleError } {
  return { ok: false, error: { code, message } };
}

function ok<T>(value: T, events: GameEvent[] = []): RuleResult<T> {
  return { ok: true, value, events };
}

function resolveRules(partial?: Partial<GameRules>): GameRules {
  const rules = { ...DEFAULT_RULES, ...partial };
  if (!Number.isInteger(rules.targetScore) || rules.targetScore < 1 || rules.targetScore > 13) {
    throw new Error('targetScore must be an integer between 1 and 13');
  }
  if (!Number.isInteger(rules.sweepBonus) || rules.sweepBonus < 1) {
    throw new Error('sweepBonus must be a positive integer');
  }
  return Object.freeze(rules);
}

/** Validate a 4-player seat assignment. Throws on programmer error. */
function validatePlayers(players: NewMatchOptions['players']): void {
  if (players.length !== 4) throw new Error('Hokm requires exactly 4 players');
  const seats = new Set(players.map((p) => p.seat));
  if (seats.size !== 4 || !seats.has(0) || !seats.has(1) || !seats.has(2) || !seats.has(3)) {
    throw new Error('players must occupy seats 0..3 exactly once');
  }
  if (new Set(players.map((p) => p.id)).size !== 4) {
    throw new Error('player ids must be unique');
  }
}

function validateDeck(deck: readonly Card[]): void {
  if (deck.length !== 52) throw new Error('A Hokm deck must contain exactly 52 cards');
  const expected = new Set(createDeck().map((c) => c.id));
  const seen = new Set<string>();
  for (const card of deck) {
    if (!expected.has(card.id) || seen.has(card.id)) {
      throw new Error(`Invalid deck: duplicate or unknown card ${card.id}`);
    }
    seen.add(card.id);
  }
}

interface DealResult {
  hands: [Card[], Card[], Card[], Card[]];
  undealt: Card[];
}

/**
 * Deal 5 cards to the hakem. The hakem then declares trump and the rest of the
 * deck is distributed one card at a time clockwise starting left of the hakem.
 */
function dealInitial(deck: readonly Card[], hakem: PlayerIndex): DealResult {
  const cards = deck.slice();
  const hands: DealResult['hands'] = [[], [], [], []];
  hands[hakem] = cards.splice(0, HAKEM_INITIAL_CARDS);
  return { hands, undealt: cards };
}

function dealRemaining(
  handsIn: readonly (readonly Card[])[],
  undealtIn: readonly Card[],
  hakem: PlayerIndex,
): { hands: [Card[], Card[], Card[], Card[]]; undealt: Card[] } {
  const hands: [Card[], Card[], Card[], Card[]] = handsIn.map((h) => h.slice()) as [
    Card[],
    Card[],
    Card[],
    Card[],
  ];
  const undealt = undealtIn.slice();
  let seat = nextSeat(hakem);
  let guard = 0;
  while (undealt.length > 0) {
    if (guard++ > 200) throw new Error('dealRemaining did not terminate');
    if (hands[seat].length < CARDS_PER_PLAYER) {
      const card = undealt.shift();
      if (!card) break;
      hands[seat].push(card);
    }
    seat = nextSeat(seat);
  }
  return { hands, undealt };
}

function dealRemainingPackets(
  hands: GameState['hands'],
  undealt: readonly Card[],
  hakem: PlayerIndex,
): ReturnType<typeof dealRemaining> {
  const next = hands.map((hand) => [...hand]) as ReturnType<typeof dealRemaining>['hands'];
  let offset = 0;
  let seat = nextSeat(hakem);
  for (let player = 0; player < 3; player += 1) {
    next[seat].push(...undealt.slice(offset, offset + 5));
    offset += 5;
    seat = nextSeat(seat);
  }
  for (let packet = 0; packet < 2; packet += 1) {
    for (let player = 0; player < 4; player += 1) {
      next[seat].push(...undealt.slice(offset, offset + 4));
      offset += 4;
      seat = nextSeat(seat);
    }
  }
  return { hands: next, undealt: undealt.slice(offset) };
}

function freshDealState(
  base: Pick<
    GameState,
    'matchId' | 'rules' | 'players' | 'scores' | 'roundHistory' | 'roundNumber' | 'version'
  >,
  hakem: PlayerIndex,
  seed: number | null,
  explicitDeck?: readonly Card[],
): GameState {
  const deck = explicitDeck
    ? validateAndCopyDeck(explicitDeck)
    : seed !== null
      ? shuffle(createDeck(), mulberry32(seed))
      : cryptoShuffle(createDeck());
  const { hands, undealt } = dealInitial(deck, hakem);
  return {
    ...base,
    phase: 'awaitingTrump',
    hakem,
    trumpSuit: null,
    hands,
    undealt,
    turn: null,
    ledSuit: null,
    trick: [],
    completedTricks: [],
    lastTrick: null,
    tricksByTeam: [0, 0],
    tricksByPlayer: [0, 0, 0, 0],
    result: null,
    seed,
  };
}

function validateAndCopyDeck(deck: readonly Card[]): Card[] {
  validateDeck(deck);
  return deck.slice();
}

/**
 * Create a match and deal the opening hand to the hakem.
 * When `options.seed` is omitted (online/unseeded play), both the initial hakem
 * and the 52-card deal are chosen via unbiased CSPRNG (`cryptoRandomInt` / `cryptoShuffle`).
 * When `options.seed` is provided (tests/replays), deterministic `mulberry32` is used.
 */
export function createMatch(options: NewMatchOptions): GameState {
  validatePlayers(options.players);
  const rules = resolveRules(options.rules);
  const hasExplicitSeed = options.seed !== undefined;
  if (hasExplicitSeed && (!Number.isInteger(options.seed) || options.seed! < 0 || options.seed! > 0xffffffff)) {
    throw new Error('seed must be a uint32');
  }
  const seed: number | null = hasExplicitSeed ? options.seed! : null;
  const hakem =
    options.startingHakem ??
    (seed !== null
      ? (Math.floor(mulberry32(seed)() * 4) as PlayerIndex)
      : (cryptoRandomInt(4) as PlayerIndex));
  if (hakem !== 0 && hakem !== 1 && hakem !== 2 && hakem !== 3) {
    throw new Error('startingHakem must be 0..3');
  }
  const matchIdSuffix = seed !== null ? seed.toString(16) : cryptoRandomInt(0x1_0000_0000).toString(16);
  const base = {
    matchId: options.matchId ?? `local-${matchIdSuffix}`,
    rules,
    players: options.players,
    scores: [0, 0] as const,
    roundHistory: [] as RoundSummary[],
    roundNumber: 1,
    version: 1,
  };
  const state = freshDealState(base, hakem, seed, options.deck);
  return state;
}

/** The hakem declares the trump suit; remaining cards are dealt immediately. */
export function declareTrump(state: GameState, seat: PlayerIndex, suit: Suit): RuleResult<GameState> {
  if (state.phase === 'matchOver') return fail('GAME_OVER', 'The match has already finished');
  if (state.phase !== 'awaitingTrump') return fail('WRONG_PHASE', 'Trump has already been declared');
  if (seat !== state.hakem) return fail('NOT_HAKEM', 'Only the hakem may declare trump');
  if (!isSuit(suit)) return fail('INVALID_SUIT', 'Unknown suit');

  const deal = state.rules.dealMode === 'packets' ? dealRemainingPackets : dealRemaining;
  const { hands, undealt } = deal(state.hands, state.undealt, state.hakem);
  const next: GameState = {
    ...state,
    phase: 'playing',
    trumpSuit: suit,
    hands,
    undealt,
    turn: state.hakem,
    ledSuit: null,
    trick: [],
    version: state.version + 1,
  };
  return ok(next, [
    { type: 'trumpDeclared', player: seat, suit },
  ]);
}

export function getTeamOf(state: GameState, seat: PlayerIndex): Team {
  return teamOf(seat);
}

/**
 * The currently winning play of a partial (or complete) trick, or null if the
 * trick has no plays yet. Used both by trick resolution and by the AI.
 */
export function bestPlay(
  plays: readonly { player: PlayerIndex; card: Card }[],
  trumpSuit: Suit,
): { player: PlayerIndex; card: Card } | null {
  if (plays.length === 0) return null;
  const ledSuit = plays[0].card.suit;
  let best = plays[0];
  for (const play of plays.slice(1)) {
    const bothTrump = play.card.suit === trumpSuit && best.card.suit === trumpSuit;
    const playTrumps = play.card.suit === trumpSuit && best.card.suit !== trumpSuit;
    const sameSuitHigher =
      play.card.suit === best.card.suit &&
      best.card.suit === ledSuit &&
      play.card.value > best.card.value;
    if (bothTrump && play.card.value > best.card.value) best = play;
    else if (playTrumps) best = play;
    else if (sameSuitHigher) best = play;
  }
  return best;
}

/** Seat currently winning a partial trick, or null when the trick is empty. */
export function currentTrickWinner(
  plays: readonly { player: PlayerIndex; card: Card }[],
  trumpSuit: Suit,
): PlayerIndex | null {
  return bestPlay(plays, trumpSuit)?.player ?? null;
}

/** Determine the winning seat of a completed 4-card trick. */
export function trickWinner(plays: readonly { player: PlayerIndex; card: Card }[], trumpSuit: Suit): PlayerIndex {
  if (plays.length !== 4) throw new Error('A trick must contain exactly 4 plays');
  return bestPlay(plays, trumpSuit)!.player;
}

/** All cards the player may legally play right now (empty if not their turn). */
export function getLegalMoves(state: GameState, seat: PlayerIndex): Card[] {
  if (state.phase !== 'playing' || state.turn !== seat) return [];
  const hand = state.hands[seat];
  if (state.trick.length === 0) return sortHand(hand);
  const ledSuit = state.trick[0].card.suit;
  const following = hand.filter((c) => c.suit === ledSuit);
  return sortHand(following.length > 0 ? following : hand);
}

export function isLegalMove(state: GameState, seat: PlayerIndex, cardId: string): boolean {
  return getLegalMoves(state, seat).some((c) => c.id === cardId);
}

/** Play a card from the acting seat's hand. Server must call this for all moves. */
export function playCard(state: GameState, seat: PlayerIndex, cardId: string): RuleResult<GameState> {
  if (state.phase === 'matchOver') return fail('GAME_OVER', 'The match has already finished');
  if (state.phase === 'roundOver') return fail('WRONG_PHASE', 'The round has ended');
  if (state.phase !== 'playing') return fail('WRONG_PHASE', 'Trump has not been declared yet');
  if (state.turn !== seat) return fail('NOT_YOUR_TURN', 'It is not your turn');

  const hand = state.hands[seat];
  const card = hand.find((c) => c.id === cardId);
  if (!card) return fail('CARD_NOT_IN_HAND', 'That card is not in your hand');

  if (state.trick.length > 0) {
    const ledSuit = state.trick[0].card.suit;
    const canFollow = hand.some((c) => c.suit === ledSuit);
    if (canFollow && card.suit !== ledSuit) {
      return fail('MUST_FOLLOW_SUIT', `You must play a ${ledSuit} card`);
    }
  }

  const hands = state.hands.map((h) => h.slice()) as [
    Card[],
    Card[],
    Card[],
    Card[],
  ];
  hands[seat] = hand.filter((c) => c.id !== cardId);
  const trick = [...state.trick, { player: seat, card }];

  const events: GameEvent[] = [{ type: 'cardPlayed', player: seat, card }];

  if (trick.length < 4) {
    const next: GameState = {
      ...state,
      hands,
      trick,
      ledSuit: trick[0].card.suit,
      turn: nextSeat(seat),
      version: state.version + 1,
    };
    return ok(next, events);
  }

  // Trick complete: resolve winner and update counts.
  const trumpSuit = state.trumpSuit;
  if (!trumpSuit) return fail('INVALID_ACTION', 'Trump suit missing during play');
  const completed: CompletedTrick = {
    leader: trick[0].player,
    ledSuit: trick[0].card.suit,
    plays: trick,
    winner: trickWinner(trick, trumpSuit),
  };
  const tricksByTeam: [number, number] = [
    state.tricksByTeam[0],
    state.tricksByTeam[1],
  ];
  tricksByTeam[teamOf(completed.winner)] += 1;
  const tricksByPlayer = [...state.tricksByPlayer] as [number, number, number, number];
  tricksByPlayer[completed.winner] += 1;
  events.push({ type: 'trickCompleted', trick: completed });

  const version = state.version + 1;
  const completedTricks = [...state.completedTricks, completed];

  const roundFinished = state.rules.roundMode === 'first-seven'
    ? Math.max(...tricksByTeam) >= TRICKS_TO_WIN
    : completedTricks.length === TRICKS_PER_ROUND;
  if (roundFinished) {
    const finalized = finalizeRound(
      {
        ...state,
        hands,
        trick: [],
        ledSuit: null,
        lastTrick: completed,
        completedTricks,
        tricksByTeam,
        tricksByPlayer,
        turn: null,
        version,
      },
      events,
    );
    return finalized;
  }

  const next: GameState = {
    ...state,
    hands,
    trick: [],
    ledSuit: null,
    lastTrick: completed,
    completedTricks,
    tricksByTeam,
    tricksByPlayer,
    turn: completed.winner,
    version,
  };
  return ok(next, events);
}

function finalizeRound(state: GameState, events: GameEvent[]): RuleResult<GameState> {
  const [a, b] = state.tricksByTeam;
  const winningTeam: Team = a > b ? 0 : 1;
  const winnerTricks = winningTeam === 0 ? a : b;
  const classic = state.rules.roundMode === 'first-seven';
  const sweep = classic ? Math.min(a, b) === 0 : winnerTricks === TRICKS_PER_ROUND;
  const pointsAwarded = sweep
    ? state.rules.sweepBonus + (classic && winningTeam !== (state.hakem % 2) ? 1 : 0)
    : 1;
  const scores: [number, number] = [state.scores[0], state.scores[1]];
  scores[winningTeam] += pointsAwarded;

  const summary: RoundSummary = {
    roundNumber: state.roundNumber,
    hakem: state.hakem,
    trumpSuit: state.trumpSuit as Suit,
    tricksByTeam: [a, b],
    tricksByPlayer: state.tricksByPlayer,
    winningTeam,
    pointsAwarded,
    sweep,
    scoresAfter: scores,
  };
  const roundHistory = [...state.roundHistory, summary];
  events.push({ type: 'roundCompleted', summary });

  const matchFinished = scores[winningTeam] >= state.rules.targetScore;
  if (matchFinished) {
    const result = {
      winnerTeam: winningTeam,
      scores,
      roundsPlayed: state.roundNumber,
      completedAtVersion: state.version,
    } as const;
    events.push({ type: 'matchCompleted', result });
    return ok(
      {
        ...state,
        phase: 'matchOver',
        scores,
        roundHistory,
        result,
      },
      events,
    );
  }

  return ok(
    {
      ...state,
      phase: 'roundOver',
      scores,
      roundHistory,
    },
    events,
  );
}

/**
 * Begin the next round after a completed round. Hakem keeps the role when their
 * team won the round; otherwise the role passes to the next seat clockwise.
 */
export function startNextRound(
  state: GameState,
  options: { seed?: number; deck?: readonly Card[] } = {},
): RuleResult<GameState> {
  if (state.phase === 'matchOver') return fail('GAME_OVER', 'The match has already finished');
  if (state.phase !== 'roundOver') return fail('WRONG_PHASE', 'The current round is not finished');
  const lastRound = state.roundHistory[state.roundHistory.length - 1];
  if (!lastRound) return fail('INVALID_ACTION', 'Missing round history');
  const hakem =
    teamOf(state.hakem) === lastRound.winningTeam ? state.hakem : nextSeat(state.hakem);
  const hasExplicitSeed = options.seed !== undefined;
  if (hasExplicitSeed && (!Number.isInteger(options.seed) || options.seed! < 0 || options.seed! > 0xffffffff)) {
    throw new Error('seed must be a uint32');
  }
  const nextRoundNumber = state.roundNumber + 1;
  const seed: number | null = hasExplicitSeed
    ? options.seed!
    : state.seed !== null
      ? (state.seed + nextRoundNumber * 997) >>> 0
      : null;
  const base = {
    matchId: state.matchId,
    rules: state.rules,
    players: state.players,
    scores: state.scores,
    roundHistory: state.roundHistory,
    roundNumber: nextRoundNumber,
    version: state.version + 1,
  };
  const next = freshDealState(base, hakem, seed, options.deck);
  return ok(next, [{ type: 'roundStarted', roundNumber: next.roundNumber, hakem }]);
}

export function getMatchResult(state: GameState): GameState['result'] {
  if (state.phase !== 'matchOver' || !state.result) return null;
  return state.result;
}

/**
 * Internal consistency checks. Used by tests, simulations, and development
 * assertions; a violation is a programming error, not a player error.
 */
export function checkInvariants(state: GameState): string[] {
  const problems: string[] = [];
  const ids: string[] = [];
  const pushCards = (cards: readonly Card[], where: string) => {
    for (const c of cards) {
      ids.push(c.id);
      const canonical = cardById(c.id);
      if (!canonical) problems.push(`unknown card ${c.id} in ${where}`);
    }
  };
  state.hands.forEach((hand, seat) => pushCards(hand, `hand ${seat}`));
  pushCards(state.trick.map((p) => p.card), 'trick');
  pushCards(state.completedTricks.flatMap((t) => t.plays.map((p) => p.card)), 'completedTricks');
  pushCards(state.undealt, 'undealt');

  if (new Set(ids).size !== ids.length) problems.push('duplicate card instance');
  if (ids.length !== 52) problems.push(`expected 52 accounted-for cards, found ${ids.length}`);

  const trickCount = state.completedTricks.length;
  if (trickCount > TRICKS_PER_ROUND) problems.push('too many completed tricks');
  if (state.tricksByTeam[0] + state.tricksByTeam[1] !== trickCount) {
    problems.push('team trick counts do not sum to completed tricks');
  }
  if (state.tricksByPlayer.reduce((x, y) => x + y, 0) !== trickCount) {
    problems.push('player trick counts do not sum to completed tricks');
  }
  for (const t of state.completedTricks) {
    if (t.plays.length !== 4) problems.push('completed trick does not contain 4 plays');
  }

  const handSizes = state.hands.map((h) => h.length);
  if (state.phase === 'awaitingTrump') {
    if (handSizes[state.hakem] !== HAKEM_INITIAL_CARDS) problems.push('hakem should hold 5 cards');
    handSizes.forEach((n, i) => {
      if (i !== state.hakem && n !== 0) problems.push(`seat ${i} should hold 0 cards before trump`);
    });
    if (state.undealt.length !== 52 - HAKEM_INITIAL_CARDS) problems.push('wrong undealt count');
    if (state.trick.length !== 0) problems.push('trick must be empty before trump');
    if (state.turn !== null) problems.push('turn must be null before trump');
  }
  if (state.phase === 'playing') {
    if (state.undealt.length !== 0) problems.push('deck must be fully dealt during play');
    if (!state.trumpSuit) problems.push('playing phase requires a trump suit');
    if (Math.max(...handSizes) - Math.min(...handSizes) > 1) {
      problems.push('hand sizes differ by more than one');
    }
    if (state.trick.length > 3) problems.push('trick has too many plays');
    if (state.turn === null) problems.push('turn must be set during play');
    if (state.trick.length > 0) {
      if (state.turn === state.trick[state.trick.length - 1].player) {
        problems.push('same player cannot play twice in a trick');
      }
    }
  }
  if (state.phase === 'roundOver' || state.phase === 'matchOver') {
    if (state.rules.roundMode === 'first-seven') {
      if (Math.max(...state.tricksByTeam) !== TRICKS_TO_WIN) problems.push('round must end at seven tricks');
    } else if (trickCount !== TRICKS_PER_ROUND) problems.push('round ended before 13 tricks');
  }
  if (state.phase === 'matchOver') {
    if (!state.result) problems.push('matchOver requires a result');
    else if (Math.max(...state.result.scores) < state.rules.targetScore) {
      problems.push('matchOver before reaching target score');
    }
  }
  if (state.phase !== 'matchOver' && state.result) problems.push('result present before match end');
  const scoreSums: [number, number] = [0, 0];
  for (const round of state.roundHistory) scoreSums[round.winningTeam] += round.pointsAwarded;
  if (scoreSums[0] !== state.scores[0] || scoreSums[1] !== state.scores[1]) {
    problems.push('scores do not match round history');
  }
  return problems;
}

export function assertInvariants(state: GameState): void {
  const problems = checkInvariants(state);
  if (problems.length > 0) {
    throw new Error(`Hokm invariant violation: ${problems.join('; ')}`);
  }
}

export type { Rng, Phase };
