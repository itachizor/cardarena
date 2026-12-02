import { describe, expect, it } from 'vitest';
import {
  assertInvariants,
  checkInvariants,
  createDeck,
  createMatch,
  declareTrump,
  getLegalMoves,
  getMatchResult,
  isLegalMove,
  mulberry32,
  playCard,
  startNextRound,
  teamOf,
  trickWinner,
  type Card,
  type PlayerIndex,
  type RuleResult,
} from '../src/index.js';
import { newSeededMatch, playMatchRandomly, playRoundRandomly, TEST_PLAYERS } from './helpers.js';

function unwrap<T>(result: RuleResult<T>): T {
  if (!result.ok) throw new Error(`expected success, got ${result.error.code}: ${result.error.message}`);
  return result.value;
}

function expectErr<T>(result: RuleResult<T>, code: string) {
  expect(result.ok).toBe(false);
  if (!result.ok) expect(result.error.code).toBe(code);
}

describe('match setup and dealing', () => {
  it('deals five cards to the hakem and withholds the rest', () => {
    const state = newSeededMatch(42);
    expect(state.phase).toBe('awaitingTrump');
    expect(state.hakem).toBe(0);
    expect(state.hands[0]).toHaveLength(5);
    expect(state.hands[1]).toHaveLength(0);
    expect(state.hands[2]).toHaveLength(0);
    expect(state.hands[3]).toHaveLength(0);
    expect(state.undealt).toHaveLength(47);
    expect(state.turn).toBeNull();
    expect(checkInvariants(state)).toEqual([]);
  });

  it('deals deterministically from the same seed', () => {
    const a = newSeededMatch(1234);
    const b = newSeededMatch(1234);
    expect(a.hands[0].map((c) => c.id)).toEqual(b.hands[0].map((c) => c.id));
  });

  it('deals differently from different seeds', () => {
    const ids = new Set<string>();
    for (let seed = 0; seed < 25; seed += 1) {
      ids.add(newSeededMatch(seed).hands[0].map((c) => c.id).join(','));
    }
    expect(ids.size).toBeGreaterThan(20);
  });

  it('honours an explicit deck order for deterministic tests', () => {
    const deck = createDeck();
    const state = createMatch({
      players: TEST_PLAYERS,
      startingHakem: 2,
      seed: 1,
      deck,
    });
    expect(state.hands[2].map((c) => c.id)).toEqual(deck.slice(0, 5).map((c) => c.id));
  });

  it('rejects malformed decks', () => {
    const deck = createDeck();
    expect(() =>
      createMatch({ players: TEST_PLAYERS, seed: 1, deck: deck.slice(0, 51) }),
    ).toThrow(/52 cards/);
    const duped = [...deck];
    duped[0] = duped[1];
    expect(() => createMatch({ players: TEST_PLAYERS, seed: 1, deck: duped })).toThrow(/duplicate/i);
  });

  it('rejects invalid player configurations', () => {
    expect(() => createMatch({ players: TEST_PLAYERS.slice(0, 3) as never, seed: 1 })).toThrow(/4 players/);
    const dupeSeat = TEST_PLAYERS.map((p, i) => (i === 0 ? { ...p, seat: 1 as const } : p));
    expect(() => createMatch({ players: dupeSeat as never, seed: 1 })).toThrow(/seats/);
    const dupeId = TEST_PLAYERS.map((p, i) => (i === 0 ? { ...p, id: 'p1' } : p));
    expect(() => createMatch({ players: dupeId as never, seed: 1 })).toThrow(/unique/);
  });
});

describe('hakem and trump declaration', () => {
  it('only lets the hakem declare trump', () => {
    const state = newSeededMatch(7);
    expectErr(declareTrump(state, 1, 'hearts'), 'NOT_HAKEM');
    expectErr(declareTrump(state, 2, 'spades'), 'NOT_HAKEM');
  });

  it('rejects unknown suits', () => {
    const state = newSeededMatch(7);
    expectErr(declareTrump(state, 0, 'stars' as never), 'INVALID_SUIT');
  });

  it('cannot declare twice', () => {
    const state = unwrap(declareTrump(newSeededMatch(7), 0, 'clubs'));
    expectErr(declareTrump(state, 0, 'clubs'), 'WRONG_PHASE');
  });

  it('refuses card play before trump is declared', () => {
    const state = newSeededMatch(7);
    const card = state.hands[0][0];
    expectErr(playCard(state, 0, card.id), 'WRONG_PHASE');
  });

  it('distributes all remaining cards and gives the lead to the hakem', () => {
    const state = unwrap(declareTrump(newSeededMatch(99), 0, 'diamonds'));
    expect(state.phase).toBe('playing');
    expect(state.trumpSuit).toBe('diamonds');
    expect(state.turn).toBe(0);
    expect(state.undealt).toHaveLength(0);
    for (const hand of state.hands) expect(hand).toHaveLength(13);
    expect(checkInvariants(state)).toEqual([]);
  });

  it('gives each seat five, four and four cards in that order', () => {
    const deck = createDeck();
    const initial = createMatch({ players: TEST_PLAYERS, startingHakem: 1, seed: 5, deck });
    const state = unwrap(declareTrump(initial, 1, 'spades'));
    expect(state.hands[1]).toEqual([...deck.slice(0, 5), ...deck.slice(20, 24), ...deck.slice(36, 40)]);
    expect(state.hands[2]).toEqual([...deck.slice(5, 10), ...deck.slice(24, 28), ...deck.slice(40, 44)]);
    expect(state.hands[0]).toEqual([...deck.slice(15, 20), ...deck.slice(32, 36), ...deck.slice(48, 52)]);
  });

  it('retains the original deal order in legacy matches', () => {
    const deck = createDeck();
    const state = unwrap(
      declareTrump(
        createMatch({ players: TEST_PLAYERS, startingHakem: 1, seed: 5, deck, rules: { dealMode: 'individual' } }),
        1,
        'spades',
      ),
    );
    // First five cards go to seat 1 (the hakem); the remainder is dealt one at
    // a time clockwise starting with the seat to the hakem's left (seat 2).
    expect(state.hands[1].slice(0, 5).map((c) => c.id)).toEqual(deck.slice(0, 5).map((c) => c.id));
    expect(state.hands[2][0].id).toBe(deck[5].id);
    expect(state.hands[3][0].id).toBe(deck[6].id);
    expect(state.hands[0][0].id).toBe(deck[7].id);
    expect(state.hands[1][5].id).toBe(deck[8].id);
    expect(state.hands[2][1].id).toBe(deck[9].id);
    expect(state.hands[2][12].id).toBe(deck[49].id);
    expect(state.hands[3][12].id).toBe(deck[50].id);
    expect(state.hands[0][12].id).toBe(deck[51].id);
  });
});

describe('legal play validation', () => {
  it('rejects plays out of turn', () => {
    const state = unwrap(declareTrump(newSeededMatch(2024), 0, 'hearts'));
    const card = state.hands[1][0];
    expectErr(playCard(state, 1, card.id), 'NOT_YOUR_TURN');
  });

  it('rejects cards that are not in the hand', () => {
    const state = unwrap(declareTrump(newSeededMatch(2024), 0, 'hearts'));
    const foreign = state.hands[1][0];
    expectErr(playCard(state, 0, foreign.id), 'CARD_NOT_IN_HAND');
    expectErr(playCard(state, 0, 's_A'), 'CARD_NOT_IN_HAND');
  });

  it('allows any card when leading', () => {
    const state = unwrap(declareTrump(newSeededMatch(11), 0, 'clubs'));
    const legal = getLegalMoves(state, 0);
    expect(legal).toHaveLength(13);
    expect(legal.map((c) => c.id).sort()).toEqual(state.hands[0].map((c) => c.id).sort());
  });

  it('forces following suit whenever the player can', () => {
    for (let seed = 0; seed < 40; seed += 1) {
      let state = unwrap(declareTrump(newSeededMatch(seed), 0, 'clubs'));
      const led = state.hands[0][0];
      state = unwrap(playCard(state, 0, led.id));
      const follower = state.turn as PlayerIndex;
      const hand = state.hands[follower];
      const canFollow = hand.some((c) => c.suit === led.suit);
      const legal = getLegalMoves(state, follower);
      if (canFollow) {
        expect(legal.every((c) => c.suit === led.suit)).toBe(true);
        const off = hand.find((c) => c.suit !== led.suit);
        if (off) expectErr(playCard(state, follower, off.id), 'MUST_FOLLOW_SUIT');
      } else {
        expect(legal).toHaveLength(hand.length);
      }
    }
  });

  it('does not invent legal moves for inactive players', () => {
    const state = unwrap(declareTrump(newSeededMatch(3), 0, 'spades'));
    expect(getLegalMoves(state, 1)).toEqual([]);
    expect(isLegalMove(state, 1, state.hands[1][0].id)).toBe(false);
  });
});

describe('trick resolution', () => {
  const card = (id: string): Card => {
    const found = createDeck().find((c) => c.id === id);
    if (!found) throw new Error(id);
    return found;
  };
  const plays = (idsBySeat: [string, string, string, string]) =>
    idsBySeat.map((id, seat) => ({ player: seat as PlayerIndex, card: card(id) }));

  it('awards the trick to the highest card of the led suit', () => {
    const winner = trickWinner(plays(['h_10', 'h_K', 'h_3', 'h_2']), 'spades');
    expect(winner).toBe(1);
  });

  it('ignores off-suit cards without trump', () => {
    const winner = trickWinner(plays(['d_9', 'd_4', 'c_A', 's_K']), 'hearts');
    expect(winner).toBe(0);
  });

  it('lets any trump beat the led suit', () => {
    const winner = trickWinner(plays(['d_A', 's_2', 'd_K', 'd_Q']), 'spades');
    expect(winner).toBe(1);
  });

  it('awards the trick to the highest trump when trumped', () => {
    const winner = trickWinner(plays(['d_A', 's_2', 's_9', 'd_Q']), 'spades');
    expect(winner).toBe(2);
  });

  it('lets the leader win when everyone else discards', () => {
    const winner = trickWinner(plays(['c_5', 'd_A', 'h_A', 's_A']), 'diamonds');
    expect(winner).toBe(1);
  });

  it('counts tricks by partnership and passes the lead to the winner', () => {
    let state = unwrap(declareTrump(newSeededMatch(77), 0, 'spades'));
    for (let i = 0; i < 4; i += 1) {
      const seat = state.turn as PlayerIndex;
      const legal = getLegalMoves(state, seat);
      state = unwrap(playCard(state, seat, legal[0].id));
    }
    expect(state.completedTricks).toHaveLength(1);
    const trick = state.completedTricks[0];
    expect(state.turn).toBe(trick.winner);
    expect(state.tricksByTeam[teamOf(trick.winner)]).toBe(1);
    expect(state.tricksByTeam[1 - teamOf(trick.winner)]).toBe(0);
    expect(state.tricksByPlayer[trick.winner]).toBe(1);
    expect(state.lastTrick?.winner).toBe(trick.winner);
    expect(state.trick).toHaveLength(0);
    expect(checkInvariants(state)).toEqual([]);
  });

  it('never allows the same player to play twice in one trick', () => {
    let state = unwrap(declareTrump(newSeededMatch(8), 0, 'hearts'));
    const seatsSeen: number[] = [];
    for (let i = 0; i < 4; i += 1) {
      const seat = state.turn as PlayerIndex;
      seatsSeen.push(seat);
      state = unwrap(playCard(state, seat, getLegalMoves(state, seat)[0].id));
    }
    expect(new Set(seatsSeen).size).toBe(4);
  });
});

describe('round scoring and match completion', () => {
  it('ends a classic hand when one team takes seven tricks', () => {
    for (let seed = 0; seed < 15; seed += 1) {
      const { state } = playRoundRandomly(newSeededMatch(seed), mulberry32(seed + 1));
      expect(state.phase).toBe('roundOver');
      expect(state.completedTricks.length).toBeLessThanOrEqual(13);
      const [a, b] = state.tricksByTeam;
      expect(a + b).toBe(state.completedTricks.length);
      const winningTeam = a > b ? 0 : 1;
      const winnerTricks = winningTeam === 0 ? a : b;
      expect(winnerTricks).toBe(7);
      const expectedPoints = Math.min(a, b) === 0 ? (winningTeam === 0 ? 2 : 3) : 1;
      expect(state.scores).toEqual(winningTeam === 0 ? [expectedPoints, 0] : [0, expectedPoints]);
      expect(state.roundHistory).toHaveLength(1);
      expect(state.roundHistory[0].sweep).toBe(Math.min(a, b) === 0);
      expect(checkInvariants(state)).toEqual([]);
    }
  });

  it.each([0, 1] as const)('awards the seven–nil bonus to partnership %s', (winner) => {
    const state = unwrap(declareTrump(newSeededMatch(42), 0, 'spades'));
    const suits = winner === 0 ? ['spades', 'clubs', 'hearts', 'diamonds'] : ['clubs', 'spades', 'hearts', 'diamonds'];
    const hands = suits.map((suit) => createDeck().filter((card) => card.suit === suit)) as unknown as typeof state.hands;
    const end = playRoundRandomly({ ...state, hands }, () => 0).state;
    expect(end.completedTricks).toHaveLength(7);
    expect(end.scores).toEqual(winner === 0 ? [2, 0] : [0, 3]);
  });

  it('records per-player trick counts', () => {
    const { state } = playRoundRandomly(newSeededMatch(4), mulberry32(4));
    const perPlayer = state.tricksByPlayer;
    expect(perPlayer.reduce((x, y) => x + y, 0)).toBe(state.completedTricks.length);
    expect(perPlayer[0] + perPlayer[2]).toBe(state.tricksByTeam[0]);
    expect(perPlayer[1] + perPlayer[3]).toBe(state.tricksByTeam[1]);
  });

  it('ends the match when the target score is reached', () => {
    const { state } = playRoundRandomly(newSeededMatch(21, 1), mulberry32(1));
    expect(state.phase).toBe('matchOver');
    const result = getMatchResult(state);
    expect(result).not.toBeNull();
    expect(Math.max(result!.scores[0], result!.scores[1])).toBeGreaterThanOrEqual(1);
    expect(result!.winnerTeam === 0 ? result!.scores[0] : result!.scores[1]).toBe(
      Math.max(result!.scores[0], result!.scores[1]),
    );
  });

  it('rejects further play after the match ends', () => {
    const { state } = playRoundRandomly(newSeededMatch(21, 1), mulberry32(1));
    expectErr(playCard(state, 0, state.hands[0][0]?.id ?? 's_A'), 'GAME_OVER');
    expectErr(declareTrump(state, state.hakem, 'clubs'), 'GAME_OVER');
    expectErr(startNextRound(state), 'GAME_OVER');
  });

  it('refuses to start the next round while play is unfinished', () => {
    const state = unwrap(declareTrump(newSeededMatch(9), 0, 'clubs'));
    expectErr(startNextRound(state), 'WRONG_PHASE');
  });

  it('keeps the hakem when their team wins and passes it otherwise', () => {
    const state = playRoundRandomly(newSeededMatch(31, 7), mulberry32(31)).state;
    const firstHakem = state.hakem;
    const firstWinner = state.roundHistory[0].winningTeam;
    let next = unwrap(startNextRound(state, { seed: 2 }));
    expect(next.hakem).toBe(teamOf(firstHakem) === firstWinner ? firstHakem : ((firstHakem + 1) % 4));
    expect(next.roundNumber).toBe(2);
    expect(next.phase).toBe('awaitingTrump');
    expect(next.hands[next.hakem]).toHaveLength(5);

    for (let round = 0; round < 6 && next.phase !== 'matchOver'; round += 1) {
      const hakem = next.hakem;
      const played = playRoundRandomly(next, mulberry32(100 + round));
      next = played.state;
      if (next.phase === 'matchOver') break;
      const winner = next.roundHistory[next.roundHistory.length - 1].winningTeam;
      const after = unwrap(startNextRound(next, { seed: 200 + round }));
      expect(after.hakem).toBe(teamOf(hakem) === winner ? hakem : ((hakem + 1) % 4));
      next = after;
    }
  });

  it('completes a full match with consistent scores', () => {
    const { state } = playMatchRandomly(5, { targetScore: 7 });
    expect(state.phase).toBe('matchOver');
    expect(state.result).not.toBeNull();
    const total = state.roundHistory.reduce<[number, number]>(
      (acc, r) => {
        acc[r.winningTeam] += r.pointsAwarded;
        return acc;
      },
      [0, 0],
    );
    expect(state.scores).toEqual(total);
    expect(Math.max(state.scores[0], state.scores[1])).toBeGreaterThanOrEqual(7);
    expect(checkInvariants(state)).toEqual([]);
  });
});

describe('determinism and replay', () => {
  it('produces identical state and events for identical seeds and actions', () => {
    const run = () => {
      const log: string[] = [];
      let state = unwrap(declareTrump(newSeededMatch(31415), 0, 'spades'));
      const rng = mulberry32(9);
      while (state.phase === 'playing') {
        const seat = state.turn as PlayerIndex;
        const legal = getLegalMoves(state, seat);
        const pick = legal[Math.floor(rng() * legal.length)];
        const result = playCard(state, seat, pick.id);
        if (!result.ok) throw new Error(result.error.code);
        log.push(JSON.stringify(result.events));
        state = result.value;
      }
      return { log: log.join('\n'), state };
    };
    const a = run();
    const b = run();
    expect(a.log).toBe(b.log);
    expect(JSON.stringify(a.state)).toBe(JSON.stringify(b.state));
  });

  it('emits ordered events for a card play', () => {
    const state = unwrap(declareTrump(newSeededMatch(55), 0, 'hearts'));
    const result = playCard(state, 0, getLegalMoves(state, 0)[0].id);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.events[0]).toMatchObject({ type: 'cardPlayed', player: 0 });
    expect(result.value.version).toBe(state.version + 1);
  });

  it('emits trick and round events in order', () => {
    let state = unwrap(declareTrump(newSeededMatch(56), 0, 'clubs'));
    const types: string[] = [];
    let guard = 0;
    while (state.phase === 'playing' && guard++ < 60) {
      const seat = state.turn as PlayerIndex;
      const result = playCard(state, seat, getLegalMoves(state, seat)[0].id);
      if (!result.ok) throw new Error(result.error.code);
      types.push(...result.events.map((e) => e.type));
      state = result.value;
    }
    expect(types.filter((t) => t === 'cardPlayed')).toHaveLength(state.completedTricks.length * 4);
    expect(types.filter((t) => t === 'trickCompleted')).toHaveLength(state.completedTricks.length);
    expect(types.filter((t) => t === 'roundCompleted')).toHaveLength(1);
  });
});

describe('autonomous legal play', () => {
  it('completes 40 full matches with legal moves only and no invariant violations', () => {
    for (let seed = 0; seed < 40; seed += 1) {
      const { state, actions } = playMatchRandomly(seed, { targetScore: 7 });
      expect(state.phase, `seed ${seed}`).toBe('matchOver');
      expect(actions).toBeGreaterThan(0);
      expect(() => assertInvariants(state)).not.toThrow();
    }
  });
});
