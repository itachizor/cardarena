import { describe, expect, it } from 'vitest';
import {
  createMatch,
  createDeck,
  declareTrump,
  getLegalMoves,
  mulberry32,
  projectFor,
  type PlayerIndex,
} from '@cardarena/rules-engine';
import {
  allGames,
  applyOrThrow,
  type BaseView,
  type Difficulty,
  type GameDefinition,
  type PlayerSpec,
} from '@cardarena/games';
import { chooseCard, chooseCardId, chooseTrump, legalCards, unseenCards } from '../src/index.js';
import { playAiMatch } from './harness.js';
import { TEST_PLAYERS } from '../../rules-engine/test/helpers.js';

function makeGenericPlayers(count: number): PlayerSpec[] {
  return Array.from({ length: count }, (_, seat) => ({
    id: `ai_p_${seat}`,
    name: `Bot ${seat + 1}`,
    seat,
    isBot: true,
  }));
}

function simulateGenericAiMatch(
  game: GameDefinition<unknown, BaseView>,
  initialState: unknown,
  playerCount: number,
  difficulty: Difficulty,
  maxSteps = 4000,
  seed = 303,
): { state: { phase: string }; steps: number } {
  const rng = mulberry32(seed);
  let state = initialState;
  let steps = 0;
  while ((state as { phase: string }).phase !== 'matchOver' && steps < maxSteps) {
    steps += 1;
    const activeSeat =
      Array.from({ length: playerCount }, (_, s) => s).find(
        (s) => game.legalActions(state, s).length > 0,
      ) ?? 0;
    const action = game.ai(state, activeSeat, difficulty, rng);
    if (!action) break;
    state = applyOrThrow(game, state, activeSeat, action);
  }
  return { state: state as { phase: string }, steps };
}

function viewFor(seed: number, seat: PlayerIndex = 0, trump: 'hearts' | 'spades' = 'hearts') {
  const declared = declareTrump(
    createMatch({ players: TEST_PLAYERS, startingHakem: 0, seed }),
    0,
    trump,
  );
  if (!declared.ok) throw new Error(declared.error.code);
  return projectFor(declared.value, seat);
}

describe('AI contract', () => {
  it('refuses to declare trump when not the hakem', () => {
    const state = createMatch({ players: TEST_PLAYERS, startingHakem: 0, seed: 8 });
    expect(() => chooseTrump(projectFor(state, 1), 'medium')).toThrow(/hakem/);
    expect(chooseTrump(projectFor(state, 0), 'medium')).toMatch(/spades|hearts|diamonds|clubs/);
  });

  it('refuses to act out of turn', () => {
    const view = viewFor(3, 1);
    expect(() => chooseCard(view, 'medium')).toThrow(/out of turn/);
    expect(chooseCardId(view, 'medium', Math.random)).toBeNull();
  });

  it('only ever returns legal cards across many random positions', () => {
    const rng = mulberry32(77);
    let evaluated = 0;
    for (let seed = 0; seed < 30; seed += 1) {
      const state = (() => {
        const declared = declareTrump(
          createMatch({ players: TEST_PLAYERS, startingHakem: 0, seed }),
          0,
          'clubs',
        );
        if (!declared.ok) throw new Error(declared.error.code);
        return declared.value;
      })();
      const view = projectFor(state, state.turn as PlayerIndex);
      const legalIds = new Set(getLegalMoves(state, view.you).map((c) => c.id));
      for (const difficulty of ['easy', 'medium', 'hard'] as const) {
        for (let i = 0; i < 12; i += 1) {
          const decision = chooseCard(view, difficulty, rng);
          expect(legalIds.has(decision.card.id)).toBe(true);
          evaluated += 1;
        }
      }
    }
    expect(evaluated).toBeGreaterThan(900);
  });

  it('does not mutate the view', () => {
    const view = viewFor(12);
    const snapshot = JSON.stringify(view);
    const frozen = Object.freeze(view);
    chooseCard(frozen, 'hard', mulberry32(1));
    expect(JSON.stringify(view)).toBe(snapshot);
  });

  it('cannot see hidden cards: unseen() only returns cards it is entitled to know are hidden', () => {
    const view = viewFor(21);
    const unseen = unseenCards(view);
    expect(unseen).toHaveLength(52 - 13);
    const own = new Set(view.hand.map((c) => c.id));
    expect(unseen.some((c) => own.has(c.id))).toBe(false);
    expect(unseen.some((c) => view.trick.some((p) => p.card.id === c.id))).toBe(false);
  });

  it('legalCards matches the engine legal move list', () => {
    for (let seed = 0; seed < 10; seed += 1) {
      const view = viewFor(seed);
      expect(legalCards(view).map((c) => c.id).sort()).toEqual([...view.legalCardIds].sort());
    }
  });

  it('is deterministic for a fixed seed and rng', () => {
    const run = () => {
      const rng = mulberry32(5);
      const result = playAiMatch({
        seed: 900,
        difficulties: ['medium', 'medium', 'medium', 'medium'],
      });
      return { scores: result.state.scores, decisions: result.decisions, rng: rng() };
    };
    const a = run();
    const b = run();
    expect(a.scores).toEqual(b.scores);
    expect(a.decisions).toBe(b.decisions);
  });
});

describe('AI match simulation', () => {
  it('completes matches at every difficulty without illegal moves', () => {
    for (const difficulty of ['easy', 'medium', 'hard'] as const) {
      for (let seed = 1; seed <= 8; seed += 1) {
        const result = playAiMatch({
          seed: seed * 31 + difficulty.length,
          difficulties: [difficulty, difficulty, difficulty, difficulty],
        });
        expect(result.completed, `${difficulty} seed ${seed}`).toBe(true);
        expect(result.illegalMoves).toBe(0);
        expect(result.rejected).toEqual([]);
        expect(result.decisions).toBeGreaterThan(100);
        expect(Math.max(...result.state.scores)).toBeGreaterThanOrEqual(7);
      }
    }
  });

  it('mixed-difficulty tables complete without illegal moves', () => {
    for (let seed = 1; seed <= 10; seed += 1) {
      const result = playAiMatch({
        seed,
        difficulties: ['easy', 'medium', 'hard', 'medium'],
      });
      expect(result.completed).toBe(true);
      expect(result.illegalMoves).toBe(0);
    }
  });
});

describe('AI strength (measured, not claimed)', () => {
  it('medium beats easy over a batch of matches', () => {
    const matches = 120;
    let mediumWins = 0;
    let easyWins = 0;
    for (let seed = 1; seed <= matches; seed += 1) {
      const result = playAiMatch({
        seed: seed * 97,
        difficulties: ['medium', 'easy', 'medium', 'easy'],
      });
      expect(result.completed).toBe(true);
      const winner = result.state.result?.winnerTeam;
      if (winner === 0) mediumWins += 1;
      else if (winner === 1) easyWins += 1;
    }
    const share = mediumWins / (mediumWins + easyWins);
    // Recorded in docs/testing.md; update only with new measurements.
    expect(share).toBeGreaterThan(0.55);
  });

  it('hard is not weaker than medium in head-to-head batches', () => {
    const matches = 100;
    let hardWins = 0;
    for (let seed = 1; seed <= matches; seed += 1) {
      const result = playAiMatch({
        seed: seed * 131 + 7,
        difficulties: ['hard', 'medium', 'hard', 'medium'],
      });
      if (result.state.result?.winnerTeam === 0) hardWins += 1;
    }
    const share = hardWins / matches;
    expect(share).toBeGreaterThanOrEqual(0.45);
  });
});

describe('AI resources', () => {
  it('uses the canonical 52-card deck from the shared package', () => {
    expect(createDeck()).toHaveLength(52);
  });
});

describe('All 40 games AI contract & complete-match simulations', () => {
  it('computes AI decisions strictly through view(state, seat) without reading private state properties directly across all 40 games', () => {
    for (const game of allGames()) {
      const players = makeGenericPlayers(game.meta.minPlayers);
      const state = game.create({ players, seed: 101 });
      const activeSeat =
        Array.from({ length: players.length }, (_, s) => s).find(
          (s) => game.legalActions(state, s).length > 0,
        ) ?? 0;

      // Wrap game with a proxy that only permits `this.view(rawState, seat)` to read `rawState`;
      // any direct property access on `guardedState` inside `ai()` throws immediately!
      let insideView = false;
      const guardedState = new Proxy(state as object, {
        get(target, prop, receiver) {
          if (!insideView) {
            throw new Error(
              `Game "${game.meta.id}" AI accessed raw state.${String(prop)} directly instead of using view()`,
            );
          }
          return Reflect.get(target, prop, receiver);
        },
      });
      const wrappedGame = {
        ...game,
        view(s: unknown, seat: number) {
          insideView = true;
          try {
            return game.view(s as never, seat);
          } finally {
            insideView = false;
          }
        },
      };

      for (const difficulty of ['easy', 'medium', 'hard'] as const) {
        const action = wrappedGame.ai(guardedState as never, activeSeat, difficulty, mulberry32(7));
        expect(action, `${game.meta.id} (${difficulty})`).not.toBeNull();
        const applied = game.act(state, activeSeat, action!);
        expect(applied.ok, `${game.meta.id} (${difficulty}) legal move`).toBe(true);
      }

      // Out-of-bounds seat must return null cleanly
      expect(game.ai(state, 99, 'hard', mulberry32(7))).toBeNull();
    }
  });

  it('produces deterministic AI decisions and completes full matches across all registered games without illegal moves or infinite loops', () => {
    for (const game of allGames()) {
      const players = makeGenericPlayers(game.meta.minPlayers);
      const s1 = game.create({ players, seed: 303 });
      const s2 = game.create({ players, seed: 303 });
      const activeSeat =
        Array.from({ length: players.length }, (_, s) => s).find(
          (s) => game.legalActions(s1, s).length > 0,
        ) ?? 0;

      const d1 = game.ai(s1, activeSeat, 'hard', mulberry32(42));
      const d2 = game.ai(s2, activeSeat, 'hard', mulberry32(42));
      expect(d1, `${game.meta.id} determinism`).toEqual(d2);

      if (game.meta.id === 'solitaire') {
        // Solitaire is an open-ended patience game; verify 40 consecutive legal AI moves without error
        let cur = s1;
        const rng = mulberry32(303);
        for (let step = 0; step < 40; step += 1) {
          const act = game.ai(cur, 0, 'hard', rng);
          if (!act) break;
          const next = game.act(cur, 0, act);
          expect(next.ok).toBe(true);
          if (next.ok) cur = next.value;
        }
        continue;
      }

      const { state: finalState, steps } = simulateGenericAiMatch(
        game,
        s1,
        players.length,
        'hard',
        4000,
        303,
      );
      expect(finalState.phase, `${game.meta.id} completed in ${steps} steps`).toBe('matchOver');
      expect(game.outcome(finalState), `${game.meta.id} outcome`).not.toBeNull();
    }
  }, 60_000);
});

