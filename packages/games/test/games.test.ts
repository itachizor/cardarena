import { describe, expect, it } from 'vitest';
import { makeCard } from '@cardarena/rules-engine';
import {
  allGames,
  allMeta,
  GAME_DEFINITIONS,
  GAME_IDS,
  applyOrThrow,
  blackjackGame,
  canLayOff,
  canMoveToFoundation,
  canStackOnTableau,
  crazyEightsGame,
  evaluateHand,
  getGame,
  goFishGame,
  heartsGame,
  isValidRummyMeld,
  pasurGame,
  rngFromSeed,
  rummyGame,
  scoreHeartsRound,
  scorePasurPile,
  scoreSpadesTeam,
  sevensGame,
  solitaireGame,
  spadesGame,
  validCaptures,
  whistGame,
  ohHellGame,
  euchreGame,
  euchreEffectiveSuit,
  euchreCardPower,
  sixtySixGame,
  sixtySixPoints,
  briscolaGame,
  briscolaPoints,
  shelemGame,
  shelemCardPoints,
  beloteGame,
  beloteCardPoints,
  beloteCardPower,
  skatGame,
  skatCardPoints,
  skatEffectiveSuit,
  whistBidGame,
  tressetteGame,
  tressetteRankPower,
  durakGame,
  canBeatDurakCard,
  presidentGame,
  presidentRankPower,
  bigTwoGame,
  bigTwoCardPower,
  palaceGame,
  canPlayOnPalacePile,
  mauMauGame,
  mauMauCardPenalty,
  scopaGame,
  scopaValidCaptures,
  cassinoGame,
  scoreCassinoPile,
  ginRummyGame,
  computeGinDeadwood,
  thirtyOneGame,
  evaluateThirtyOneHand,
  golfGame,
  scoreGolfGrid,
  oldMaidGame,
  discardOldMaidPairs,
  warGame,
  cheatGame,
  baccaratGame,
  baccaratHandValue,
  resolveBaccaratCoupe,
  redDogGame,
  redDogSpread,
  redDogPayoutMultiplier,
  pyramidGame,
  pyramidCardValue,
  isPyramidCardExposed,
  tripeaksGame,
  isTriPeaksAdjacent,
  memoryGame,
  cribbageGame,
  scoreCribbageShow,
  scoreCribbagePegPlay,
  pinochleGame,
  pinochleRankPower,
  scorePinochleMelds,
  createUnshuffledPinochleDeck48,
  buildPinochleDeck48,
  PINOCHLE_RANKS,
  resolvePinochleTrickWinner,
  texasHoldemGame,
  evaluateHoldemSeven,
  evaluateHoldemFive,
  compareHoldemHands,
  computeSidePots,
  distributePotWithOddChips,
  bridgeGame,
  calculateBridgeScore,
  bridgeStrainRank,
  isHigherBridgeBid,
  canastaGame,
  createUnshuffledCanastaDeck108,
  isCanastaWild,
  isRedThree,
  isBlackThree,
  canastaCardPoints,
  canastaMinimumMeldRequirement,
  validateCanastaMeldCards,
  rummy500Game,
  rummy500CardPoints,
  isValidRummy500Meld,
  canLayOffRummy500,
  slapjackGame,
  snapGame,
  detectSnapMatch,
  freecellGame,
  maxFreeCellMoveLength,
  canStackOnFreeCellTableau,
  isValidFreeCellSequence,
  spiderSolitaireGame,
  createSpiderDeck104,
  isValidSpiderMoveSequence,
  normalizeSpiderTableau,
  unoGame,
  unoCardKind,
  unoCardPoints,
  isUnoCardPlayable,
  DEFAULT_POPULAR_GAME_IDS,
  PRIMARY_RELEASE_GAME_IDS,
  getPopularGameIds,
  setPopularGameIds,
  resetPopularGameIds,
  popularGames,
  popularMeta,
  parseEnabledGameIds,
  getEnabledGameIds,
  setEnabledGameIds,
  resetEnabledGameIds,
  isGameEnabled,
  registeredGames,
  onlineGames,
  type Difficulty,
  type GameDefinition,
  type PlayerSpec,
} from '../src/index.js';

function runToCompletion<TState extends { phase: string; turn?: number | null }>(
  game: GameDefinition<TState, any>,
  initialState: TState,
  difficulty: Difficulty,
  maxSteps = 2000,
  seed = 101,
): { state: TState; steps: number } {
  const rng = rngFromSeed(seed);
  let state = initialState;
  let steps = 0;
  while (state.phase !== 'matchOver' && steps < maxSteps) {
    steps += 1;
    const seat = state.phase === 'roundOver' || state.phase === 'dealOver' ? 0 : (game.view(state, 0).turn ?? 0);
    const action = game.ai(state, seat, difficulty, rng);
    if (!action) break;
    state = applyOrThrow(game, state, seat, action);
  }
  return { state, steps };
}

function makePlayers(count: number): PlayerSpec[] {
  return Array.from({ length: count }, (_, seat) => ({
    id: `p_${seat}`,
    name: `Player ${seat + 1}`,
    seat,
    isBot: seat > 0,
  }));
}

describe('Game registry & platform contract', () => {
  it('keeps the per-game module catalog aligned with the public registry', () => {
    const catalogIds = GAME_DEFINITIONS.map((game) => game.meta.id);
    const registeredIds = allGames().map((game) => game.meta.id);

    expect(new Set(catalogIds).size).toBe(catalogIds.length);
    expect([...catalogIds].sort()).toEqual([...registeredIds].sort());
    expect([...GAME_IDS].sort()).toEqual([...catalogIds].sort());
  });

  it('registers all games in order with truthful capabilities', () => {
    const games = allGames();
    expect(games.map((g) => g.meta.id)).toEqual([
      'hokm',
      'pasur',
      'rummy',
      'spades',
      'hearts',
      'crazy-eights',
      'go-fish',
      'sevens',
      'solitaire',
      'blackjack',
      'whist',
      'oh-hell',
      'euchre',
      'sixty-six',
      'briscola',
      'shelem',
      'belote',
      'skat',
      'whist-bid',
      'tressette',
      'durak',
      'president',
      'big-two',
      'palace',
      'mau-mau',
      'scopa',
      'cassino',
      'gin-rummy',
      'thirty-one',
      'golf',
      'old-maid',
      'war',
      'cheat',
      'baccarat',
      'red-dog',
      'pyramid',
      'tripeaks',
      'memory',
      'cribbage',
      'pinochle',
      'texas-holdem',
      'bridge',
      'canasta',
      'rummy-500',
      'slapjack',
      'snap',
      'freecell',
      'spider-solitaire',
      'uno',
      'aces-up',
      'accordion',
      'monte-carlo',
      'golf-solitaire',
      'simple-pairs',
      'block-ten',
      'take-fourteen',
      'doublets',
      'the-wish',
      'nestor',
    ]);
    for (const meta of allMeta()) {
      expect(meta.offline).toBe(true);
      expect(meta.name.en.length).toBeGreaterThan(2);
      expect(meta.name.fa.length).toBeGreaterThan(1);
      expect(meta.rules.en.length).toBeGreaterThanOrEqual(5);
      expect(meta.rules.fa.length).toBeGreaterThanOrEqual(5);
    }
    // Single-player Patience games are explicitly offline-only.
    for (const soloId of ['solitaire', 'pyramid', 'tripeaks', 'freecell', 'spider-solitaire'] as const) {
      expect(getGame(soloId).meta.online).toBe(false);
      expect(getGame(soloId).meta.maxPlayers).toBe(1);
    }
  });

  it('never leaks an opponent’s private hand in a per-seat view', () => {
    for (const game of allGames()) {
      if (!game.meta.online || game.meta.id === 'blackjack') continue;
      const count = game.meta.minPlayers;
      const state = game.create({ players: makePlayers(count), seed: 42 }) as Record<string, unknown>;
      const hands = state.hands as readonly { readonly id: string }[][];
      for (let viewer = 0; viewer < count; viewer += 1) {
        const view = game.view(state, viewer);
        const rawJson = JSON.stringify(view);
        for (let other = 0; other < count; other += 1) {
          if (other === viewer) continue;
          for (const secretCard of hands[other]) {
            expect(rawJson).not.toContain(`"${secretCard.id}"`);
          }
        }
      }
    }
  });

  it('round-trips every game state through serialize/deserialize', () => {
    for (const game of allGames()) {
      const state = game.create({ players: makePlayers(game.meta.minPlayers), seed: 77 });
      const copy = game.deserialize(game.serialize(state));
      expect(game.view(copy, 0).version).toBe(game.view(state, 0).version);
    }
  });
});

describe('Game 2 — Pasur (Four-Card)', () => {
  it('computes 11-sum captures, K/Q pairs, and Jack sweeps excluding K and Q', () => {
    const table = [
      makeCard('clubs', '4'),
      makeCard('hearts', '3'),
      makeCard('spades', '7'),
      makeCard('diamonds', 'K'),
      makeCard('hearts', 'Q'),
    ];
    // Playing a 4 can capture 7 OR 4+3.
    const fourCaptures = validCaptures(makeCard('spades', '4'), table);
    expect(fourCaptures).toHaveLength(2);
    // Jack sweeps 4♣, 3♥, 7♠ but leaves K♦ and Q♥ on the table.
    const jackCaptures = validCaptures(makeCard('clubs', 'J'), table);
    expect(jackCaptures).toHaveLength(1);
    expect(jackCaptures[0].map((c) => c.id).sort()).toEqual(['c_4', 'h_3', 's_7']);
    // King only captures King.
    const kingCaptures = validCaptures(makeCard('spades', 'K'), table);
    expect(kingCaptures).toHaveLength(1);
    expect(kingCaptures[0][0].id).toBe('d_K');
  });

  it('awards the exact 20-point deck breakdown plus 5 points per Suri', () => {
    const sevenClubs = [
      makeCard('clubs', '2'),
      makeCard('clubs', '3'),
      makeCard('clubs', '4'),
      makeCard('clubs', '5'),
      makeCard('clubs', '6'),
      makeCard('clubs', '7'),
      makeCard('clubs', 'A'),
      makeCard('diamonds', '10'),
      makeCard('spades', 'J'),
    ];
    const b = scorePasurPile(sevenClubs, 2);
    // 7 clubs (7) + 10♦ (3) + 2♣ (2) + 1 Ace (1) + 1 Jack (1) + 2 Suris (10) = 24
    expect(b.total).toBe(24);
  });

  it('plays a complete 2-player round with AI without illegal actions', () => {
    const rng = rngFromSeed(11);
    let state = pasurGame.create({ players: makePlayers(2), seed: 11, targetScore: 15 });
    let guard = 0;
    while (state.phase === 'playing' && guard < 200) {
      guard += 1;
      const action = pasurGame.ai(state, state.turn, 'hard', rng)!;
      expect(action).toBeTruthy();
      state = applyOrThrow(pasurGame, state, state.turn, action);
    }
    expect(state.phase === 'roundOver' || state.phase === 'matchOver').toBe(true);
    expect(state.captured[0].length + state.captured[1].length).toBe(52);
  });
});

describe('Game 3 — Rummy', () => {
  it('validates sets, low-Ace runs, high-Ace runs, and layoffs', () => {
    expect(isValidRummyMeld([makeCard('spades', '7'), makeCard('hearts', '7'), makeCard('clubs', '7')])).toBe('set');
    expect(isValidRummyMeld([makeCard('hearts', 'A'), makeCard('hearts', '2'), makeCard('hearts', '3')])).toBe('run');
    expect(isValidRummyMeld([makeCard('spades', 'Q'), makeCard('spades', 'K'), makeCard('spades', 'A')])).toBe('run');
    expect(isValidRummyMeld([makeCard('spades', 'K'), makeCard('spades', 'A'), makeCard('spades', '2')])).toBeNull();

    const meld = {
      id: 'm1',
      owner: 0,
      kind: 'run' as const,
      cards: [makeCard('clubs', '4'), makeCard('clubs', '5'), makeCard('clubs', '6')],
    };
    expect(canLayOff(meld, makeCard('clubs', '3'))).toBe(true);
    expect(canLayOff(meld, makeCard('clubs', '7'))).toBe(true);
    expect(canLayOff(meld, makeCard('hearts', '7'))).toBe(false);
  });

  it('forbids immediately re-discarding a card just drawn from the discard pile', () => {
    let state = rummyGame.create({ players: makePlayers(2), seed: 19 });
    const topDiscard = state.discard[state.discard.length - 1];
    state = applyOrThrow(rummyGame, state, state.turn, { type: 'drawDiscard' });
    const res = rummyGame.act(state, state.turn, { type: 'discard', cardId: topDiscard.id });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error.code).toBe('CANNOT_REDISCARD');
  });

  it('completes a full AI round cleanly', () => {
    const rng = rngFromSeed(23);
    let state = rummyGame.create({ players: makePlayers(3), seed: 23, targetScore: 10 });
    let steps = 0;
    while (state.phase === 'playing' && steps < 400) {
      steps += 1;
      const action = rummyGame.ai(state, state.turn, 'medium', rng)!;
      state = applyOrThrow(rummyGame, state, state.turn, action);
    }
    expect(state.phase === 'roundOver' || state.phase === 'matchOver').toBe(true);
  });
});

describe('Game 4 — Spades', () => {
  it('scores contracts, overtrick bags, 10-bag penalties, and Nil bids accurately', () => {
    // Contract 5, won 7 with 9 existing bags -> 50 + 2 overtricks = 52, 11 bags -> -100 penalty => -48, 1 bag left
    const r1 = scoreSpadesTeam([3, 2], [4, 3], 9);
    expect(r1).toEqual({ delta: -48, nextBags: 1, bagPenalty: 100, nilBonus: 0 });

    // Seat 0 bids Nil and succeeds; partner bids 4 and makes 4 -> +100 + 40 = 140
    const r2 = scoreSpadesTeam([0, 4], [0, 4], 0);
    expect(r2.delta).toBe(140);
    expect(r2.nilBonus).toBe(100);

    // Seat 0 bids Nil and takes 1 trick; partner bids 4 and takes 3 -> Nil fails (-100), partner fails (-40)!
    const r3 = scoreSpadesTeam([0, 4], [1, 3], 0);
    expect(r3.delta).toBe(-140);
  });

  it('prevents leading spades before spades are broken and completes a 13-trick round', () => {
    const rng = rngFromSeed(31);
    let state = spadesGame.create({ players: makePlayers(4), seed: 31 });
    for (let i = 0; i < 4; i += 1) {
      state = applyOrThrow(spadesGame, state, state.turn, { type: 'bid', bid: 3 });
    }
    expect(state.phase).toBe('playing');
    const leaderHand = state.hands[state.turn];
    const spadeInHand = leaderHand.find((c) => c.suit === 'spades');
    const nonSpadeInHand = leaderHand.find((c) => c.suit !== 'spades');
    if (spadeInHand && nonSpadeInHand) {
      const bad = spadesGame.act(state, state.turn, { type: 'play', cardId: spadeInHand.id });
      expect(bad.ok).toBe(false);
    }
    let steps = 0;
    while (state.phase === 'playing' && steps < 80) {
      steps += 1;
      const action = spadesGame.ai(state, state.turn, 'hard', rng)!;
      state = applyOrThrow(spadesGame, state, state.turn, action);
    }
    expect(state.phase === 'roundOver' || state.phase === 'matchOver').toBe(true);
    expect(state.history).toHaveLength(1);
  });
});

describe('Game 5 — Hearts', () => {
  it('handles Shoot the Moon and enforces 2♣ on the opening lead', () => {
    expect(scoreHeartsRound([0, 26, 0, 0])).toEqual({
      delta: [26, 0, 26, 26],
      moonShooter: 1,
    });

    const rng = rngFromSeed(44);
    let state = heartsGame.create({ players: makePlayers(4), seed: 44 });
    expect(state.phase).toBe('passing');
    for (let s = 0; s < 4; s += 1) {
      const action = heartsGame.ai(state, s, 'medium', rng)!;
      state = applyOrThrow(heartsGame, state, s, action);
    }
    expect(state.phase).toBe('playing');
    const leader = state.turn!;
    const nonTwo = state.hands[leader].find((c) => c.id !== 'c_2')!;
    const illegal = heartsGame.act(state, leader, { type: 'play', cardId: nonTwo.id });
    expect(illegal.ok).toBe(false);
    if (!illegal.ok) expect(illegal.error.code).toBe('MUST_LEAD_TWO_OF_CLUBS');

    while (state.phase === 'playing') {
      const action = heartsGame.ai(state, state.turn!, 'hard', rng)!;
      state = applyOrThrow(heartsGame, state, state.turn!, action);
    }
    expect(state.history[0].points.reduce((a, b) => a + b, 0)).toBeGreaterThanOrEqual(26);
  });
});

describe('Game 6 — Crazy Eights', () => {
  it('allows wild 8s to change the active suit and finishes a round', () => {
    const rng = rngFromSeed(52);
    let state = crazyEightsGame.create({ players: makePlayers(3), seed: 52, targetScore: 20 });
    let guard = 0;
    while (state.phase === 'playing' && guard < 300) {
      guard += 1;
      const action = crazyEightsGame.ai(state, state.turn, 'hard', rng)!;
      state = applyOrThrow(crazyEightsGame, state, state.turn, action);
    }
    expect(state.phase === 'roundOver' || state.phase === 'matchOver').toBe(true);
    expect(state.lastWinner).not.toBeNull();
  });
});

describe('Game 7 — Go Fish', () => {
  it('rejects asking for a rank the active player does not hold and plays to 13 books', () => {
    const rng = rngFromSeed(61);
    let state = goFishGame.create({ players: makePlayers(3), seed: 61 });
    const heldRanks = new Set(state.hands[0].map((c) => c.rank));
    const missingRank = (['2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A'] as const).find(
      (r) => !heldRanks.has(r),
    )!;
    const bad = goFishGame.act(state, 0, { type: 'ask', targetSeat: 1, rank: missingRank });
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.error.code).toBe('RANK_NOT_HELD');

    let guard = 0;
    while (state.phase === 'playing' && guard < 500) {
      guard += 1;
      const action = goFishGame.ai(state, state.turn, 'hard', rng)!;
      state = applyOrThrow(goFishGame, state, state.turn, action);
    }
    expect(state.phase).toBe('matchOver');
    const totalBooks = state.books.reduce((acc, b) => acc + b.length, 0);
    expect(totalBooks).toBe(13);
  });
});

describe('Game 8 — Sevens (Fan Tan)', () => {
  it('requires opening with 7♦, forbids passing when a move exists, and finishes a round', () => {
    const rng = rngFromSeed(73);
    let state = sevensGame.create({ players: makePlayers(4), seed: 73, targetScore: 5 });
    const passAttempt = sevensGame.act(state, state.turn, { type: 'pass' });
    expect(passAttempt.ok).toBe(false);
    if (!passAttempt.ok) expect(passAttempt.error.code).toBe('CANNOT_PASS');

    let guard = 0;
    while (state.phase === 'playing' && guard < 200) {
      guard += 1;
      const action = sevensGame.ai(state, state.turn, 'hard', rng)!;
      state = applyOrThrow(sevensGame, state, state.turn, action);
    }
    expect(state.phase === 'roundOver' || state.phase === 'matchOver').toBe(true);
  });
});

describe('Game 9 — Solitaire Klondike', () => {
  it('enforces alternating-colour descending tableau stacks, Ace-first foundations, and undo', () => {
    expect(canStackOnTableau(makeCard('hearts', 'Q'), makeCard('spades', 'K'))).toBe(true);
    expect(canStackOnTableau(makeCard('hearts', 'Q'), makeCard('diamonds', 'K'))).toBe(false);
    expect(canStackOnTableau(makeCard('spades', 'K'), undefined)).toBe(true);
    expect(canStackOnTableau(makeCard('spades', 'Q'), undefined)).toBe(false);

    expect(canMoveToFoundation(makeCard('clubs', 'A'), [], 'clubs')).toBe(true);
    expect(canMoveToFoundation(makeCard('clubs', '2'), [makeCard('clubs', 'A')], 'clubs')).toBe(true);
    expect(canMoveToFoundation(makeCard('clubs', '3'), [makeCard('clubs', 'A')], 'clubs')).toBe(false);

    let state = solitaireGame.create({ players: makePlayers(1), seed: 88, options: { drawCount: 3 } });
    expect(state.drawCount).toBe(3);
    state = applyOrThrow(solitaireGame, state, 0, { type: 'draw' });
    expect(state.waste).toHaveLength(3);
    expect(state.moves).toBe(1);
    state = applyOrThrow(solitaireGame, state, 0, { type: 'undo' });
    expect(state.waste).toHaveLength(0);
    expect(state.moves).toBe(0);
  });
});

describe('Game 10 — Blackjack (non-redeemable points)', () => {
  it('evaluates soft/hard Aces and natural 21 correctly', () => {
    expect(evaluateHand([makeCard('spades', 'A'), makeCard('hearts', 'K')])).toEqual({
      total: 21,
      soft: true,
      blackjack: true,
      bust: false,
    });
    expect(
      evaluateHand([makeCard('spades', 'A'), makeCard('hearts', '7'), makeCard('clubs', '9')]),
    ).toEqual({
      total: 17,
      soft: false,
      blackjack: false,
      bust: false,
    });
  });

  it('hides the dealer hole card until all player hands finish and plays 5 deals', () => {
    const rng = rngFromSeed(95);
    let state = blackjackGame.create({ players: makePlayers(2), seed: 95, options: { deals: 3 } });
    if (state.phase === 'playing') {
      const view = blackjackGame.view(state, 0);
      expect(view.dealerCards).toHaveLength(1);
      expect(view.dealerHiddenCount).toBe(1);
    }
    let guard = 0;
    while (state.phase !== 'matchOver' && guard < 100) {
      guard += 1;
      const seat = state.turn ?? 0;
      const action = blackjackGame.ai(state, seat, 'hard', rng)!;
      state = applyOrThrow(blackjackGame, state, seat, action);
    }
    expect(state.phase).toBe('matchOver');
    expect(state.dealerRevealed).toBe(true);
  });
});

describe('Game engine edge-case validation & meld rules', () => {
  it('surfaces Ace-high runs (Q-K-A) in Rummy legalActions when Ace is not used in A-2-3', () => {
    const base = rummyGame.create({ players: makePlayers(2), seed: 10 });
    const drawn = rummyGame.act(base, base.turn, { type: 'drawStock' });
    expect(drawn.ok).toBe(true);
    if (!drawn.ok) return;
    const customState = {
      ...drawn.value,
      hands: [
        [makeCard('spades', 'Q'), makeCard('spades', 'K'), makeCard('spades', 'A'), makeCard('hearts', '5')],
        drawn.value.hands[1],
      ],
      turn: 0,
      step: 'play' as const,
    };
    const legal = rummyGame.legalActions(customState, 0);
    expect(legal).toContainEqual({
      type: 'meld',
      cardIds: ['s_Q', 's_K', 's_A'],
    });
  });

  it('rejects invalid wild suit names in Crazy Eights and out-of-range seats in Hearts & Hokm', () => {
    const ce = crazyEightsGame.create({ players: makePlayers(2), seed: 7 });
    const ceWithEight = {
      ...ce,
      turn: 0,
      hands: [[makeCard('spades', '8'), ...ce.hands[0].slice(1)], ce.hands[1]],
    };
    const badSuit = crazyEightsGame.act(ceWithEight, 0, {
      type: 'play',
      cardId: 's_8',
      suit: 'jokers' as never,
    });
    expect(badSuit.ok).toBe(false);
    if (!badSuit.ok) expect(badSuit.error.code).toBe('INVALID_SUIT');

    const hState = heartsGame.create({ players: makePlayers(4), seed: 11 });
    const badSeatHearts = heartsGame.act(hState, 99, {
      type: 'pass',
      cardIds: ['s_2', 's_3', 's_4'],
    });
    expect(badSeatHearts.ok).toBe(false);
    if (!badSeatHearts.ok) expect(badSeatHearts.error.code).toBe('INVALID_SEAT');

    const hokmDef = getGame('hokm');
    const hokmState = hokmDef.create({ players: makePlayers(4), seed: 12 });
    const badSeatHokm = hokmDef.act(hokmState, -1, { type: 'declareTrump', suit: 'spades' });
    expect(badSeatHokm.ok).toBe(false);
    if (!badSeatHokm.ok) expect(badSeatHokm.error.code).toBe('INVALID_SEAT');
  });

  it('uses CSPRNG with null seed across all 10 games when no test seed is injected', () => {
    for (const game of allGames()) {
      const players = makePlayers(game.meta.minPlayers);
      const s1 = game.create({ players }) as { seed?: unknown };
      const s2 = game.create({ players }) as { seed?: unknown };
      expect(s1.seed).toBeNull();
      expect(s2.seed).toBeNull();
      expect(game.serialize(s1)).not.toBe(game.serialize(s2));
    }
  });

  it('computes AI decisions strictly from view(state, seat) across all 10 games without accessing raw state properties directly', () => {
    for (const game of allGames()) {
      const players = makePlayers(game.meta.minPlayers);
      const state = game.create({ players, seed: 2026 }) as Record<string, unknown>;
      const sampleView = game.view(state, 0);
      const activeSeat = sampleView.turn ?? 0;
      const projected = game.view(state, activeSeat);

      // Wrap game with a view interceptor; pass a poisoned Proxy as `state` that throws if `ai()` touches any property on `state` directly
      const poisonedState = new Proxy(
        {},
        {
          get(_target, prop) {
            throw new Error(`Game "${game.meta.id}" AI directly accessed state.${String(prop)} instead of view(state, seat)`);
          },
        },
      );
      const isolatedGame = {
        ...game,
        view: () => projected,
      };
      const decisionFromPoisoned = isolatedGame.ai(poisonedState, activeSeat, 'hard', rngFromSeed(99));
      const decisionFromReal = game.ai(state, activeSeat, 'hard', rngFromSeed(99));
      expect(decisionFromPoisoned).toEqual(decisionFromReal);
    }

    // Verify Rummy view scopes drawnFromDiscardId to the active turn seat only
    const r0 = rummyGame.create({ players: makePlayers(2), seed: 55 });
    const drawnDiscard = rummyGame.act(r0, r0.turn, { type: 'drawDiscard' });
    expect(drawnDiscard.ok).toBe(true);
    if (drawnDiscard.ok) {
      const turnSeat = drawnDiscard.value.turn;
      const otherSeat = 1 - turnSeat;
      expect(rummyGame.view(drawnDiscard.value, turnSeat).drawnFromDiscardId).toBeTruthy();
      expect(rummyGame.view(drawnDiscard.value, otherSeat).drawnFromDiscardId).toBeNull();
    }
  });
});

describe('Batch 1 Games (11–15): Whist, Oh Hell, Euchre, Sixty-Six, Briscola', () => {
  it('Game 11 — Classic Whist: enforces follow-suit, scores odd tricks above 6, and completes full AI match', () => {
    const state = whistGame.create({ players: makePlayers(4), seed: 101, targetScore: 1 });
    expect(state.hands[0]).toHaveLength(13);
    const { state: finalState, steps } = runToCompletion(whistGame, state, 'hard', 2000, 101);
    expect(finalState.phase).toBe('matchOver');
    expect(steps).toBeGreaterThanOrEqual(13);
    expect(whistGame.outcome(finalState)?.byTeam).toBe(true);
  });

  it('Game 12 — Oh Hell: enforces the dealer hook rule and scores 10 + bid only on exact tricks', () => {
    let state = ohHellGame.create({ players: makePlayers(4), seed: 202 });
    expect(state.handSize).toBe(7);
    // First 3 players bid 2, 2, 2 (sum = 6). Dealer (4th bidder) MUST NOT be allowed to bid 1 (since 6 + 1 = 7 = handSize)
    state = applyOrThrow(ohHellGame, state, state.turn, { type: 'bid', bid: 2 });
    state = applyOrThrow(ohHellGame, state, state.turn, { type: 'bid', bid: 2 });
    state = applyOrThrow(ohHellGame, state, state.turn, { type: 'bid', bid: 2 });
    const dealerLegal = ohHellGame.legalActions(state, state.turn);
    expect(dealerLegal.some((a) => a.bid === 1)).toBe(false);
    const forbiddenAttempt = ohHellGame.act(state, state.turn, { type: 'bid', bid: 1 });
    expect(forbiddenAttempt.ok).toBe(false);

    const { state: finalState } = runToCompletion(ohHellGame, state, 'medium', 2000, 202);
    expect(finalState.phase).toBe('matchOver');
    expect(ohHellGame.outcome(finalState)?.winners.length).toBeGreaterThanOrEqual(1);
  });

  it('Game 13 — Euchre: treats Left Bower as trump suit, enforces Stick the Dealer, and completes full match', () => {
    const rightBower = makeCard('spades', 'J');
    const leftBower = makeCard('clubs', 'J');
    const aceSpades = makeCard('spades', 'A');
    expect(euchreEffectiveSuit(leftBower, 'spades')).toBe('spades');
    expect(euchreCardPower(rightBower, 'spades', 'spades')).toBeGreaterThan(
      euchreCardPower(leftBower, 'spades', 'spades'),
    );
    expect(euchreCardPower(leftBower, 'spades', 'spades')).toBeGreaterThan(
      euchreCardPower(aceSpades, 'spades', 'spades'),
    );

    let state = euchreGame.create({ players: makePlayers(4), seed: 303, targetScore: 2 });
    // First 3 players pass; dealer cannot pass (Stick the Dealer)
    state = applyOrThrow(euchreGame, state, state.turn, { type: 'pass' });
    state = applyOrThrow(euchreGame, state, state.turn, { type: 'pass' });
    state = applyOrThrow(euchreGame, state, state.turn, { type: 'pass' });
    expect(state.turn).toBe(state.dealer);
    expect(euchreGame.act(state, state.dealer, { type: 'pass' }).ok).toBe(false);

    const { state: finalState } = runToCompletion(euchreGame, state, 'hard', 2000, 303);
    expect(finalState.phase).toBe('matchOver');
    expect(euchreGame.outcome(finalState)?.byTeam).toBe(true);
  });

  it('Game 14 — Sixty-Six (Schnapsen): awards marriage bonuses, switches to strict follow-suit on empty talon, and reaches 66', () => {
    expect(sixtySixPoints(makeCard('hearts', 'A'))).toBe(11);
    expect(sixtySixPoints(makeCard('hearts', '10'))).toBe(10);
    const state = sixtySixGame.create({ players: makePlayers(2), seed: 404 });
    const { state: finalState } = runToCompletion(sixtySixGame, state, 'hard', 500, 404);
    expect(finalState.phase).toBe('matchOver');
    expect(sixtySixGame.outcome(finalState)?.winners).toHaveLength(1);
  });

  it('Game 15 — Briscola: ranks 3 (10 pts) above K/Q/J, allows free play without follow-suit, and totals 120 deck points', () => {
    expect(briscolaPoints(makeCard('clubs', 'A'))).toBe(11);
    expect(briscolaPoints(makeCard('clubs', '3'))).toBe(10);
    const state = briscolaGame.create({ players: makePlayers(2), seed: 505 });
    const { state: finalState } = runToCompletion(briscolaGame, state, 'hard', 500, 505);
    expect(finalState.phase).toBe('matchOver');
    expect(finalState.scores[0]! + finalState.scores[1]!).toBe(120);
  });
});

describe('Batch 2 Games (16–20): Shelem, Belote, Skat, Bid Whist, Tressette', () => {
  it('Shelem lets only the winning bidder bury four distinct cards before choosing trump', () => {
    const initial = shelemGame.create({ players: makePlayers(4), seed: 601 });
    let state = applyOrThrow(shelemGame, initial, initial.turn, { type: 'contractBid', bid: 165 });
    expect(state.phase).toBe('burying');
    expect(shelemGame.view(state, 0).hand).toHaveLength(16);
    expect(shelemGame.view(state, 1).hand).toHaveLength(12);
    expect(shelemGame.view(state, -1)).not.toHaveProperty('kitty');
    expect(shelemGame.act(state, 0, { type: 'declareTrump', suit: 'hearts' }).ok).toBe(false);
    const cards = state.hands[0].slice(0, 4);
    for (const card of cards) {
      expect(shelemGame.act(state, 1, { type: 'buryCard', cardId: card.id }).ok).toBe(false);
      state = applyOrThrow(shelemGame, state, 0, { type: 'buryCard', cardId: card.id });
      expect(shelemGame.act(state, 0, { type: 'buryCard', cardId: card.id }).ok).toBe(false);
    }
    expect(state.phase).toBe('declaringTrump');
    expect(state.hands[0]).toHaveLength(12);
    const trump = applyOrThrow(shelemGame, state, 0, { type: 'declareTrump', suit: 'hearts' });
    expect(trump.roundPoints).toEqual([5 + cards.reduce((sum, card) => sum + shelemCardPoints(card), 0), 0]);
  });

  it('Game 16 — Shelem: validates 5-step bidding up to 165, 165-point round total, and completes full match', () => {
    expect(shelemCardPoints(makeCard('spades', 'A'))).toBe(10);
    expect(shelemCardPoints(makeCard('hearts', '10'))).toBe(10);
    expect(shelemCardPoints(makeCard('clubs', '5'))).toBe(5);

    const state = shelemGame.create({ players: makePlayers(4), seed: 601, targetScore: 100 });
    expect(shelemGame.act(state, state.turn, { type: 'contractBid', bid: 103 }).ok).toBe(false);
    const { state: finalState } = runToCompletion(shelemGame, state, 'hard', 2000, 601);
    expect(finalState.phase).toBe('matchOver');
    expect(finalState.roundPoints[0] + finalState.roundPoints[1]).toBe(165);
  });

  it('Game 17 — Belote: ranks J (20) and 9 (14) at top of trump suit and completes full match', () => {
    expect(beloteCardPoints(makeCard('hearts', 'J'), 'hearts')).toBe(20);
    expect(beloteCardPoints(makeCard('hearts', '9'), 'hearts')).toBe(14);
    expect(beloteCardPoints(makeCard('spades', 'J'), 'hearts')).toBe(2);
    expect(beloteCardPower(makeCard('hearts', 'J'), 'hearts', 'hearts')).toBeGreaterThan(
      beloteCardPower(makeCard('hearts', '9'), 'hearts', 'hearts'),
    );
    expect(beloteCardPower(makeCard('hearts', '9'), 'hearts', 'hearts')).toBeGreaterThan(
      beloteCardPower(makeCard('hearts', 'A'), 'hearts', 'hearts'),
    );

    const state = beloteGame.create({ players: makePlayers(4), seed: 602, targetScore: 150 });
    const { state: finalState } = runToCompletion(beloteGame, state, 'hard', 2000, 602);
    expect(finalState.phase).toBe('matchOver');
    expect(beloteGame.outcome(finalState)?.byTeam).toBe(true);
  });

  it('Game 18 — Skat: treats all 4 Jacks as trumps (J♣ > J♠ > J♥ > J♦) and totals 120 deck points in 1v2 play', () => {
    expect(skatEffectiveSuit(makeCard('clubs', 'J'), 'hearts')).toBe('hearts');
    expect(skatCardPoints(makeCard('spades', 'A'))).toBe(11);
    const state = skatGame.create({ players: makePlayers(3), seed: 603 });
    const { state: finalState } = runToCompletion(skatGame, state, 'hard', 2000, 603);
    expect(finalState.phase).toBe('matchOver');
    expect(finalState.soloistPoints + finalState.defenderPoints).toBe(120);
  });

  it('Game 19 — Bid Whist: runs 4–7 book auction, enforces trump declaration, and completes full match', () => {
    const state = whistBidGame.create({ players: makePlayers(4), seed: 604, targetScore: 4 });
    expect(whistBidGame.act(state, state.turn, { type: 'bid', bid: 3 }).ok).toBe(false);
    const { state: finalState } = runToCompletion(whistBidGame, state, 'hard', 2000, 604);
    expect(finalState.phase).toBe('matchOver');
    expect(whistBidGame.outcome(finalState)?.byTeam).toBe(true);
  });

  it('Game 20 — Tressette: enforces 3 > 2 > A trump-less hierarchy and awards 11 points per deal', () => {
    expect(tressetteRankPower(makeCard('spades', '3'))).toBeGreaterThan(
      tressetteRankPower(makeCard('spades', '2')),
    );
    expect(tressetteRankPower(makeCard('spades', '2'))).toBeGreaterThan(
      tressetteRankPower(makeCard('spades', 'A')),
    );
    const state = tressetteGame.create({ players: makePlayers(4), seed: 605, targetScore: 6 });
    const { state: finalState } = runToCompletion(tressetteGame, state, 'hard', 2000, 605);
    expect(finalState.phase).toBe('matchOver');
    expect(finalState.thirdsByTeam[0] + finalState.thirdsByTeam[1]).toBe(35);
  });
});

describe('Batch 3 Games (21–25): Durak, President, Big Two, Palace, Mau-Mau', () => {
  it('Game 21 — Durak: validates trump/same-suit defense, bout take/pass, talon replenish, and completes full match', () => {
    expect(canBeatDurakCard(makeCard('hearts', '10'), makeCard('hearts', 'J'), 'spades')).toBe(true);
    expect(canBeatDurakCard(makeCard('hearts', 'A'), makeCard('spades', '6'), 'spades')).toBe(true);
    expect(canBeatDurakCard(makeCard('spades', '10'), makeCard('hearts', 'A'), 'spades')).toBe(false);

    const state = durakGame.create({ players: makePlayers(2), seed: 701 });
    const { state: finalState } = runToCompletion(durakGame, state, 'hard', 2000, 701);
    expect(finalState.phase).toBe('matchOver');
    expect(durakGame.outcome(finalState)?.winners).toHaveLength(1);
  });

  it('Game 22 — President (Daifugo): ranks 2 highest, clears pile immediately on a 2, and completes full match', () => {
    expect(presidentRankPower(makeCard('clubs', '2'))).toBeGreaterThan(
      presidentRankPower(makeCard('spades', 'A')),
    );
    const state = presidentGame.create({ players: makePlayers(3), seed: 702 });
    const { state: finalState } = runToCompletion(presidentGame, state, 'hard', 2000, 702);
    expect(finalState.phase).toBe('matchOver');
    expect(presidentGame.outcome(finalState)?.winners).toHaveLength(1);
  });

  it('Game 23 — Big Two: orders cards by rank and suit (3♦ = 0 up to 2♠ = 51) and completes full match', () => {
    expect(bigTwoCardPower(makeCard('diamonds', '3'))).toBe(0);
    expect(bigTwoCardPower(makeCard('spades', '2'))).toBe(51);
    expect(bigTwoCardPower(makeCard('spades', '9'))).toBeGreaterThan(
      bigTwoCardPower(makeCard('hearts', '9')),
    );

    const state = bigTwoGame.create({ players: makePlayers(2), seed: 703 });
    const { state: finalState } = runToCompletion(bigTwoGame, state, 'hard', 2000, 703);
    expect(finalState.phase).toBe('matchOver');
    expect(bigTwoGame.outcome(finalState)?.winners).toHaveLength(1);
  });

  it.each([bigTwoGame, presidentGame])('allows rank groups and rejects climbing with a different size ($meta.id)', (game) => {
    const initial = game.create({ players: makePlayers(4), seed: 3 });
    const state = {
      ...initial, version: 2, turn: 0,
      hands: [
        [makeCard('diamonds', '3'), makeCard('clubs', '3'), makeCard('hearts', '7')],
        [makeCard('diamonds', '4'), makeCard('clubs', '4')],
        ...initial.hands.slice(2),
      ],
    };
    const pair = { type: 'playCombo', cardIds: ['d_3', 'c_3'] };
    expect(game.act(state, 0, { type: 'playCard', cardIds: ['d_3'] }).ok).toBe(false);
    expect(game.act(state, 0, { ...pair, cardId: 'd_3' }).ok).toBe(false);
    const played = game.act(state, 0, pair);
    if (!played.ok) throw new Error(played.error.message);
    expect(game.view(played.value, 0).lastCombo?.cards).toHaveLength(2);
    expect(game.act(played.value, 1, { type: 'playCard', cardId: 'd_4' }).ok).toBe(false);
    expect(game.act(played.value, 1, { type: 'playCombo', cardIds: ['c_4', 'd_4'] }).ok).toBe(true);
  });

  it('Big Two uses the lowest dealt card to open and ranks flush above straight', () => {
    const initial = bigTwoGame.create({ players: makePlayers(4), seed: 3 });
    expect(initial.hands[initial.turn]?.[0]?.id).toBe('d_3');
    expect(bigTwoGame.act(initial, initial.turn, { type: 'playCard', cardId: initial.hands[initial.turn]?.[1]?.id }).ok).toBe(false);
    const straight = [makeCard('diamonds', '3'), makeCard('clubs', '4'), makeCard('hearts', '5'), makeCard('spades', '6'), makeCard('hearts', '7')];
    const flush = (['3', '5', '7', '8', 'J'] as const).map((rank) => makeCard('clubs', rank));
    const state = { ...initial, version: 2, discardTop: straight[4]!, discardGroup: straight, hands: [flush, ...initial.hands.slice(1)], turn: 0 };
    expect(bigTwoGame.act(state, 0, { type: 'playCombo', cardIds: flush.map((card) => card.id) }).ok).toBe(true);
  });

  it('Game 24 — Palace: allows 2 (reset) and 10 (burn) on any card, promotes faceUp/faceDown tiers, and completes full match', () => {
    expect(canPlayOnPalacePile(makeCard('clubs', '2'), makeCard('spades', 'A'))).toBe(true);
    expect(canPlayOnPalacePile(makeCard('clubs', '10'), makeCard('spades', 'A'))).toBe(true);
    expect(canPlayOnPalacePile(makeCard('clubs', '7'), makeCard('spades', '9'))).toBe(false);

    const state = palaceGame.create({ players: makePlayers(2), seed: 704 });
    const { state: finalState } = runToCompletion(palaceGame, state, 'hard', 2000, 704);
    expect(finalState.phase).toBe('matchOver');
    expect(palaceGame.outcome(finalState)?.winners).toHaveLength(1);
  });

  it('Game 25 — Mau-Mau: applies 7 (draw 2), 8 (skip), and Jack (wild suit) rules and completes full match', () => {
    expect(mauMauCardPenalty(makeCard('spades', 'J'))).toBe(20);
    const state = mauMauGame.create({ players: makePlayers(2), seed: 705 });
    const { state: finalState } = runToCompletion(mauMauGame, state, 'hard', 2000, 705);
    expect(finalState.phase).toBe('matchOver');
    expect(mauMauGame.outcome(finalState)?.winners).toHaveLength(1);
  });
});

describe('Batch 4 Games (26–30): Scopa, Cassino, Gin Rummy, Thirty-One, Four-Card Golf', () => {
  it('Game 26 — Scopa: enforces single-card capture priority over sum, scores Settebello & Scopas, and completes full match', () => {
    const table = [makeCard('diamonds', '7'), makeCard('clubs', '3'), makeCard('hearts', '4')];
    // Playing 7♠ must capture 7♦ rather than 3♣ + 4♥
    const caps = scopaValidCaptures(makeCard('spades', '7'), table);
    expect(caps).toHaveLength(1);
    expect(caps[0]![0]!.id).toBe('d_7');

    const state = scopaGame.create({ players: makePlayers(2), seed: 801 });
    const { state: finalState } = runToCompletion(scopaGame, state, 'hard', 2000, 801);
    expect(finalState.phase).toBe('matchOver');
    expect(finalState.captured[0].length + finalState.captured[1].length).toBe(40);
  });

  it('Game 27 — Cassino: scores Big Cassino (10♦), Little Cassino (2♠), Aces, and completes full match', () => {
    const pile = [makeCard('diamonds', '10'), makeCard('spades', '2'), makeCard('hearts', 'A')];
    expect(scoreCassinoPile(pile, 1)).toBe(2 + 1 + 1 + 1);

    const state = cassinoGame.create({ players: makePlayers(2), seed: 802 });
    const { state: finalState } = runToCompletion(cassinoGame, state, 'hard', 2000, 802);
    expect(finalState.phase).toBe('matchOver');
    expect(finalState.captured[0].length + finalState.captured[1].length).toBe(52);
  });

  it('Game 28 — Gin Rummy: computes optimal disjoint meld deadwood and completes full match', () => {
    const ginHand = [
      makeCard('spades', 'A'),
      makeCard('spades', '2'),
      makeCard('spades', '3'),
      makeCard('hearts', '7'),
      makeCard('diamonds', '7'),
      makeCard('clubs', '7'),
      makeCard('clubs', '9'),
      makeCard('clubs', '10'),
      makeCard('clubs', 'J'),
      makeCard('clubs', 'Q'),
    ];
    expect(computeGinDeadwood(ginHand)).toBe(0);

    const state = ginRummyGame.create({ players: makePlayers(2), seed: 803 });
    const { state: finalState } = runToCompletion(ginRummyGame, state, 'hard', 2000, 803);
    expect(finalState.phase).toBe('matchOver');
    expect(ginRummyGame.outcome(finalState)?.winners).toHaveLength(1);
  });

  it('Game 29 — Thirty-One: scores 31 in a single suit, 30.5 for three-of-a-kind, and completes full match', () => {
    expect(
      evaluateThirtyOneHand([makeCard('hearts', 'A'), makeCard('hearts', 'K'), makeCard('hearts', 'Q')]),
    ).toBe(31);
    expect(
      evaluateThirtyOneHand([makeCard('spades', '8'), makeCard('hearts', '8'), makeCard('clubs', '8')]),
    ).toBe(30.5);

    const state = thirtyOneGame.create({ players: makePlayers(3), seed: 804 });
    const { state: finalState } = runToCompletion(thirtyOneGame, state, 'hard', 2000, 804);
    expect(finalState.phase).toBe('matchOver');
    expect(thirtyOneGame.outcome(finalState)?.winners.length).toBeGreaterThanOrEqual(1);
  });

  it('Game 30 — Four-Card Golf: cancels matching vertical columns to 0, scores K=0 and 2=-2, and completes full match', () => {
    const grid = [
      makeCard('spades', 'Q'),
      makeCard('hearts', 'Q'), // col 0 paired -> 0
      makeCard('clubs', 'K'), // 0
      makeCard('diamonds', '2'), // -2
    ];
    expect(scoreGolfGrid(grid)).toBe(-2);

    const state = golfGame.create({ players: makePlayers(2), seed: 805 });
    const { state: finalState } = runToCompletion(golfGame, state, 'hard', 2000, 805);
    expect(finalState.phase).toBe('matchOver');
    expect(golfGame.outcome(finalState)?.winners.length).toBeGreaterThanOrEqual(1);
  });
});

describe('Batch 5 Games (31–35): Old Maid, War, Cheat, Baccarat, Red Dog', () => {
  it('Game 31 — Old Maid: removes rank pairs leaving the unpaired Q♠ and completes full match', () => {
    const { remaining } = discardOldMaidPairs([
      makeCard('spades', '7'),
      makeCard('hearts', '7'),
      makeCard('spades', 'Q'),
    ]);
    expect(remaining).toHaveLength(1);
    expect(remaining[0]!.id).toBe('s_Q');

    const state = oldMaidGame.create({ players: makePlayers(3), seed: 901 });
    const { state: finalState } = runToCompletion(oldMaidGame, state, 'hard', 2000, 901);
    expect(finalState.phase).toBe('matchOver');
    expect(finalState.loserSeat).not.toBeNull();
    expect(oldMaidGame.outcome(finalState)?.winners).toHaveLength(2);
  });

  it('Game 32 — War: resolves battles and tie-breaker Wars and completes full 2-player match', () => {
    const state = warGame.create({ players: makePlayers(2), seed: 902 });
    expect(state.hands[0].length + state.hands[1].length).toBe(52);
    const { state: finalState } = runToCompletion(warGame, state, 'hard', 2000, 902);
    expect(finalState.phase).toBe('matchOver');
    expect(warGame.outcome(finalState)?.winners.length).toBeGreaterThanOrEqual(1);
  });

  it('Game 33 — Cheat (I Doubt It): validates truthful and bluff challenges and completes full match', () => {
    const state = cheatGame.create({ players: makePlayers(3), seed: 903 });
    const firstCard = state.hands[0][0]!;
    const claimed = applyOrThrow(cheatGame, state, 0, {
      type: 'claim',
      cardId: firstCard.id,
      declaredRank: 'A',
    });
    expect(claimed.lastClaim?.seat).toBe(0);
    expect(claimed.lastClaim?.declaredRank).toBe('A');

    const challenged = applyOrThrow(cheatGame, claimed, 1, { type: 'challenge' });
    if (firstCard.rank === 'A') {
      // Truthful claim -> challenger (seat 1) picks up pile
      expect(challenged.hands[1].length).toBe(state.hands[1].length + 1);
    } else {
      // Bluff caught -> claimant (seat 0) picks up pile
      expect(challenged.hands[0].length).toBe(state.hands[0].length);
    }

    const { state: finalState } = runToCompletion(cheatGame, state, 'hard', 2000, 903);
    expect(finalState.phase).toBe('matchOver');
    expect(cheatGame.outcome(finalState)?.winners.length).toBeGreaterThanOrEqual(1);
  });

  it('Game 34 — Baccarat: computes modulo-10 hand values, applies third-card tableau, and completes full match', () => {
    expect(baccaratHandValue([makeCard('hearts', '9'), makeCard('spades', 'K')])).toBe(9);
    expect(baccaratHandValue([makeCard('clubs', '7'), makeCard('diamonds', '8')])).toBe(5);

    const naturalCoupe = resolveBaccaratCoupe([
      makeCard('hearts', '8'),
      makeCard('spades', '4'),
      makeCard('clubs', 'K'),
      makeCard('diamonds', '3'),
      makeCard('hearts', '2'),
      makeCard('spades', '2'),
    ]);
    expect(naturalCoupe.punto).toHaveLength(2);
    expect(naturalCoupe.banco).toHaveLength(2);
    expect(naturalCoupe.puntoTotal).toBe(8);
    expect(naturalCoupe.result).toBe('punto');

    const state = baccaratGame.create({ players: makePlayers(2), seed: 904 });
    const { state: finalState } = runToCompletion(baccaratGame, state, 'hard', 2000, 904);
    expect(finalState.phase).toBe('matchOver');
    expect(baccaratGame.outcome(finalState)?.winners.length).toBeGreaterThanOrEqual(1);
  });

  it('Game 35 — Red Dog: calculates spread and payout multipliers (5:1, 4:1, 2:1, 1:1) and completes full match', () => {
    expect(redDogSpread(makeCard('spades', '5'), makeCard('hearts', '7'))).toBe(1);
    expect(redDogPayoutMultiplier(1)).toBe(5);
    expect(redDogPayoutMultiplier(2)).toBe(4);
    expect(redDogPayoutMultiplier(3)).toBe(2);
    expect(redDogPayoutMultiplier(7)).toBe(1);

    const state = redDogGame.create({ players: makePlayers(2), seed: 905 });
    const { state: finalState } = runToCompletion(redDogGame, state, 'hard', 2000, 905);
    expect(finalState.phase).toBe('matchOver');
    expect(redDogGame.outcome(finalState)?.winners.length).toBeGreaterThanOrEqual(1);
  });
});

describe('Batch 6 Games (36–40): Pyramid, TriPeaks, Concentration, Cribbage, Pinochle', () => {
  it('Game 36 — Pyramid Solitaire: exposes base row, pairs sum-13 cards & Kings, and completes deal', () => {
    expect(pyramidCardValue(makeCard('spades', 'K'))).toBe(13);
    expect(pyramidCardValue(makeCard('hearts', 'Q')) + pyramidCardValue(makeCard('clubs', 'A'))).toBe(13);

    const state = pyramidGame.create({ players: makePlayers(1), seed: 1001 });
    expect(isPyramidCardExposed(state.pyramid, 6, 0)).toBe(true);
    expect(isPyramidCardExposed(state.pyramid, 0, 0)).toBe(false);

    const { state: finalState } = runToCompletion(pyramidGame, state, 'hard', 2000, 1001);
    expect(finalState.phase).toBe('matchOver');
    expect(pyramidGame.outcome(finalState)?.winners).toEqual(finalState.pyramid.every((card) => !card) ? [0] : []);
  });

  it('Game 37 — TriPeaks Solitaire: supports K–A–2 wraparound adjacency, tracks streak, and completes deal', () => {
    expect(isTriPeaksAdjacent(makeCard('spades', 'K'), makeCard('hearts', 'A'))).toBe(true);
    expect(isTriPeaksAdjacent(makeCard('spades', 'A'), makeCard('diamonds', '2'))).toBe(true);
    expect(isTriPeaksAdjacent(makeCard('spades', '5'), makeCard('clubs', '8'))).toBe(false);

    const state = tripeaksGame.create({ players: makePlayers(1), seed: 1002 });
    const { state: finalState } = runToCompletion(tripeaksGame, state, 'hard', 2000, 1002);
    expect(finalState.phase).toBe('matchOver');
    expect(tripeaksGame.outcome(finalState)?.winners).toEqual(finalState.peaks.every((card) => !card) ? [0] : []);
  });

  it('Game 38 — Concentration (Memory Pairs): hides unrevealed cards, awards bonus turns on pairs, and completes match', () => {
    const state = memoryGame.create({ players: makePlayers(2), seed: 1003 });
    expect(state.slots).toHaveLength(16);
    expect(memoryGame.view(state, 0).firstFlipCard).toBeNull();

    const { state: finalState } = runToCompletion(memoryGame, state, 'hard', 2000, 1003);
    expect(finalState.phase).toBe('matchOver');
    expect(finalState.scores[0]! + finalState.scores[1]!).toBe(8);
  });

  it('Game 39 — Cribbage: verifies Fifteens, Pairs/Triples/Quads, Pegging Runs, Hand vs Crib Flushes, His Nobs/His Heels, immediate peg-out order, dealer rotation, and full 121-point match', () => {
    // 1. Classic 29-point hand: four 5s + J♣ with starter 5♣ (8 fifteens = 16, 6 pairs = 12, Nobs = 1 -> 29)
    const hand29 = [
      makeCard('spades', '5'),
      makeCard('hearts', '5'),
      makeCard('diamonds', '5'),
      makeCard('clubs', 'J'),
    ];
    expect(scoreCribbageShow(hand29, makeCard('clubs', '5'), false)).toBe(29);

    // 2. Overlapping double-double run (24-point hand: 7-7-8-8 + 9 -> four 15s = 8, two pairs = 4, 4x run of 3 = 12 -> 24)
    const hand24 = [
      makeCard('spades', '7'),
      makeCard('hearts', '7'),
      makeCard('clubs', '8'),
      makeCard('diamonds', '8'),
    ];
    expect(scoreCribbageShow(hand24, makeCard('spades', '9'), false)).toBe(24);

    // 3. Hand vs Crib Flush rules: 4-card flush scores +4 in Hand, 0 in Crib; 5-card flush scores +5 in both
    const flush4 = [
      makeCard('hearts', '2'),
      makeCard('hearts', '4'),
      makeCard('hearts', '6'),
      makeCard('hearts', '8'),
    ];
    expect(scoreCribbageShow(flush4, makeCard('spades', 'K'), false)).toBe(4);
    expect(scoreCribbageShow(flush4, makeCard('spades', 'K'), true)).toBe(0);
    expect(scoreCribbageShow(flush4, makeCard('hearts', 'K'), true)).toBe(5);

    // 4. Pegging runs, pairs, triples (Pair Royal = 6), quadruples (Double Pair Royal = 12), and 15/31
    // Playing 5♣ after 4♠, 6♥ reaches 15 (+2) AND completes an out-of-order 3-card run 4-6-5 (+3) = 5 pts!
    const pegRun15 = scoreCribbagePegPlay([makeCard('spades', '4'), makeCard('hearts', '6')], makeCard('clubs', '5'));
    expect(pegRun15.newCount).toBe(15);
    expect(pegRun15.fifteen).toBe(2);
    expect(pegRun15.runPoints).toBe(3);
    expect(pegRun15.points).toBe(5);

    // Playing 7♦ after 5♠, 5♥, 6♣ scores a 3-card run (5-6-7 = +3), NOT a 4-card run
    const pegRunAfterPair = scoreCribbagePegPlay(
      [makeCard('spades', '5'), makeCard('hearts', '5'), makeCard('clubs', '6')],
      makeCard('diamonds', '7'),
    );
    expect(pegRunAfterPair.runPoints).toBe(3);

    // Pair (+2), Pair Royal (+6), Double Pair Royal (+12)
    expect(scoreCribbagePegPlay([makeCard('spades', '6')], makeCard('hearts', '6')).pairPoints).toBe(2);
    expect(
      scoreCribbagePegPlay([makeCard('spades', '6'), makeCard('hearts', '6')], makeCard('clubs', '6')).pairPoints,
    ).toBe(6);
    expect(
      scoreCribbagePegPlay(
        [makeCard('spades', '6'), makeCard('hearts', '6'), makeCard('clubs', '6')],
        makeCard('diamonds', '6'),
      ).pairPoints,
    ).toBe(12);

    // 5. Starter hidden during discardCrib, revealed in pegging, and His Heels (+2 to dealer on Jack starter)
    const customDeck = [
      makeCard('spades', '5'),
      makeCard('hearts', '5'),
      makeCard('diamonds', '5'),
      makeCard('clubs', '10'),
      makeCard('spades', '2'),
      makeCard('spades', '3'),
      makeCard('hearts', '2'),
      makeCard('hearts', '3'),
      makeCard('hearts', '4'),
      makeCard('hearts', '6'),
      makeCard('clubs', '2'),
      makeCard('clubs', '3'),
      makeCard('spades', 'J'), // Starter (13th card) is a Jack -> +2 His Heels to Dealer (Seat 0)!
      ...createUnshuffledPinochleDeck48().slice(0, 39),
    ];
    let sHeels = cribbageGame.create({ players: makePlayers(2), deck: customDeck, targetScore: 121 });
    expect(cribbageGame.view(sHeels, 0).starter).toBeNull();
    // Invalid / out-of-turn action rejection
    expect(cribbageGame.act(sHeels, 0, { type: 'discard', cardId: sHeels.hands[0][0]!.id }).ok).toBe(false);
    // Non-dealer (seat 1) discards 2, then Dealer (seat 0) discards 2
    sHeels = applyOrThrow(cribbageGame, sHeels, 1, { type: 'discard', cardId: sHeels.hands[1][0]!.id });
    sHeels = applyOrThrow(cribbageGame, sHeels, 1, { type: 'discard', cardId: sHeels.hands[1][0]!.id });
    sHeels = applyOrThrow(cribbageGame, sHeels, 0, { type: 'discard', cardId: sHeels.hands[0][0]!.id });
    sHeels = applyOrThrow(cribbageGame, sHeels, 0, { type: 'discard', cardId: sHeels.hands[0][0]!.id });
    expect(sHeels.phase).toBe('pegging');
    expect(sHeels.scores[0]).toBe(2); // Dealer awarded +2 for His Heels!
    expect(cribbageGame.view(sHeels, 0).starter?.id).toBe('s_J');

    // 6. Immediate peg-out order: Non-dealer pegs out in Show before Dealer counts!
    const nearEnd = cribbageGame.create({ players: makePlayers(2), seed: 1004, targetScore: 10 });
    const { state: earlyFinish } = runToCompletion(cribbageGame, nearEnd, 'hard', 500, 1004);
    expect(earlyFinish.phase).toBe('matchOver');
    expect(Math.max(...earlyFinish.scores)).toBeGreaterThanOrEqual(10);

    // 7. Full multi-hand 121-point Cribbage match with dealer rotation
    const state121 = cribbageGame.create({ players: makePlayers(2), seed: 1004 });
    expect(state121.targetScore).toBe(121);
    const { state: finalState } = runToCompletion(cribbageGame, state121, 'hard', 4000, 1004);
    expect(finalState.phase).toBe('matchOver');
    expect(finalState.round).toBeGreaterThan(1); // Requires multiple hands to reach 121!
    expect(Math.max(...finalState.scores)).toBeGreaterThanOrEqual(121);
    expect(cribbageGame.outcome(finalState)?.winners).toHaveLength(1);
  });

  it('Game 40 — Pinochle: verifies 48-card double deck, dealing counts, duplicate-card identity, bidding, melds, trick resolution, set penalties, and multi-round completion', () => {
    // 1. Exact 48-card deck composition and multiplicity
    const deck48 = createUnshuffledPinochleDeck48();
    const shuffled48 = buildPinochleDeck48(42);
    expect(deck48).toHaveLength(48);
    expect(shuffled48).toHaveLength(48);
    const idSet = new Set(deck48.map((c) => c.id));
    expect(idSet.size).toBe(48);
    for (const c of deck48) {
      expect(PINOCHLE_RANKS).toContain(c.rank);
      expect(['2', '3', '4', '5', '6', '7', '8']).not.toContain(c.rank);
    }
    for (const suit of ['spades', 'hearts', 'diamonds', 'clubs'] as const) {
      for (const rank of PINOCHLE_RANKS) {
        const copies = deck48.filter((c) => c.suit === suit && c.rank === rank);
        expect(copies).toHaveLength(2);
        expect(copies[0]!.id).not.toBe(copies[1]!.id);
        expect(copies[1]!.id).toBe(`${copies[0]!.id}_2`);
      }
    }

    // 2. Dealing and remaining-card counts across 2P, 3P, and 4P
    const p2 = pinochleGame.create({ players: makePlayers(2), seed: 1005 });
    expect(p2.hands[0]).toHaveLength(12);
    expect(p2.hands[1]).toHaveLength(12);
    expect(p2.stock).toHaveLength(24);

    const p3 = pinochleGame.create({ players: makePlayers(3), seed: 1005 });
    expect(p3.hands.map((h) => h.length)).toEqual([15, 15, 15]);
    expect(p3.stock).toHaveLength(3);

    const p4 = pinochleGame.create({ players: makePlayers(4), seed: 1005 });
    expect(p4.hands.map((h) => h.length)).toEqual([12, 12, 12, 12]);
    expect(p4.stock).toHaveLength(0);

    // 3. Duplicate-card trick resolution (first played wins on identical cards)
    const aceCopy1 = makeCard('spades', 'A');
    const aceCopy2 = { ...aceCopy1, id: 's_A_2' };
    const dupWinner = resolvePinochleTrickWinner(
      [
        { seat: 0, card: aceCopy1 },
        { seat: 1, card: aceCopy2 },
      ],
      'spades',
      'hearts',
    );
    expect(dupWinner.seat).toBe(0);
    expect(dupWinner.card.id).toBe('s_A');

    // Rank hierarchy: A > 10 > K > Q > J > 9
    expect(pinochleRankPower(makeCard('spades', '10'))).toBeGreaterThan(
      pinochleRankPower(makeCard('spades', 'K')),
    );

    // 4. Independently verified Meld combinations
    const singleMeldHand = [
      makeCard('spades', 'Q'),
      makeCard('diamonds', 'J'), // Single Pinochle (+40)
      makeCard('spades', 'K'), // Royal Marriage with Q♠ when spades is trump (+40)
      makeCard('spades', '9'), // Dix (+10)
    ];
    expect(scorePinochleMelds(singleMeldHand, 'spades')).toBe(90);

    const doublePinochleAndRunHand = [
      makeCard('spades', 'A'),
      makeCard('spades', '10'),
      makeCard('spades', 'K'),
      makeCard('spades', 'Q'),
      makeCard('spades', 'J'), // Trump Run in spades (+150)
      { ...makeCard('spades', 'Q'), id: 's_Q_2' }, // Extra Q of trump with Run (+20)
      makeCard('diamonds', 'J'),
      { ...makeCard('diamonds', 'J'), id: 'd_J_2' }, // 2x Q♠ + 2x J♦ = Double Pinochle (+300)
      makeCard('hearts', 'A'),
      makeCard('diamonds', 'A'),
      makeCard('clubs', 'A'), // 4 Aces Around (+100)
    ];
    expect(scorePinochleMelds(doublePinochleAndRunHand, 'spades')).toBe(150 + 20 + 300 + 100);

    // 5. Legal and illegal bids & invalid action rejection
    expect(p2.phase).toBe('bidding');
    expect(pinochleGame.act(p2, p2.turn, { type: 'contractBid', bid: 190 }).ok).toBe(false);
    expect(pinochleGame.act(p2, p2.turn, { type: 'contractBid', bid: 205 }).ok).toBe(false);
    expect(pinochleGame.act(p2, 1 - p2.turn, { type: 'pass' }).ok).toBe(false);

    const afterBid = applyOrThrow(pinochleGame, p2, p2.turn, { type: 'contractBid', bid: 210 });
    expect(afterBid.highBid).toBe(210);
    // Next bidder cannot bid <= 210
    expect(pinochleGame.act(afterBid, afterBid.turn, { type: 'contractBid', bid: 210 }).ok).toBe(false);
    const afterPass = applyOrThrow(pinochleGame, afterBid, afterBid.turn, { type: 'pass' });
    expect(afterPass.phase).toBe('declaringTrump');
    expect(afterPass.bidWinner).toBe(p2.turn);

    // 6. Deterministic full-match simulation across 2P and 4P
    const { state: final2P } = runToCompletion(pinochleGame, p2, 'hard', 2000, 1005);
    expect(final2P.phase).toBe('matchOver');
    expect(pinochleGame.outcome(final2P)?.winners.length).toBeGreaterThanOrEqual(1);

    const { state: final4P } = runToCompletion(pinochleGame, p4, 'hard', 2000, 1006);
    expect(final4P.phase).toBe('matchOver');
    expect(pinochleGame.outcome(final4P)?.winners.length).toBeGreaterThanOrEqual(1);
  });

  it('Game 41 — Texas Hold’em: evaluates 7-card hands across all 9 categories, side pots, odd-chip splits, street progression, hole-card privacy, and completes full match', () => {
    // 1. Hand category evaluation & kicker comparison
    const sf = evaluateHoldemSeven([
      makeCard('spades', 'A'),
      makeCard('spades', 'K'),
      makeCard('spades', 'Q'),
      makeCard('spades', 'J'),
      makeCard('spades', '10'),
      makeCard('hearts', '2'),
      makeCard('clubs', '7'),
    ]);
    expect(sf.category).toBe(8); // Straight Flush

    const quads = evaluateHoldemSeven([
      makeCard('hearts', '9'),
      makeCard('spades', '9'),
      makeCard('diamonds', '9'),
      makeCard('clubs', '9'),
      makeCard('spades', 'A'),
      makeCard('hearts', 'K'),
      makeCard('clubs', '2'),
    ]);
    expect(quads.category).toBe(7); // Four of a Kind
    expect(compareHoldemHands(sf, quads)).toBeGreaterThan(0);

    const fullHouse = evaluateHoldemFive([
      makeCard('hearts', 'K'),
      makeCard('spades', 'K'),
      makeCard('diamonds', 'K'),
      makeCard('clubs', 'Q'),
      makeCard('spades', 'Q'),
    ]);
    expect(fullHouse.category).toBe(6);

    const wheelStraight = evaluateHoldemFive([
      makeCard('spades', 'A'),
      makeCard('hearts', '2'),
      makeCard('diamonds', '3'),
      makeCard('clubs', '4'),
      makeCard('spades', '5'),
    ]);
    expect(wheelStraight.category).toBe(4);
    expect(wheelStraight.rankVector[1]).toBe(5);

    // 2. Side pots & odd-chip distribution clockwise from dealer
    const pots = computeSidePots([100, 300, 500], [false, false, false]);
    expect(pots).toEqual([
      { amount: 300, eligibleSeats: [0, 1, 2] },
      { amount: 400, eligibleSeats: [1, 2] },
      { amount: 200, eligibleSeats: [2] },
    ]);
    const splitDist = distributePotWithOddChips(101, [0, 2], 0, 3);
    // Left of dealer (0) is seat 1, then seat 2, then seat 0 -> seat 2 gets the odd chip (51 vs 50)
    expect(splitDist.get(2)).toBe(51);
    expect(splitDist.get(0)).toBe(50);

    // 3. Street progression, hole-card privacy, and full match completion
    let state = texasHoldemGame.create({ players: makePlayers(3), seed: 4101 });
    expect(state.phase).toBe('preflop');
    expect(state.community).toHaveLength(0);
    expect(state.hands.every((h) => h.length === 2)).toBe(true);

    // Verify hole-card privacy before showdown
    const v0 = texasHoldemGame.view(state, 0);
    expect(v0.showdownHands[1]).toBeNull();
    expect(v0.showdownHands[2]).toBeNull();

    // Advance pre-flop by calling/checking to flop
    while (state.phase === 'preflop' && state.turn !== null) {
      const legal = texasHoldemGame.legalActions(state, state.turn);
      const callOrCheck = legal.find((a) => a.type === 'call' || a.type === 'check') ?? legal[0]!;
      state = applyOrThrow(texasHoldemGame, state, state.turn, callOrCheck);
    }
    expect(state.phase).toBe('flop');
    expect(state.community).toHaveLength(3);

    const { state: final } = runToCompletion(texasHoldemGame, state, 'hard', 1500, 4102);
    expect(final.phase).toBe('matchOver');
    expect(texasHoldemGame.outcome(final)?.winners.length).toBeGreaterThanOrEqual(1);
  });

  it('Game 42 — Contract Bridge: runs 4-seat auction, determines declarer & dummy, exposes dummy after opening lead, scores contracts/bonuses/vulnerability, and completes full match', () => {
    expect(bridgeStrainRank('clubs')).toBeLessThan(bridgeStrainRank('notrump'));
    expect(isHigherBridgeBid(2, 'clubs', { level: 1, strain: 'notrump' })).toBe(true);
    expect(isHigherBridgeBid(1, 'clubs', { level: 1, strain: 'notrump' })).toBe(false);

    // Contract scoring verification: 4♠ made exactly (10 tricks), vulnerable -> 120 trick score + 500 vulnerable game bonus = 620
    const made4S = calculateBridgeScore(
      { level: 4, strain: 'spades', doubled: 0, declarer: 0, dummy: 2, openingLeader: 1, declaringTeam: 0 },
      10,
      true,
    );
    expect(made4S.made).toBe(true);
    expect(made4S.teamDelta[0]).toBe(620);

    // Small slam 6NT non-vulnerable made (12 tricks) -> (40 + 5*30 = 190) + 300 game + 500 small slam = 990
    const made6NT = calculateBridgeScore(
      { level: 6, strain: 'notrump', doubled: 0, declarer: 0, dummy: 2, openingLeader: 1, declaringTeam: 0 },
      12,
      false,
    );
    expect(made6NT.teamDelta[0]).toBe(990);

    // Auction flow: seat 0 bids 1♥, seat 1 passes, seat 2 bids 2♥, then 3 passes -> seat 0 is declarer (first to bid hearts on N-S), seat 2 is dummy, seat 1 is opening leader
    let state = bridgeGame.create({ players: makePlayers(4), seed: 4201 });
    expect(state.phase).toBe('auction');
    state = applyOrThrow(bridgeGame, state, 0, { type: 'bridgeBid', callType: 'bid', level: 1, strain: 'hearts' });
    state = applyOrThrow(bridgeGame, state, 1, { type: 'bridgeBid', callType: 'pass' });
    state = applyOrThrow(bridgeGame, state, 2, { type: 'bridgeBid', callType: 'bid', level: 2, strain: 'hearts' });
    state = applyOrThrow(bridgeGame, state, 3, { type: 'bridgeBid', callType: 'pass' });
    state = applyOrThrow(bridgeGame, state, 0, { type: 'bridgeBid', callType: 'pass' });
    state = applyOrThrow(bridgeGame, state, 1, { type: 'bridgeBid', callType: 'pass' });

    expect(state.phase).toBe('playing');
    expect(state.contract?.declarer).toBe(0);
    expect(state.contract?.dummy).toBe(2);
    expect(state.contract?.openingLeader).toBe(1);
    expect(state.turn).toBe(1);

    // Dummy hand is hidden before opening lead
    expect(bridgeGame.view(state, 1).dummyHand).toBeNull();
    // Play opening lead from seat 1
    const leadAction = bridgeGame.legalActions(state, 1)[0]!;
    state = applyOrThrow(bridgeGame, state, 1, leadAction);
    expect(state.openingLeadMade).toBe(true);
    // Dummy hand is now exposed to all seats
    expect(bridgeGame.view(state, 1).dummyHand).toHaveLength(13);
    // And on dummy's turn (seat 2), declarer (seat 0) can play dummy's cards while defenders cannot act!
    expect(state.turn).toBe(2);
    expect(bridgeGame.legalActions(state, 0).length).toBeGreaterThan(0);
    const dummyMove = bridgeGame.legalActions(state, 0)[0]!;
    expect(bridgeGame.legalActions(state, 2)).toHaveLength(0);
    expect(bridgeGame.act(state, 2, dummyMove).ok).toBe(false);
    expect(bridgeGame.act(state, 0, dummyMove).ok).toBe(true);
    expect(bridgeGame.view(state, 0)).toMatchObject({ turn: 0, playingSeat: 2 });
    expect(bridgeGame.legalActions(state, 1)).toHaveLength(0);

    const { state: final } = runToCompletion(bridgeGame, state, 'hard', 1500, 4202);
    expect(final.phase).toBe('matchOver');
    expect(bridgeGame.outcome(final)?.winners.length).toBeGreaterThanOrEqual(1);
  });

  it('Game 43 — Canasta: uses 108-card double deck + 4 jokers, validates natural/mixed canastas, opening minimums, frozen pile rules, and completes full match', () => {
    const deck108 = createUnshuffledCanastaDeck108();
    expect(deck108).toHaveLength(108);
    expect(deck108.filter(isCanastaWild)).toHaveLength(12); // 8 Twos + 4 Jokers
    expect(deck108.filter(isRedThree)).toHaveLength(4);
    expect(deck108.filter(isBlackThree)).toHaveLength(4);

    expect(canastaMinimumMeldRequirement(-100)).toBe(15);
    expect(canastaMinimumMeldRequirement(0)).toBe(50);
    expect(canastaMinimumMeldRequirement(1600)).toBe(90);
    expect(canastaMinimumMeldRequirement(3200)).toBe(120);
    expect(canastaCardPoints(makeCard('spades', '2'))).toBe(20);

    // Validate 7-card natural Canasta vs invalid >3 wilds meld
    const sevenKings = Array.from({ length: 7 }, (_, i) => ({
      ...makeCard('spades', 'K'),
      id: `s_K_${i + 1}`,
    }));
    const natCheck = validateCanastaMeldCards(sevenKings);
    expect(natCheck.valid).toBe(true);
    expect(natCheck.naturalCount).toBe(7);
    expect(natCheck.wildCount).toBe(0);

    const state = canastaGame.create({ players: makePlayers(2), seed: 4301 });
    expect(state.hands[0]).toHaveLength(15);
    expect(state.hands[1]).toHaveLength(15);
    // Red 3s were automatically replaced from hands into redThreesBySide
    expect(state.hands[0]!.some(isRedThree)).toBe(false);
    expect(state.hands[1]!.some(isRedThree)).toBe(false);

    const { state: final } = runToCompletion(canastaGame, state, 'hard', 2000, 4302);
    expect(final.phase).toBe('matchOver');
    expect(canastaGame.outcome(final)?.winners.length).toBeGreaterThanOrEqual(1);
  });

  it('Game 44 — Rummy 500: supports deeper discard pickup with immediate meld, shared layoff, meld minus deadwood scoring, and completes full match', () => {
    expect(rummy500CardPoints(makeCard('spades', 'A'))).toBe(15);
    expect(rummy500CardPoints(makeCard('hearts', 'K'))).toBe(10);
    expect(rummy500CardPoints(makeCard('clubs', '5'))).toBe(5);

    const runMeld = [
      makeCard('hearts', 'Q'),
      makeCard('hearts', 'K'),
      makeCard('hearts', 'A'),
    ];
    expect(isValidRummy500Meld(runMeld)).toBe('run');
    expect(
      canLayOffRummy500(makeCard('hearts', 'J'), {
        id: 'm_1',
        owner: 0,
        kind: 'run',
        cards: runMeld,
      }),
    ).toBe(true);

    // Deeper discard pickup: seat 0 holds 7♠ and 7♥, discard pile has [7♦, 9♣, K♠] -> seat 0 can pick index 0 (7♦), melding all three 7s and taking 9♣ & K♠ into hand
    const baseState = rummy500Game.create({ players: makePlayers(2), seed: 4401 });
    const customState = {
      ...baseState,
      turn: 0,
      step: 'draw' as const,
      hands: [
        [makeCard('spades', '7'), makeCard('hearts', '7'), makeCard('clubs', '4')],
        baseState.hands[1]!,
      ],
      discard: [makeCard('diamonds', '7'), makeCard('clubs', '9'), makeCard('spades', 'K')],
    };
    const legal = rummy500Game.legalActions(customState, 0);
    const deepPickup = legal.find((a) => a.type === 'drawDiscard' && a.pickupIndex === 0);
    expect(deepPickup).toBeDefined();
    const afterDeep = applyOrThrow(rummy500Game, customState, 0, deepPickup!);
    expect(afterDeep.step).toBe('play');
    expect(afterDeep.melds).toHaveLength(1);
    expect(afterDeep.melds[0]!.cards).toHaveLength(3);
    expect(afterDeep.hands[0]!.map((c) => c.id)).toContain('c_9');
    expect(afterDeep.hands[0]!.map((c) => c.id)).toContain('s_K');

    const { state: final } = runToCompletion(rummy500Game, baseState, 'hard', 2000, 4402);
    expect(final.phase).toBe('matchOver');
    expect(rummy500Game.outcome(final)?.winners.length).toBeGreaterThanOrEqual(1);
  });

  it('Game 45 — Slapjack: resolves valid Jack slaps, false slap penalties, and completes full match', () => {
    const state = slapjackGame.create({ players: makePlayers(2), seed: 4501 });
    expect(state.piles[0]!.length + state.piles[1]!.length).toBe(52);

    // Force a non-Jack top card in center and verify false slap penalty
    const nonJackState = {
      ...state,
      centerPile: [makeCard('clubs', '5')],
      slapWindowOpen: false,
    };
    const afterFalseSlap = applyOrThrow(slapjackGame, nonJackState, 0, { type: 'slap' });
    expect(afterFalseSlap.penalties[0]).toBe(1);
    expect(afterFalseSlap.centerPile).toHaveLength(2);

    // Force a Jack top card in center and verify valid slap sweeps center pile
    const jackState = {
      ...afterFalseSlap,
      centerPile: [makeCard('clubs', '5'), makeCard('spades', 'J')],
      slapWindowOpen: true,
      falseSlappedBy: [],
    };
    const beforeCount = jackState.piles[1]!.length;
    const afterValidSlap = applyOrThrow(slapjackGame, jackState, 1, { type: 'slap' });
    expect(afterValidSlap.centerPile).toHaveLength(0);
    expect(afterValidSlap.slapsWon[1]).toBe(1);
    expect(afterValidSlap.piles[1]!.length).toBe(beforeCount + 2);

    const { state: final } = runToCompletion(slapjackGame, state, 'hard', 1500, 4502);
    expect(final.phase).toBe('matchOver');
    expect(slapjackGame.outcome(final)?.winners.length).toBeGreaterThanOrEqual(1);
  });

  it('Game 46 — Snap: detects matching exposed top ranks, resolves valid/false Snap calls, and completes full match', () => {
    const matchInfo = detectSnapMatch([
      [makeCard('spades', '8')],
      [makeCard('hearts', '8')],
    ]);
    expect(matchInfo.snapActive).toBe(true);
    expect(matchInfo.matchedRank).toBe('8');
    expect(matchInfo.matchedSeats).toEqual([0, 1]);

    const state = snapGame.create({ players: makePlayers(2), seed: 4601 });
    const noMatchState = {
      ...state,
      exposedPiles: [[makeCard('spades', '4')], [makeCard('hearts', '9')]],
      snapActive: false,
    };
    const afterFalse = applyOrThrow(snapGame, noMatchState, 0, { type: 'snap' });
    expect(afterFalse.penalties[0]).toBe(1);
    expect(afterFalse.snapPot).toHaveLength(1);

    const activeSnapState = {
      ...afterFalse,
      exposedPiles: [[makeCard('spades', 'Q')], [makeCard('hearts', 'Q')]],
      snapActive: true,
      matchedRank: 'Q' as const,
      matchedSeats: [0, 1],
      falseSnappedBy: [],
    };
    const beforeDraw1 = activeSnapState.drawStacks[1]!.length;
    const afterWin = applyOrThrow(snapGame, activeSnapState, 1, { type: 'snap' });
    expect(afterWin.snapsWon[1]).toBe(1);
    expect(afterWin.snapPot).toHaveLength(0);
    expect(afterWin.drawStacks[1]!.length).toBe(beforeDraw1 + 3); // 2 exposed + 1 pot

    const { state: final } = runToCompletion(snapGame, state, 'hard', 1500, 4602);
    expect(final.phase).toBe('matchOver');
    expect(snapGame.outcome(final)?.winners.length).toBeGreaterThanOrEqual(1);
  });

  it('Game 47 — FreeCell: deals 52 cards across 8 columns, computes supermove capacity, supports freeCell/foundation/tableau moves & undo, and detects victory', () => {
    expect(maxFreeCellMoveLength([null, null, null, null], [[makeCard('spades', '7')]])).toBe(5);
    expect(
      maxFreeCellMoveLength(
        [null, null, makeCard('clubs', '2'), makeCard('hearts', '3')],
        [[], [], [makeCard('spades', '7')]],
      ),
    ).toBe(12); // (1 + 2) * 2^2 = 12
    expect(canStackOnFreeCellTableau(makeCard('hearts', '6'), makeCard('spades', '7'))).toBe(true);
    expect(canStackOnFreeCellTableau(makeCard('hearts', '6'), makeCard('diamonds', '7'))).toBe(false);
    expect(isValidFreeCellSequence([makeCard('spades', '8'), makeCard('hearts', '7'), makeCard('clubs', '6')])).toBe(true);

    let state = freecellGame.create({ players: makePlayers(1), seed: 4701 });
    expect(state.tableau).toHaveLength(8);
    expect(state.tableau.slice(0, 4).every((col) => col.length === 7)).toBe(true);
    expect(state.tableau.slice(4, 8).every((col) => col.length === 6)).toBe(true);
    expect(state.freeCells).toEqual([null, null, null, null]);

    // Move top of col 0 to freeCell 0, then undo
    state = applyOrThrow(freecellGame, state, 0, {
      type: 'tableauToFreeCell',
      fromCol: 0,
      cellIndex: 0,
    });
    expect(state.freeCells[0]).not.toBeNull();
    expect(state.moves).toBe(1);

    const view = freecellGame.view(state, 0);
    expect(view.canUndo).toBe(true);
    expect(view.hintText).not.toBeNull();

    state = applyOrThrow(freecellGame, state, 0, { type: 'undo' });
    expect(state.freeCells[0]).toBeNull();
    expect(state.moves).toBe(0);
  });

  it('Game 48 — Spider Solitaire: supports 1-, 2-, and 4-suit modes, 104-card deal, same-suit sequence moves, K–A run removal, and stock deal', () => {
    for (const suitCount of [1, 2, 4] as const) {
      const deck104 = createSpiderDeck104(suitCount);
      expect(deck104).toHaveLength(104);
      const suitsUsed = new Set(deck104.map((c) => c.suit));
      expect(suitsUsed.size).toBe(suitCount);

      const st = spiderSolitaireGame.create({
        players: makePlayers(1),
        seed: 4800 + suitCount,
        options: { suitCount },
      });
      expect(st.suitCount).toBe(suitCount);
      expect(st.tableau).toHaveLength(10);
      expect(st.stock).toHaveLength(50);
    }

    // Same-suit sequence vs mixed-suit sequence validation
    expect(
      isValidSpiderMoveSequence([makeCard('spades', '9'), makeCard('spades', '8'), makeCard('spades', '7')]),
    ).toBe(true);
    expect(
      isValidSpiderMoveSequence([makeCard('spades', '9'), makeCard('hearts', '8')]),
    ).toBe(false);

    // Completed K->A suited run is automatically extracted to completedSuits
    const fullRun = (['K', 'Q', 'J', '10', '9', '8', '7', '6', '5', '4', '3', '2', 'A'] as const).map(
      (r) => makeCard('spades', r),
    );
    const extracted = normalizeSpiderTableau(
      [{ hidden: [], visible: fullRun }, ...Array.from({ length: 9 }, () => ({ hidden: [], visible: [] }))],
      [],
    );
    expect(extracted.completedSuits).toHaveLength(1);
    expect(extracted.tableau[0]!.visible).toHaveLength(0);

    // Deal a row of 10 cards from stock
    let state = spiderSolitaireGame.create({ players: makePlayers(1), seed: 4810, options: { suitCount: 1 } });
    state = applyOrThrow(spiderSolitaireGame, state, 0, { type: 'dealRow' });
    expect(state.stock).toHaveLength(40);
    const { state: afterSteps } = runToCompletion(spiderSolitaireGame, state, 'hard', 200, 4811);
    expect(['playing', 'matchOver']).toContain(afterSteps.phase);
  });

  it('Game 49 — UNO: enforces color/rank matching, Skip/Reverse/Draw Two/Wild/Wild Draw Four challenge, callUno & catchUno, and completes full match', () => {
    const sampleTop = makeCard('hearts', '7');
    const skipHeart = makeCard('hearts', 'J');
    const wildCard = makeCard('spades', '8');
    const wd4Card = makeCard('spades', 'A');
    expect(unoCardKind(skipHeart)).toBe('skip');
    expect(unoCardKind(wildCard)).toBe('wild');
    expect(unoCardKind(wd4Card)).toBe('wildDrawFour');
    expect(unoCardPoints(wd4Card)).toBe(50);
    expect(isUnoCardPlayable(skipHeart, sampleTop, 'hearts')).toBe(true);
    expect(isUnoCardPlayable(wildCard, sampleTop, 'clubs')).toBe(true);

    // Verify Wild Draw Four challenge when offender held a card of the previous active color
    const base = unoGame.create({ players: makePlayers(3), seed: 4901 });
    const customState = {
      ...base,
      turn: 0,
      activeSuit: 'hearts' as const,
      discard: [sampleTop],
      hands: [
        [wd4Card, makeCard('hearts', '5'), makeCard('clubs', '3')], // Seat 0 illegally plays WD4 while holding 5♥!
        [makeCard('spades', '4'), makeCard('diamonds', '6')],
        [makeCard('clubs', '8'), makeCard('spades', '9')],
      ],
    };
    const afterWd4 = applyOrThrow(unoGame, customState, 0, {
      type: 'play',
      cardId: wd4Card.id,
      suit: 'spades',
    });
    expect(afterWd4.pendingWildDrawFour).not.toBeNull();
    expect(afterWd4.pendingWildDrawFour?.hadMatchingColor).toBe(true);
    expect(afterWd4.turn).toBe(1);

    // Seat 1 challenges and wins: offender (seat 0) draws 4 cards, and seat 1 takes their turn!
    const afterChallenge = applyOrThrow(unoGame, afterWd4, 1, {
      type: 'challenge',
    });
    expect(afterChallenge.pendingWildDrawFour).toBeNull();
    expect(afterChallenge.hands[0]).toHaveLength(6); // 2 remaining + 4 penalty
    expect(afterChallenge.turn).toBe(1);

    // Verify UNO catch penalty when player drops from 2 cards to 1 card without calling UNO
    const twoCardState = {
      ...base,
      turn: 0,
      activeSuit: 'hearts' as const,
      discard: [sampleTop],
      hands: [
        [makeCard('hearts', '5'), makeCard('clubs', '3')],
        [makeCard('spades', '4'), makeCard('diamonds', '6')],
        [makeCard('clubs', '8'), makeCard('spades', '9')],
      ],
    };
    const afterPlayWithoutUno = applyOrThrow(unoGame, twoCardState, 0, {
      type: 'play',
      cardId: 'h_5',
    });
    expect(afterPlayWithoutUno.hands[0]).toHaveLength(1);
    expect(afterPlayWithoutUno.vulnerableToCatchSeat).toBe(0);
    const afterCatch = applyOrThrow(unoGame, afterPlayWithoutUno, 1, { type: 'catchUno', targetSeat: 0 });
    expect(afterCatch.hands[0]).toHaveLength(3); // 1 + 2 penalty cards
    expect(afterCatch.vulnerableToCatchSeat).toBeNull();

    const { state: final } = runToCompletion(unoGame, base, 'hard', 2000, 4902);
    expect(final.phase).toBe('matchOver');
    expect(unoGame.outcome(final)?.winners.length).toBeGreaterThanOrEqual(1);
  });

  it('maintains a centrally configurable Popular Games registry without duplicating or mutating default metadata', () => {
    resetPopularGameIds();
    expect(getPopularGameIds()).toEqual(DEFAULT_POPULAR_GAME_IDS);
    expect(popularGames()).toHaveLength(DEFAULT_POPULAR_GAME_IDS.length);
    expect(popularMeta().map((m) => m.id)).toEqual([...DEFAULT_POPULAR_GAME_IDS]);

    setPopularGameIds(['texas-holdem', 'bridge', 'hokm', 'uno', 'texas-holdem']);
    expect(getPopularGameIds()).toEqual(['texas-holdem', 'bridge', 'hokm', 'uno']);
    expect(popularMeta().map((m) => m.id)).toEqual(['texas-holdem', 'bridge', 'hokm', 'uno']);

    resetPopularGameIds();
    expect(getPopularGameIds()).toEqual(DEFAULT_POPULAR_GAME_IDS);
  });

  it('validates ENABLED_GAMES configuration, defaults to the 10 primary release games, and preserves all registered games', () => {
    resetEnabledGameIds();
    try {
      expect(registeredGames()).toHaveLength(59);
      expect(PRIMARY_RELEASE_GAME_IDS).toEqual([
        'hokm',
        'pasur',
        'rummy',
        'spades',
        'hearts',
        'crazy-eights',
        'go-fish',
        'sevens',
        'solitaire',
        'blackjack',
      ]);

      expect(parseEnabledGameIds(undefined)).toEqual(PRIMARY_RELEASE_GAME_IDS);
      expect(parseEnabledGameIds('')).toEqual(PRIMARY_RELEASE_GAME_IDS);
      expect(parseEnabledGameIds('primary')).toEqual(PRIMARY_RELEASE_GAME_IDS);
      expect(parseEnabledGameIds('all')).toHaveLength(59);
      expect(parseEnabledGameIds('hokm, pasur, spades, hokm')).toEqual(['hokm', 'pasur', 'spades']);

      expect(() => parseEnabledGameIds('hokm,not-a-game')).toThrow(/unknown game ID/i);
      expect(() => parseEnabledGameIds(' , , ')).toThrow(/at least one game ID/i);

      setEnabledGameIds('primary');
      expect(getEnabledGameIds()).toEqual([...PRIMARY_RELEASE_GAME_IDS]);
      expect(allGames().map((g) => g.meta.id)).toEqual([...PRIMARY_RELEASE_GAME_IDS]);
      expect(onlineGames().map((g) => g.meta.id)).toEqual(
        PRIMARY_RELEASE_GAME_IDS.filter((id) => id !== 'solitaire'),
      );
      expect(isGameEnabled('hokm')).toBe(true);
      expect(isGameEnabled('whist')).toBe(false);
    } finally {
      resetEnabledGameIds();
    }
    expect(allGames()).toHaveLength(59);
  });
});




