import { expect, it } from 'vitest';
import { makeCard } from '@cardarena/rules-engine';
import { getGame, isTriPeaksSlotExposed, solitaireGame, type GameAction } from '../src/index.js';

const player = { id: 'solo', name: 'Solo', seat: 0, isBot: false };
const card = makeCard;

it.each(['aces-up', 'accordion', 'monte-carlo', 'golf-solitaire', 'simple-pairs', 'block-ten', 'take-fourteen', 'doublets', 'the-wish', 'nestor'])(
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

it('refills Simple Pairs but leaves empty Take Fourteen columns empty', () => {
  const options = { players: [player], seed: 42 };
  const simple = getGame('simple-pairs');
  const sample = simple.create(options);
  const result = simple.act({ ...sample, piles: [[card('clubs', '2')], [card('spades', '2')]] },
    0, { type: 'removePair', from: 0, to: 1 });
  if (!result.ok) throw new Error(result.error.message);
  expect(result.value.piles).toEqual([[sample.stock[0]], [sample.stock[1]]]);
  const fourteen = getGame('take-fourteen');
  const deal = fourteen.create(options);
  expect(deal.piles.map((pile: unknown[]) => pile.length)).toEqual([5,5,5,5,4,4,4,4,4,4,4,4]);
  const clear = fourteen.act({ ...deal, piles: [[card('clubs', 'A')], [card('spades', 'K')]] },
    0, { type: 'removePair', from: 0, to: 1 });
  if (!clear.ok) throw new Error(clear.error.message);
  expect(clear.value.piles).toEqual([[], []]);
  expect(clear.value.phase).toBe('matchOver');
});

it('deals a stripped Wish pack and never repeats a rank within a Nestor stack', () => {
  const options = { players: [player], seed: 42 };
  const wish = getGame('the-wish').create(options);
  expect(wish.piles).toHaveLength(8);
  expect(wish.piles.flat().map((card: { value: number }) => card.value).every((rank: number) => rank >= 7)).toBe(true);
  const nestor = getGame('nestor').create(options);
  for (const pile of nestor.piles.slice(0,8)) {
    expect(pile).toHaveLength(6);
    expect(new Set(pile.map((card: { rank: string }) => card.rank)).size).toBe(6);
  }
  expect(nestor.piles.slice(8).map((pile: unknown[]) => pile.length)).toEqual([1,1,1,1]);
});

it.each(['solitaire', 'freecell', 'spider-solitaire', 'pyramid', 'tripeaks'])(
  '%s never awards a victory for an unfinished layout',
  (id) => {
    const game = getGame(id);
    const initial = game.create({ players: [player], seed: 123 });
    expect(game.outcome({ ...initial, phase: 'matchOver' })?.winners).toEqual([]);
    if (['solitaire', 'freecell', 'spider-solitaire'].includes(id)) {
      expect(game.legalActions(initial, 0)).toContainEqual({ type: 'pass' });
      const end = game.act(initial, 0, { type: 'pass' });
      expect(end.ok).toBe(true);
      if (end.ok) expect(game.outcome(end.value)?.winners).toEqual([]);
    }
  },
);

it('only lets the player finish TriPeaks when there are no playable cards and stock is empty', () => {
  const game = getGame('tripeaks');
  const initial = game.create({ players: [player], seed: 1 });
  expect(game.act(initial, 0, { type: 'pass' }).ok).toBe(false);
  const peaks = Array.from({ length: 18 }, (_, index) => index === 17 ? card('clubs', '2') : null);
  const blocked = { ...initial, peaks, stock: [], waste: [card('spades', '7')] };
  expect(game.legalActions(blocked, 0)).toEqual([{ type: 'pass' }]);
  const end = game.act(blocked, 0, { type: 'pass' });
  if (!end.ok) throw new Error(end.error.message);
  expect(game.outcome(end.value)?.winners).toEqual([]);
});

it('identifies a blocked Klondike board without treating an emptying stock as progress', () => {
  const game = getGame('solitaire');
  const state = game.create({ players: [player], seed: 8 });
  const blocked = { ...state, tableau: [{ visible: [card('spades', '4')], hidden: [] }], stock: [card('hearts', '8')], waste: [] };
  expect(game.legalActions(blocked, 0).map((action: GameAction) => action.type)).toEqual(['restart', 'pass']);
  const withMoveAfterDraw = { ...blocked, stock: [card('hearts', '3')] };
  expect(game.legalActions(withMoveAfterDraw, 0)).toContainEqual({ type: 'draw' });
});

it('deals 28 TriPeaks cards and exposes a card only after clearing both covers', () => {
  const game = getGame('tripeaks');
  const state = game.create({ players: [player], seed: 14 });
  expect(state.peaks).toHaveLength(28);
  expect(state.stock).toHaveLength(23);
  expect(game.view(state, 0).exposedCards).toEqual(state.peaks.slice(18));
  const layout = [...state.peaks];
  layout[18] = null;
  expect(isTriPeaksSlotExposed(layout, 9)).toBe(false);
  layout[19] = null;
  expect(isTriPeaksSlotExposed(layout, 9)).toBe(true);
  expect(isTriPeaksSlotExposed(layout, 10)).toBe(false);
});

it('stops suggesting reversible stock and tableau cycles in Klondike seed 54', () => {
  let state = solitaireGame.create({ players: [player], seed: 54 });
  for (let step = 0; step < 150; step += 1) {
    const hint = solitaireGame.ai(state, 0, 'hard', () => 0.5);
    if (!hint) {
      expect(state.version).toBeGreaterThan(1);
      return;
    }
    const result = solitaireGame.act(state, 0, hint);
    if (!result.ok) throw new Error(result.error.message);
    state = result.value;
  }
  throw new Error('Hints did not settle');
});
