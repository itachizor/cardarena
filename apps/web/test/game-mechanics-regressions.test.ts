import { MultiOfflineSession } from '../src/features/arena/offline-runner.js';
// @vitest-environment jsdom
import { expect, it } from 'vitest';
import { createDeck, makeCard } from '@cardarena/rules-engine';
import { pinochleGame, solitaireGame } from '@cardarena/games';
import { loadOfflineStats } from '../src/core/settings.js';
import { ArenaTableRenderer } from '../src/features/arena/game-tables.js';

const players = Array.from({ length: 2 }, (_, seat) => ({
  id: 'p' + seat, name: 'P' + seat, seat, isBot: seat !== 0,
}));

it('only moves the selected Solitaire card to its matching foundation', () => {
  const initial = solitaireGame.create({ players: players.slice(0, 1), seed: 1 });
  let state = { ...initial, waste: [makeCard('hearts', 'A')] as typeof initial.waste };
  const host = document.createElement('div');
  const renderer = new ArenaTableRenderer(host, {
    onAction: (action) => {
      const result = solitaireGame.act(state, 0, action);
      expect(result.ok).toBe(true);
      if (result.ok) {
        state = result.value;
        renderer.render(solitaireGame.view(state, 0));
      }
    },
    onLeave: () => undefined,
  });
  const click = (id: string) => host.querySelector<HTMLElement>('[data-testid="' + id + '"]')!.click();
  try {
    renderer.render(solitaireGame.view(state, 0));
    click('solitaire-waste-top');
    click('solitaire-foundation-spades');
    expect(state.foundations.hearts).toHaveLength(0);
    click('solitaire-foundation-hearts');
    expect(state.foundations.hearts).toHaveLength(1);
    state = { ...initial, waste: [makeCard('hearts', 'A')] };
    renderer.render(solitaireGame.view(state, 0));
    click('solitaire-waste-top');
    click('solitaire-waste-top');
    expect(state.waste).toHaveLength(0);
    expect(host.querySelector('[data-testid=solitaire-waste-top]')).toBeNull();
  } finally {
    renderer.destroy();
  }
});

it('suggests a Solitaire tableau move when stock, waste and foundation moves are unavailable', () => {
  const initial = solitaireGame.create({ players: players.slice(0, 1), seed: 1 });
  const state = {
    ...initial, stock: [], waste: [],
    tableau: [
      { hidden: [], visible: [makeCard('hearts', 'Q')] },
      { hidden: [], visible: [makeCard('spades', 'K')] },
    ],
  };
  expect(solitaireGame.ai(state, 0, 'hard', () => 0.5))
    .toEqual({ type: 'tableauToTableau', fromCol: 0, startIndex: 0, toCol: 1 });
});

it('awards Pinochle to the higher scorer and gives a successful bidder only the tie', () => {
  const initial = pinochleGame.create({ players, seed: 1, targetScore: 300 });
  const settled = {
    ...initial, phase: 'matchOver' as const, bidWinner: 0, highBid: 200,
    tricksWon: [5, 5], meldScores: [100, 0], trickPoints: [120, 130],
  };
  expect(pinochleGame.outcome({ ...settled, scores: [310, 350] })?.winners).toEqual([1]);
  expect(pinochleGame.outcome({ ...settled, scores: [350, 350] })?.winners).toEqual([0]);
});

it('automatically finishes a Klondike deal when drawing cannot expose any playable card', () => {
  const session = new MultiOfflineSession({ gameId: 'solitaire', seed: 1 });
  const state = session.getRawState() as ReturnType<typeof solitaireGame.create>;
  const blocked = { ...state, stock: [makeCard('hearts', 'Q')], waste: [], tableau: [{ hidden: [], visible: [] }] };
  const restored = MultiOfflineSession.fromPersisted({
    schemaVersion: 2, userId: null, sessionId: 'blocked-test', gameId: 'solitaire',
    playerCount: 1, difficulty: 'hard', aiSeed: 1, updatedAt: Date.now(),
    resultRecorded: false, serializedState: blocked,
  }, blocked);
  const stop = restored.subscribe((view) => {
    expect(view.phase).toBe('matchOver');
    expect(view.outcome?.winners).toEqual([]);
  });
  stop();
  restored.dispose();
  session.dispose();
});

it('highlights legal Solitaire destinations and disables unavailable empty columns', () => {
  const initial = solitaireGame.create({ players: players.slice(0, 1), seed: 1 });
  const state = {
    ...initial,
    waste: [makeCard('hearts', 'Q')],
    tableau: [
      { hidden: [], visible: [] },
      { hidden: [], visible: [makeCard('spades', 'K')] },
    ],
  };
  const host = document.createElement('div');
  const actions: string[] = [];
  const renderer = new ArenaTableRenderer(host, {
    onAction: (action) => actions.push(action.type),
    onLeave: () => undefined,
  });
  try {
    renderer.render(solitaireGame.view(state, 0));
    host.querySelector<HTMLElement>('[data-testid="solitaire-waste-top"]')!.click();
    const empty = host.querySelector<HTMLButtonElement>('[data-testid="sol-col-0"] button')!;
    expect(empty.disabled).toBe(true);
    empty.click();
    expect(actions).toEqual([]);
    expect(host.querySelector('[data-testid="sol-col-1"]')?.classList.contains('sol-col--target')).toBe(true);
  } finally {
    renderer.destroy();
  }
});

it('records a patience deal that starts finished only once', () => {
  const gamesBefore = loadOfflineStats().byGame?.['simple-pairs']?.matches ?? 0;
  const session = new MultiOfflineSession({ gameId: 'simple-pairs', seed: 7 });
  const first = session.subscribe((view) => expect(view.phase).toBe('matchOver'));
  const second = session.subscribe(() => {});
  expect(loadOfflineStats().byGame?.['simple-pairs']?.matches).toBe(gamesBefore + 1);
  first();
  second();
  session.dispose();
});

it('disables the recycle control when neither pile contains a card', () => {
  const state = solitaireGame.create({ players: players.slice(0, 1), seed: 1 });
  const host = document.createElement('div');
  const renderer = new ArenaTableRenderer(host, { onLeave: () => {}, onAction: () => {} });
  renderer.render(solitaireGame.view({ ...state, stock: [], waste: [] }, 0));
  const recycle = host.querySelector<HTMLButtonElement>('[data-testid="solitaire-recycle"]');
  expect(recycle?.disabled).toBe(true);
  renderer.destroy();
});

it('replaces a recorded Solitaire loss with the win after reopening the same deal', () => {
  const before = loadOfflineStats().byGame?.solitaire ?? { matches: 0, wins: 0 };
  const initial = solitaireGame.create({ players: players.slice(0, 1), seed: 8 });
  const king = makeCard('clubs', 'K');
  const deck = createDeck();
  const foundations = { ...initial.foundations };
  for (const suit of ['hearts', 'spades', 'clubs', 'diamonds'] as const) {
    foundations[suit] = deck.filter((card) => card.suit === suit && card.id !== king.id)
      .sort((a, b) => (a.rank === 'A' ? 1 : a.value) - (b.rank === 'A' ? 1 : b.value));
  }
  const position = {
    ...initial, stock: [], waste: [], foundations, moves: 12,
    tableau: [{ hidden: [], visible: [king] }],
  };
  const state = { ...position, history: [position] };
  const session = MultiOfflineSession.fromPersisted({
    schemaVersion: 2, userId: null, sessionId: 'undo-result-test', gameId: 'solitaire',
    playerCount: 1, difficulty: 'hard', aiSeed: 1, updatedAt: Date.now(),
    resultRecorded: false, serializedState: state,
  }, state);
  const stop = session.subscribe(() => {});
  try {
    expect(session.act({ type: 'pass' }).ok).toBe(true);
    expect(session.act({ type: 'undo' }).ok).toBe(true);
    expect(session.act({ type: 'tableauToFoundation', fromCol: 0, suit: 'clubs' }).ok).toBe(true);
    expect(loadOfflineStats().byGame?.solitaire).toEqual({ matches: before.matches + 1, wins: before.wins + 1 });
  } finally { stop(); session.dispose(); }
});

it('requires confirmation before changing Solitaire draw mode mid-deal', async () => {
  const initial = solitaireGame.create({ players: players.slice(0, 1), seed: 8 });
  const host = document.createElement('div');
  const modal = document.createElement('div');
  modal.id = 'modal-host';
  document.body.append(host, modal);
  const actions: string[] = [];
  const renderer = new ArenaTableRenderer(host, { onLeave: () => {}, onAction: (action) => actions.push(action.type) });
  const click = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`)!.click();
  try {
    renderer.render(solitaireGame.view({ ...initial, moves: 1 }, 0));
    click('solitaire-draw-mode');
    click('modal-cancel');
    await Promise.resolve();
    expect(actions).toEqual([]);
    click('solitaire-draw-mode');
    click('modal-confirm');
    await Promise.resolve();
    expect(actions).toEqual(['setDrawCount']);
  } finally { renderer.destroy(); host.remove(); modal.remove(); }
});
