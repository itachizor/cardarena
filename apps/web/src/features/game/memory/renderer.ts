import { bindBoardCardMoves } from '../shared/board-card-moves.js';
import { h } from '../../../core/dom.js';
import { n } from '../../../core/format.js';
import { renderCardBack, renderCardFace } from '../shared/card-renderer.js';
import { tr } from '../shared/i18n.js';
import type { GameRendererContext } from '../shared/renderer-context.js';
import type { MemoryView } from '@cardarena/games';
import { suitSymbol } from '@cardarena/games';

export function renderMemory(view: MemoryView, context: GameRendererContext): HTMLElement {
  const activeSet = new Set(view.activeSlots);

  const strip = h('div', { class: 'arena-strip', attrs: { 'data-testid': 'memory-strip' } }, [
    h('span', {
      class: 'arena-pill',
      text: `${tr('Pairs Remaining', 'جفت‌های باقی‌مانده')}: ${n(view.activeSlots.length / 2)} / ${n(8)}`,
    }),
    ...view.seats.map((s) =>
      h('span', {
        class: 'arena-pill',
        text: `${s.name}: ${n(view.scores[s.seat] ?? 0)} ${tr('pairs', 'جفت')}`,
      }),
    ),
  ]);

  const lastAttemptBanner = view.lastAttempt
    ? h('div', { class: 'arena-callout', attrs: { 'data-testid': 'memory-last-attempt' } }, [
        h('span', {
          text: view.lastAttempt.matched
            ? tr(
                `${view.seats[view.lastAttempt.seat]?.name ?? ''} matched ${view.lastAttempt.cards[0].rank}s (#${view.lastAttempt.indices[0] + 1} & #${view.lastAttempt.indices[1] + 1})!`,
                `${view.seats[view.lastAttempt.seat]?.name ?? ''} جفت ${view.lastAttempt.cards[0].rank} را در خانه‌های #${n(view.lastAttempt.indices[0] + 1)} و #${n(view.lastAttempt.indices[1] + 1)} پیدا کرد!`,
              )
            : tr(
                `Flipped #${view.lastAttempt.indices[0] + 1} (${view.lastAttempt.cards[0].rank}${suitSymbol(view.lastAttempt.cards[0].suit)}) & #${view.lastAttempt.indices[1] + 1} (${view.lastAttempt.cards[1].rank}${suitSymbol(view.lastAttempt.cards[1].suit)}) — No Match`,
                `خانه #${n(view.lastAttempt.indices[0] + 1)} (${view.lastAttempt.cards[0].rank}) و #${n(view.lastAttempt.indices[1] + 1)} (${view.lastAttempt.cards[1].rank}) رو شد — جفت نبودند`,
              ),
        }),
      ])
    : null;

  const grid = h(
    'div',
    {
      class: 'arena-pool__cards',
      style: {
        display: 'grid',
        gridTemplateColumns: 'repeat(4, minmax(60px, 78px))',
        gap: '10px',
        justifyContent: 'center',
      },
      attrs: { 'data-testid': 'memory-grid', 'data-drop-zone': 'table-center' },
    },
    Array.from({ length: view.slotCount }, (_, idx) => {
      if (!activeSet.has(idx)) {
        return h('div', {
          class: 'arena-empty-slot',
          attrs: { 'data-testid': `memory-cleared-${idx}` },
          text: '✓',
        });
      }
      if (idx === view.firstFlipIndex && view.firstFlipCard) {
        return renderCardFace(view.firstFlipCard, {
          selected: true,
          compact: true,
          testId: `memory-flipped-${idx}`,
        });
      }
      const canFlip = view.canAct && view.legal.some((a) => a.type === 'swap' && a.slotIndex === idx);
      const slotBtn = renderCardBack(
        `#${idx + 1}`,
        canFlip ? () => context.callbacks.onAction({ type: 'swap', slotIndex: idx }) : undefined,
      );
      slotBtn.setAttribute('data-testid', `memory-slot-${idx}`);
      return slotBtn;
    }),
  );

  const board = h('div', { class: 'arena-board' }, [strip, lastAttemptBanner, grid]);
  const first = grid.querySelector<HTMLElement>('[data-testid^="memory-flipped-"]');
  if (first) {
    bindBoardCardMoves(board, context, [first], function* () {
      for (const action of view.legal) {
        if (action.type !== 'swap') continue;
        const slot = grid.children[Number(action.slotIndex)];
        if (slot instanceof HTMLElement) yield [slot, action] as const;
      }
    }, () => {});
  }
  return board;
}
