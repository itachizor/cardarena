import { expect, it } from 'vitest';
import { makeCard } from '@cardarena/rules-engine';
import { getGame, type GameAction } from '../src/index.js';

const player = { id: 'solo', name: 'Solo', seat: 0, isBot: false };
const card = makeCard;

it.each(['aces-up', 'accordion', 'monte-carlo', 'golf-solitaire'])(
  '%s reaches a win or a loss in a finite seeded run',
  (id) => {
    const game = getGame(id);
    for (const seed of [1, 42, 887]) {
      let state = game.create({ players: [player], seed });
      for (let step = 0; step < 300 && !game.outcome(state); step += 1) {
        const action = game.ai(state, 0, 'medium', () => 0.5)!;
        expect(game.legalActions(state, 0)).toContainEqual(action);
        const result = game.act(state, 0, action);
        if (!result.ok) throw new Error(result.error.message);
        state = result.value;
      }
      expect(game.outcome(state)).not.toBeNull();
      expect(game.view(state, 0).phase).toBe('matchOver');
    }
  },
);

it('enforces different move rules for the four patience layouts', () => {
  const options = { players: [player], seed: 1 };
  const check = (id: string, fixture: object, legal: GameAction, illegal: GameAction) => {
    const game = getGame(id);
    const state = { ...game.create(options), ...fixture };
    expect(game.legalActions(state, 0)).toContainEqual(legal);
    expect(game.act(state, 0, illegal).ok).toBe(false);
  };
  check('aces-up', { piles: [[card('hearts','3')], [card('hearts','A')], [], []] },
    { type: 'takeCard', from: 0 }, { type: 'takeCard', from: 1 });
  check('accordion', { piles: Array.from({ length: 4 }, () => [card('hearts','A')]) },
    { type: 'movePile', from: 3, to: 0 }, { type: 'movePile', from: 3, to: 1 });
  check('monte-carlo', { piles: Array.from({ length: 7 }, () => [card('hearts','A')]) },
    { type: 'removePair', from: 0, to: 6 }, { type: 'removePair', from: 0, to: 4 });
  check('golf-solitaire', { piles: [[card('hearts','K')], [card('clubs','6')]], waste: card('clubs','A') },
    { type: 'takeCard', from: 0 }, { type: 'takeCard', from: 1 });
});
