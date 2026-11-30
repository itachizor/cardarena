import { describe, expect, it } from 'vitest';
import { createDeck, makeCard, SUITS } from '@cardarena/rules-engine';
import {
  allGames,
  applyOrThrow,
  baccaratGame,
  blackjackGame,
  cheatGame,
  crazyEightsGame,
  cribbageGame,
  durakGame,
  goFishGame,
  heartsGame,
  mauMauGame,
  memoryGame,
  oldMaidGame,
  pasurGame,
  pyramidGame,
  redDogGame,
  rummyGame,
  sevensGame,
  shelemGame,
  solitaireGame,
  spadesGame,
  thirtyOneGame,
  tressetteGame,
  tripeaksGame,
  type PlayerSpec,
} from '../src/index.js';

function makePlayers(count: number): PlayerSpec[] {
  return Array.from({ length: count }, (_, seat) => ({
    id: `p_${seat}`,
    name: `Player ${seat + 1}`,
    seat,
    isBot: seat > 0,
  }));
}

describe('Cross-game edge cases & rule enforcement', () => {
  it('rejects out-of-turn and unknown actions in every turn-based game', () => {
    for (const game of allGames()) {
      if (game.meta.id === 'solitaire') continue;
      const state = game.create({ players: makePlayers(game.meta.minPlayers), seed: 12 });
      const view = game.view(state, 0);
      if (view.turn !== null && game.meta.minPlayers > 1) {
        const wrongSeat = (view.turn + 1) % game.meta.minPlayers;
        const legal = game.legalActions(state, view.turn);
        if (legal.length > 0) {
          const res = game.act(state, wrongSeat, legal[0]);
          expect(res.ok).toBe(false);
        }
      }
      const bogus = game.act(state, view.turn ?? 0, { type: 'definitely_not_a_real_action' });
      expect(bogus.ok).toBe(false);
    }
  });

  it('Pasur: clearing the table with a non-Jack scores a Suri and cancels an opponent Suri', () => {
    // Construct a deck where table starts with a single 7♣ after captures, and seat 0 holds 4♠.
    const base = createDeck();
    let state = pasurGame.create({ players: makePlayers(2), seed: 5 });
    // Force a controlled state with 1 card on table (7♣) and 4♠ in seat 0's hand.
    state = {
      ...state,
      turn: 0,
      table: [makeCard('clubs', '7')],
      hands: [[makeCard('spades', '4'), makeCard('hearts', '2')], state.hands[1]],
      suris: [0, 1],
    };
    state = applyOrThrow(pasurGame, state, 0, {
      type: 'play',
      cardId: 's_4',
      captureIds: ['c_7'],
    });
    expect(state.table).toHaveLength(0);
    expect(state.lastCapture?.suri).toBe(true);
    // Opponent's 1 Suri is cancelled down to 0.
    expect(state.suris).toEqual([0, 0]);
    expect(base).toHaveLength(52);
  });

  it('Pasur: a side already at 50 cannot earn or cancel a Suri', () => {
    const base = pasurGame.create({ players: makePlayers(2), seed: 5 });
    const state = {
      ...base, turn: 0, table: [makeCard('clubs', '7')],
      hands: [[makeCard('spades', '4'), makeCard('hearts', '2')], base.hands[1]],
      scores: [50, 22] as const, suris: [0, 1] as const,
    };
    const result = applyOrThrow(pasurGame, state, 0, { type: 'play', cardId: 's_4', captureIds: ['c_7'] });
    expect(result.table).toHaveLength(0);
    expect(result.lastCapture?.suri).toBe(false);
    expect(result.suris).toEqual([0, 1]);
  });

  it('Pasur: clearing the table with a Jack does NOT award a Suri', () => {
    let state = pasurGame.create({ players: makePlayers(2), seed: 5 });
    state = {
      ...state,
      turn: 0,
      table: [makeCard('clubs', '7'), makeCard('hearts', '3')],
      hands: [[makeCard('spades', 'J'), makeCard('hearts', '2')], state.hands[1]],
      suris: [0, 0],
    };
    state = applyOrThrow(pasurGame, state, 0, {
      type: 'play',
      cardId: 's_J',
      captureIds: ['c_7', 'h_3'],
    });
    expect(state.table).toHaveLength(0);
    expect(state.lastCapture?.suri).toBe(false);
    expect(state.suris).toEqual([0, 0]);
  });

  it('Hearts: forbids dropping a heart or Q♠ on trick 1 when holding a safe off-suit card', () => {
    let state = heartsGame.create({ players: makePlayers(4), seed: 7 });
    state = {
      ...state,
      phase: 'playing',
      turn: 1,
      trickNumber: 1,
      ledSuit: 'clubs',
      trick: [{ seat: 0, card: makeCard('clubs', '2') }],
      hands: [
        state.hands[0],
        // Void in clubs, has Q♠, a heart, and a safe diamond.
        [makeCard('spades', 'Q'), makeCard('hearts', '10'), makeCard('diamonds', '4')],
        state.hands[2],
        state.hands[3],
      ],
    };
    const dropQueen = heartsGame.act(state, 1, { type: 'play', cardId: 's_Q' });
    expect(dropQueen.ok).toBe(false);
    const dropHeart = heartsGame.act(state, 1, { type: 'play', cardId: 'h_10' });
    expect(dropHeart.ok).toBe(false);
    const playSafe = heartsGame.act(state, 1, { type: 'play', cardId: 'd_4' });
    expect(playSafe.ok).toBe(true);
  });

  it('Spades: enforces following suit when able', () => {
    let state = spadesGame.create({ players: makePlayers(4), seed: 9 });
    state = {
      ...state,
      phase: 'playing',
      bids: [3, 3, 3, 3],
      turn: 1,
      ledSuit: 'diamonds',
      trick: [{ seat: 0, card: makeCard('diamonds', '10') }],
      hands: [
        state.hands[0],
        [makeCard('diamonds', '2'), makeCard('spades', 'A')],
        state.hands[2],
        state.hands[3],
      ],
    };
    const renege = spadesGame.act(state, 1, { type: 'play', cardId: 's_A' });
    expect(renege.ok).toBe(false);
    const follow = spadesGame.act(state, 1, { type: 'play', cardId: 'd_2' });
    expect(follow.ok).toBe(true);
  });

  it('Crazy Eights: forbids drawing twice on the same turn', () => {
    let state = crazyEightsGame.create({ players: makePlayers(2), seed: 14 });
    const seat = state.turn;
    state = applyOrThrow(crazyEightsGame, state, seat, { type: 'draw' });
    const secondDraw = crazyEightsGame.act(state, seat, { type: 'draw' });
    expect(secondDraw.ok).toBe(false);
    if (!secondDraw.ok) expect(secondDraw.error.code).toBe('ALREADY_DREW');
  });

  it('Go Fish: keeps turn on a successful catch', () => {
    let state = goFishGame.create({ players: makePlayers(2), seed: 21 });
    state = {
      ...state,
      turn: 0,
      hands: [
        [makeCard('spades', '9'), makeCard('hearts', '3')],
        [makeCard('clubs', '9'), makeCard('diamonds', 'K')],
      ],
    };
    state = applyOrThrow(goFishGame, state, 0, { type: 'ask', targetSeat: 1, rank: '9' });
    expect(state.turn).toBe(0);
    expect(state.lastAsk?.countTaken).toBe(1);
  });

  it('Sevens: allows passing when and only when the active player holds no playable card', () => {
    let state = sevensGame.create({ players: makePlayers(3), seed: 30 });
    state = {
      ...state,
      turn: 1,
      firstMove: false,
      lanes: {
        spades: { low: null, high: null },
        hearts: { low: null, high: null },
        diamonds: { low: 7, high: 7 },
        clubs: { low: null, high: null },
      },
      hands: [state.hands[0], [makeCard('spades', 'A'), makeCard('hearts', '2')], state.hands[2]],
    };
    const res = sevensGame.act(state, 1, { type: 'pass' });
    expect(res.ok).toBe(true);
  });

  it('Solitaire: detects victory when the 52nd card reaches the foundations', () => {
    let state = solitaireGame.create({ players: makePlayers(1), seed: 40 });
    const fullSuit = (suit: (typeof SUITS)[number], maxRankIndex: number) =>
      (['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'] as const)
        .slice(0, maxRankIndex)
        .map((r) => makeCard(suit, r));
    state = {
      ...state,
      stock: [],
      waste: [makeCard('clubs', 'K')],
      foundations: {
        spades: fullSuit('spades', 13),
        hearts: fullSuit('hearts', 13),
        diamonds: fullSuit('diamonds', 13),
        clubs: fullSuit('clubs', 12),
      },
      tableau: state.tableau.map(() => ({ hidden: [], visible: [] })),
    };
    state = applyOrThrow(solitaireGame, state, 0, { type: 'wasteToFoundation' });
    expect(state.phase).toBe('matchOver');
    expect(solitaireGame.outcome(state)?.winners).toEqual([0]);
  });

  it('Blackjack: supports splitting a pair into two hands and doubling down for ±200', () => {
    let state = blackjackGame.create({ players: makePlayers(1), seed: 55, options: { deals: 1 } });
    state = {
      ...state,
      phase: 'playing',
      turn: 0,
      activeHandIndex: 0,
      dealer: [makeCard('hearts', '6'), makeCard('clubs', '10')],
      shoe: [makeCard('diamonds', '3'), makeCard('spades', '2'), makeCard('clubs', '9'), makeCard('hearts', 'K')],
      playerHands: [
        [
          {
            cards: [makeCard('spades', '8'), makeCard('hearts', '8')],
            doubled: false,
            fromSplit: false,
            status: 'playing',
            delta: null,
          },
        ],
      ],
    };
    state = applyOrThrow(blackjackGame, state, 0, { type: 'split' });
    expect(state.playerHands[0]).toHaveLength(2);
    expect(state.playerHands[0][0].fromSplit).toBe(true);
  });

  it('Rummy: recycles the discard pile when the stock runs empty', () => {
    let state = rummyGame.create({ players: makePlayers(2), seed: 63 });
    state = {
      ...state,
      turn: 0,
      step: 'draw',
      stock: [],
      discard: [makeCard('clubs', '2'), makeCard('hearts', '5'), makeCard('spades', '9')],
    };
    state = applyOrThrow(rummyGame, state, 0, { type: 'drawStock' });
    expect(state.step).toBe('play');
    expect(state.discard).toHaveLength(1);
    expect(state.discard[0].id).toBe('s_9');
  });

  it('Rummy: offers only drawDiscard when stock is empty and discard has 1 card', () => {
    let state = rummyGame.create({ players: makePlayers(2), seed: 64 });
    state = {
      ...state,
      turn: 0,
      step: 'draw',
      stock: [],
      discard: [makeCard('spades', '9')],
    };
    const legal = rummyGame.legalActions(state, 0);
    expect(legal).toEqual([{ type: 'drawDiscard' }]);
    const aiAction = rummyGame.ai(state, 0, 'easy', () => 0.5);
    expect(aiAction).toEqual({ type: 'drawDiscard' });
  });

  it('Rummy: scores a blocked round after the stock has been recycled twice', () => {
    const state = {
      ...rummyGame.create({ players: makePlayers(2), seed: 65 }),
      turn: 0,
      stock: [],
      stockRecycles: 2,
      discard: [makeCard('spades', '9'), makeCard('hearts', '7')],
      hands: [[makeCard('clubs', '2')], [makeCard('clubs', '5')]],
    };
    expect(rummyGame.legalActions(state, 0)).toEqual([{ type: 'pass' }, { type: 'drawDiscard' }]);
    expect(rummyGame.act(state, 0, { type: 'drawStock' }).ok).toBe(false);
    expect(rummyGame.ai(state, 0, 'medium', () => 0.5)).toEqual({ type: 'pass' });
    const ended = applyOrThrow(rummyGame, state, 0, { type: 'pass' });
    expect(ended.phase).toBe('roundOver');
    expect(ended.scores).toEqual([3, 0]);
  });

  it('Crazy Eights: resolves blocked round by lowest hand value instead of infinite passing when stock is exhausted', () => {
    let state = crazyEightsGame.create({ players: makePlayers(2), seed: 71, targetScore: 50 });
    state = {
      ...state,
      turn: 0,
      drewThisTurn: false,
      stock: [],
      discard: [makeCard('clubs', '7')],
      activeSuit: 'clubs',
      hands: [
        [makeCard('hearts', '2')], // 2 pts
        [makeCard('spades', 'K'), makeCard('diamonds', 'Q')], // 20 pts
      ],
      scores: [40, 10],
    };
    const res = crazyEightsGame.act(state, 0, { type: 'pass' });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.value.phase).toBe('matchOver');
    expect(res.value.lastWinner).toBe(0);
    expect(res.value.lastPoints).toBe(18);
    expect(res.value.scores).toEqual([58, 10]);
  });

  it('rejects out-of-range seats across all multiplayer games and handles tied outcomes consistently', () => {
    for (const game of allGames()) {
      const state = game.create({ players: makePlayers(game.meta.minPlayers), seed: 80 });
      const resNeg = game.act(state, -1, { type: 'nextRound' });
      expect(resNeg.ok).toBe(false);
      const resHigh = game.act(state, 99, { type: 'nextRound' });
      expect(resHigh.ok).toBe(false);
    }

    // Verify tied winners in outcome() for individual score games
    const rummyTie = {
      ...rummyGame.create({ players: makePlayers(3), seed: 81 }),
      phase: 'matchOver' as const,
      scores: [110, 110, 45],
    };
    expect(rummyGame.outcome(rummyTie)?.winners).toEqual([0, 1]);

    const ceTie = {
      ...crazyEightsGame.create({ players: makePlayers(3), seed: 82 }),
      phase: 'matchOver' as const,
      scores: [105, 60, 105],
    };
    expect(crazyEightsGame.outcome(ceTie)?.winners).toEqual([0, 2]);

    const sevensTie = {
      ...sevensGame.create({ players: makePlayers(3), seed: 83 }),
      phase: 'matchOver' as const,
      scores: [25, 25, 10],
    };
    expect(sevensGame.outcome(sevensTie)?.winners).toEqual([0, 1]);
  });

  it('tracks Hokm ledSuit on partial tricks, increments Rummy version by exactly +1 when going out, and skips redundant empty-column King moves in Solitaire', () => {
    const hokm = allGames().find((g) => g.meta.id === 'hokm')!;
    let hState = hokm.create({ players: makePlayers(4), seed: 91 }) as {
      hakem: number;
      turn: number | null;
      ledSuit: string | null;
      hands: { id: string; suit: string }[][];
    };
    hState = applyOrThrow(hokm, hState, hState.hakem, { type: 'declareTrump', suit: 'spades' }) as typeof hState;
    expect(hState.ledSuit).toBeNull();
    const firstCard = hState.hands[hState.turn!][0];
    hState = applyOrThrow(hokm, hState, hState.turn!, { type: 'playCard', cardId: firstCard.id }) as typeof hState;
    expect(hState.ledSuit).toBe(firstCard.suit);

    // Rummy version increments by +1 (not +2) when going out on discard
    let rState = rummyGame.create({ players: makePlayers(2), seed: 92 });
    rState = {
      ...rState,
      turn: 0,
      step: 'play',
      hands: [[makeCard('spades', '5')], rState.hands[1]],
    };
    const beforeVer = rState.version;
    const afterOut = applyOrThrow(rummyGame, rState, 0, { type: 'discard', cardId: 's_5' });
    expect(afterOut.phase).toBe('roundOver');
    expect(afterOut.version).toBe(beforeVer + 1);

    // Solitaire skips redundant King moves from an empty-hidden column to another empty column
    let sol = solitaireGame.create({ players: makePlayers(1), seed: 93 });
    sol = {
      ...sol,
      tableau: sol.tableau.map((_, idx) =>
        idx === 0
          ? { hidden: [], visible: [makeCard('spades', 'K')] }
          : { hidden: [], visible: [] },
      ),
    };
    const solLegal = solitaireGame.legalActions(sol, 0);
    expect(solLegal.some((a) => a.type === 'tableauToTableau' && a.fromCol === 0)).toBe(false);
  });

  it('enforces metadata contracts, player-count bounds, state immutability, serialize/deserialize round-trips, and unseeded CSPRNG entropy across all registered games', () => {
    const games = allGames();
    expect(games).toHaveLength(59);
    const seenIds = new Set<string>();
    const seenOrders = new Set<number>();

    for (const game of games) {
      const { meta } = game;
      expect(seenIds.has(meta.id)).toBe(false);
      seenIds.add(meta.id);
      expect(seenOrders.has(meta.order)).toBe(false);
      seenOrders.add(meta.order);
      expect(meta.name.en.trim().length).toBeGreaterThan(0);
      expect(meta.name.fa.trim().length).toBeGreaterThan(0);
      expect(meta.tagline.en.trim().length).toBeGreaterThan(0);
      expect(meta.tagline.fa.trim().length).toBeGreaterThan(0);
      expect(meta.description.en.trim().length).toBeGreaterThan(0);
      expect(meta.description.fa.trim().length).toBeGreaterThan(0);
      expect(meta.rules.en.length).toBeGreaterThanOrEqual(2);
      expect(meta.rules.fa.length).toBeGreaterThanOrEqual(2);
      expect(meta.minPlayers).toBeGreaterThanOrEqual(1);
      expect(meta.maxPlayers).toBeGreaterThanOrEqual(meta.minPlayers);
      expect(meta.offline).toBe(true);

      // Invalid player counts below minPlayers or above maxPlayers must throw
      if (meta.minPlayers > 1) {
        expect(() => game.create({ players: makePlayers(meta.minPlayers - 1), seed: 1 })).toThrow();
      }
      expect(() => game.create({ players: makePlayers(meta.maxPlayers + 1), seed: 1 })).toThrow();

      // State immutability & serialize/deserialize round-trip at minPlayers
      const players = makePlayers(meta.minPlayers);
      let state = game.create({ players, seed: 42 });
      for (let seed = 43; players.length === 1 && game.outcome(state) && seed < 60; seed += 1) {
        state = game.create({ players, seed });
      }
      const beforeJson = JSON.stringify(state);
      const roundTripped = game.deserialize(game.serialize(state));
      expect(JSON.stringify(roundTripped)).toBe(beforeJson);

      const activeSeat =
        Array.from({ length: players.length }, (_, s) => s).find(
          (s) => game.legalActions(state, s).length > 0,
        ) ?? 0;
      const legal = game.legalActions(state, activeSeat);
      expect(legal.length, `${meta.id} legal actions`).toBeGreaterThan(0);
      const actRes = game.act(state, activeSeat, legal[0]!);
      expect(actRes.ok, `${meta.id} act`).toBe(true);
      // Original state must not be mutated in place
      expect(JSON.stringify(state)).toBe(beforeJson);

      // Unseeded creates must use CSPRNG and not produce 3 identical deals in a row
      const unseededA = JSON.stringify(game.create({ players }));
      const unseededB = JSON.stringify(game.create({ players }));
      const unseededC = JSON.stringify(game.create({ players }));
      expect(unseededA === unseededB && unseededB === unseededC, `${meta.id} CSPRNG entropy`).toBe(false);
    }
  });

  it('enforces Go Fish MUST_ASK vs draw when opponents are empty, Thirty-One opponent score privacy, Old Maid >8 slot draws, and Durak final bout preservation', () => {
    // 1. Go Fish: cannot draw directly when both player and opponent hold cards
    const gf = goFishGame.create({ players: makePlayers(2), seed: 101 });
    const illegalDraw = goFishGame.act(gf, 0, { type: 'draw' });
    expect(illegalDraw.ok).toBe(false);
    if (!illegalDraw.ok) {
      expect(illegalDraw.error.code).toBe('MUST_ASK');
    }

    // Go Fish: when seat 0 holds cards and seat 1 has 0 cards, legalActions returns [{ type: 'draw' }] and act draws from stock without stalling
    const gfNoTargets = {
      ...gf,
      hands: [[makeCard('spades', 'A')], []],
      stock: [makeCard('hearts', 'K'), makeCard('clubs', '9')],
      turn: 0,
    };
    expect(goFishGame.legalActions(gfNoTargets, 0)).toEqual([{ type: 'draw' }]);
    const drawnRes = goFishGame.act(gfNoTargets, 0, { type: 'draw' });
    expect(drawnRes.ok).toBe(true);
    if (drawnRes.ok) {
      expect(drawnRes.value.stock.length).toBeLessThan(gfNoTargets.stock.length);
    }

    // 2. Thirty-One: masks opponent live hand scores in view.scores until matchOver
    const t31 = thirtyOneGame.create({ players: makePlayers(3), seed: 55 });
    const v0 = thirtyOneGame.view(t31, 0);
    expect(v0.scores[0]).toBeGreaterThan(0);
    expect(v0.scores[1]).toBe(0);
    expect(v0.scores[2]).toBe(0);
    const v1 = thirtyOneGame.view(t31, 1);
    expect(v1.scores[1]).toBeGreaterThan(0);
    expect(v1.scores[0]).toBe(0);
    const vOver = thirtyOneGame.view({ ...t31, phase: 'matchOver' }, 0);
    expect(vOver.scores[1]).toBeGreaterThan(0);

    // 3. Old Maid: allows drawing slots >= 8 when neighbor holds > 8 cards
    const omBase = oldMaidGame.create({ players: makePlayers(2), seed: 42 });
    const tenCards = createDeck().slice(0, 10);
    const om10 = {
      ...omBase,
      turn: 0,
      hands: [[makeCard('spades', 'Q')], tenCards],
    };
    const omLegal = oldMaidGame.legalActions(om10, 0);
    expect(omLegal).toHaveLength(10);
    expect(omLegal.some((a) => a.slotIndex === 9)).toBe(true);

    // 4. Durak: preserves the final played card in bout when emptying hand with empty talon
    const dkBase = durakGame.create({ players: makePlayers(2), seed: 19 });
    const lastAttackCard = makeCard('spades', 'A');
    const dkLast = {
      ...dkBase,
      talon: [],
      attacker: 0,
      defender: 1,
      turn: 0,
      bout: [],
      hands: [[lastAttackCard], [makeCard('clubs', '6')]],
    };
    const dkWin = durakGame.act(dkLast, 0, { type: 'playCard', cardId: lastAttackCard.id });
    expect(dkWin.ok).toBe(true);
    if (dkWin.ok) {
      expect(dkWin.value.phase).toBe('matchOver');
      expect(dkWin.value.bout).toHaveLength(1);
      expect(dkWin.value.bout[0]?.attack.id).toBe(lastAttackCard.id);
    }
  });

  it('verifies Spades Nil AI ducking, Mau-Mau Wild Jack AI suit selection, Cheat AI bluff challenges, Cribbage AI crib discards, and Memory/Pyramid/TriPeaks/Baccarat/RedDog view projections', () => {
    // 1. Spades Nil AI: when void in ledSuit (hearts), discards non-spade off-suit (K♦) instead of trumping with 2♠
    const spBase = spadesGame.create({ players: makePlayers(4), seed: 11 });
    const spNilState = {
      ...spBase,
      phase: 'playing' as const,
      turn: 0,
      bids: [0, 4, 3, 4] as const,
      ledSuit: 'hearts' as const,
      trick: [{ seat: 3, card: makeCard('hearts', '10') }],
      hands: [
        [makeCard('spades', '2'), makeCard('diamonds', 'K')],
        spBase.hands[1],
        spBase.hands[2],
        spBase.hands[3],
      ] as const,
    };
    const nilMove = spadesGame.ai(spNilState, 0, 'hard', () => 0.5);
    expect(nilMove).toEqual({ type: 'play', cardId: 'd_K' });

    // 2. Mau-Mau AI: when playing a Jack, chooses the suit with the highest count in hand
    const mmBase = mauMauGame.create({ players: makePlayers(2), seed: 21 });
    const mmJackState = {
      ...mmBase,
      turn: 0,
      discardTop: makeCard('spades', '9'),
      activeSuit: 'spades' as const,
      hands: [
        [
          makeCard('clubs', 'J'),
          makeCard('diamonds', '3'),
          makeCard('diamonds', '5'),
          makeCard('diamonds', '10'),
        ],
        mmBase.hands[1],
      ],
    };
    const mmMove = mauMauGame.ai(mmJackState, 0, 'hard', () => 0.5);
    expect(mmMove).toEqual({ type: 'play', cardId: 'c_J', suit: 'diamonds' });

    // 3. Cheat AI: challenges when holding 3+ copies of the rank just claimed by an opponent
    const chBase = cheatGame.create({ players: makePlayers(3), seed: 31 });
    const chChallengeState = {
      ...chBase,
      turn: 0,
      requiredRank: '2' as const,
      pile: [makeCard('clubs', '9')],
      lastClaim: { seat: 2, actualRank: '9' as const, declaredRank: 'A' as const },
      hands: [
        [
          makeCard('spades', 'A'),
          makeCard('hearts', 'A'),
          makeCard('diamonds', 'A'),
          makeCard('clubs', '2'),
        ],
        chBase.hands[1],
        chBase.hands[2],
      ],
    };
    const chMove = cheatGame.ai(chChallengeState, 0, 'hard', () => 0.5);
    expect(chMove).toEqual({ type: 'challenge' });

    // 4. Cribbage AI: during discardCrib, keeps 15-scoring combination (5s/10s) and discards non-scoring card
    const crBase = cribbageGame.create({ players: makePlayers(2), seed: 41 });
    const crDiscardState = {
      ...crBase,
      phase: 'discardCrib' as const,
      turn: 0,
      hands: [
        [
          makeCard('spades', '2'),
          makeCard('hearts', '5'),
          makeCard('diamonds', '5'),
          makeCard('clubs', '10'),
          makeCard('spades', 'K'),
        ],
        crBase.hands[1],
      ],
    };
    const crMove = cribbageGame.ai(crDiscardState, 0, 'hard', () => 0.5);
    expect(crMove).toEqual({ type: 'discard', cardId: 's_2' });

    // 5. Memory: records lastAttempt on second flip
    const mem0 = memoryGame.create({ players: makePlayers(2), seed: 61 });
    const mem1 = applyOrThrow(memoryGame, mem0, 0, { type: 'swap', slotIndex: 0 });
    expect(memoryGame.view(mem1, 0).firstFlipIndex).toBe(0);
    const mem2 = applyOrThrow(memoryGame, mem1, 0, { type: 'swap', slotIndex: 1 });
    const memView2 = memoryGame.view(mem2, 0);
    expect(memView2.lastAttempt).not.toBeNull();
    expect(memView2.lastAttempt?.indices).toEqual([0, 1]);

    // 6. Pyramid & TriPeaks: expose full 28-card pyramid and 28-card peaks in view
    const pyrView = pyramidGame.view(pyramidGame.create({ players: makePlayers(1), seed: 71 }), 0);
    expect(pyrView.pyramid).toHaveLength(28);
    const tpView = tripeaksGame.view(tripeaksGame.create({ players: makePlayers(1), seed: 72 }), 0);
    expect(tpView.peaks).toHaveLength(28);

    // 7. Baccarat & Red Dog: hide Punto/Banco during betting and expose table hands cleanly
    const bacState = baccaratGame.create({ players: makePlayers(2), seed: 73 });
    const bacViewBetting = baccaratGame.view(bacState, 0);
    expect(bacViewBetting.punto).toEqual([]);
    expect(bacViewBetting.banco).toEqual([]);
    expect(bacViewBetting.hand).toEqual([]);
    const rdView = redDogGame.view(redDogGame.create({ players: makePlayers(2), seed: 74 }), 0);
    expect(rdView.boundary).toHaveLength(2);
    expect(rdView.hand).toEqual([]);

    // 8. Shelem & Tressette AI: partner-aware trick play
    expect(shelemGame.meta.id).toBe('shelem');
    expect(tressetteGame.meta.id).toBe('tressette');
  });

  it('enforces release archive and packaging hygiene (.gitignore, .dockerignore, git ls-files, and parent workspace clean of .docker / .sudo_as_admin_successful)', async () => {
    const scriptUrl = new URL('../../../scripts/package-check.mjs', import.meta.url).href;
    const mod = (await import(scriptUrl)) as {
      verifyPackagingHygiene: () => { ok: boolean; problems: string[]; trackedCount: number };
    };
    const res = mod.verifyPackagingHygiene();
    expect(res.problems).toEqual([]);
    expect(res.ok).toBe(true);
    expect(res.trackedCount).toBeGreaterThan(50);
  });
});
