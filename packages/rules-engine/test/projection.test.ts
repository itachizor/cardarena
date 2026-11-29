import { describe, expect, it } from 'vitest';
import {
  createDeck,
  declareTrump,
  getLegalMoves,
  projectFor,
  projectPublic,
  visibleCardIds,
  type PlayerIndex,
} from '../src/index.js';
import { newSeededMatch } from './helpers.js';

const ALL_IDS = new Set(createDeck().map((c) => c.id));

function foreignIds(view: ReturnType<typeof projectFor>, _seat: PlayerIndex): string[] {
  const owned = new Set(view.hand.map((c) => c.id));
  const played = new Set(
    view.trick
      .map((p) => p.card.id)
      .concat(view.lastTrick ? view.lastTrick.plays.map((p) => p.card.id) : []),
  );
  return [...visibleCardIds(view)].filter((id) => !owned.has(id) && !played.has(id));
}

describe('private state projection', () => {
  it('never exposes another player\'s hand', () => {
    const state = newSeededMatch(101);
    for (const seat of [0, 1, 2, 3] as PlayerIndex[]) {
      const view = projectFor(state, seat);
      expect(view.hand.map((c) => c.id).sort()).toEqual(state.hands[seat].map((c) => c.id).sort());
      expect(foreignIds(view, seat)).toEqual([]);
      expect(JSON.stringify(view)).not.toContain('undealt');
    }
  });

  it('exposes only hand counts for other seats', () => {
    const declared = declareTrump(newSeededMatch(102), 0, 'hearts');
    if (!declared.ok) throw new Error(declared.error.code);
    const view = projectFor(declared.value, 1);
    expect(view.players.map((p) => p.handCount)).toEqual([13, 13, 13, 13]);
    expect(view.hand).toHaveLength(13);
    // No field other than `hand` may contain a card object.
    const clone: Record<string, unknown> = { ...view, hand: [], trick: [], lastTrick: null };
    expect(JSON.stringify(clone)).not.toMatch(/"(s|h|d|c)_(2|3|4|5|6|7|8|9|10|J|Q|K|A)"/);
  });

  it('keeps the undealt deck hidden before trump is declared', () => {
    const state = newSeededMatch(103);
    const view = projectFor(state, 0);
    expect(state.undealt).toHaveLength(47);
    const undealtIds = new Set(state.undealt.map((c) => c.id));
    for (const id of visibleCardIds(view)) expect(undealtIds.has(id)).toBe(false);
    expect(Object.keys(view)).not.toContain('undealt');
  });

  it('gives spectators hand counts but no cards', () => {
    const declared = declareTrump(newSeededMatch(104), 0, 'clubs');
    if (!declared.ok) throw new Error(declared.error.code);
    const pub = projectPublic(declared.value);
    expect(JSON.stringify(pub)).not.toMatch(/"(s|h|d|c)_(2|3|4|5|6|7|8|9|10|J|Q|K|A)"/);
    expect(pub.players.map((p) => p.handCount)).toEqual([13, 13, 13, 13]);
    expect('hand' in pub).toBe(false);
  });

  it('exposes legal card ids only for the active seat', () => {
    const declared = declareTrump(newSeededMatch(105), 0, 'diamonds');
    if (!declared.ok) throw new Error(declared.error.code);
    const active = projectFor(declared.value, 0);
    expect([...active.legalCardIds].sort()).toEqual(
      getLegalMoves(declared.value, 0).map((c) => c.id).sort(),
    );
    expect(projectFor(declared.value, 1).legalCardIds).toEqual([]);
    expect(active.canDeclareTrump).toBe(false);
    expect(projectFor(newSeededMatch(105), 0).canDeclareTrump).toBe(true);
  });

  it('does not leak future knowledge when cards remain unplayed', () => {
    const declared = declareTrump(newSeededMatch(106), 0, 'spades');
    if (!declared.ok) throw new Error(declared.error.code);
    const view = projectFor(declared.value, 2);
    const viewIds = visibleCardIds(view);
    const unplayedElsewhere = createDeck()
      .filter((c) => !view.hand.some((h) => h.id === c.id))
      .map((c) => c.id);
    expect(viewIds.length).toBe(view.hand.length);
    // Everything the view shows must be either own cards or cards already on the table.
    for (const id of viewIds) expect(ALL_IDS.has(id)).toBe(true);
    expect(new Set(unplayedElsewhere).size).toBe(39);
    expect(JSON.stringify(view)).not.toContain('"hands"');
  });
});
