import { bindBoardCardMoves } from '../shared/board-card-moves.js';
import { h } from '../../../core/dom.js';
import { n } from '../../../core/format.js';
import { renderCardBack, renderCardFace } from '../shared/card-renderer.js';
import { tr } from '../shared/i18n.js';
import type { GameRendererContext } from '../shared/renderer-context.js';
import type { GolfView } from '@cardarena/games';
import { scoreGolfGrid } from '@cardarena/games';

export function renderGolf(view: GolfView, context: GameRendererContext): HTMLElement {
  const slot = Math.min(Math.max(0, context.ui.selectedGolfSlot), Math.max(0, view.hand.length - 1));
  const canKnock = view.legal.some((a) => a.type === 'knock');
  const col0Match = view.hand[0] && view.hand[1] && view.hand[0].rank === view.hand[1].rank;
  const col1Match = view.hand[2] && view.hand[3] && view.hand[2].rank === view.hand[3].rank;

  const strip = h('div', { class: 'arena-strip', attrs: { 'data-testid': 'golf-strip' } }, [
    h('span', {
      class: 'arena-pill',
      text: `${tr('Your 2×2 Grid Score', 'امتیاز جدول ۲×۲ شما')}: ${n(scoreGolfGrid(view.hand))} ${tr('pts (lowest wins)', 'امتیاز (کمترین برنده است)')}`,
    }),
    h('span', {
      class: 'arena-pill',
      text: `${tr('Stock', 'دسته')}: ${n(view.stockCount)} · K=0, 2=−2, Pair Column=0`,
    }),
  ]);

  const gridCols = [0, 1].map((colIdx) => {
    const topIdx = colIdx * 2;
    const botIdx = colIdx * 2 + 1;
    const isColMatched = colIdx === 0 ? col0Match : col1Match;
    return h(
      'div',
      { class: 'arena-pile stack', attrs: { 'data-testid': `golf-col-${colIdx}` } },
      [
        h('span', {
          class: 'arena-pile__label',
          text: `${tr('Column', 'ستون')} ${n(colIdx + 1)}${isColMatched ? ` ★ ${tr('0 pts!', '۰ امتیاز!')}` : ''}`,
        }),
        ...[topIdx, botIdx].map((idx) => {
          const c = view.hand[idx];
          if (!c) return null;
          return renderCardFace(c, {
            selected: idx === slot,
            legal: view.canAct,
            badge: `#${idx + 1}`,
            testId: `golf-slot-${idx}`,
            onClick: () => {
              context.ui.selectedGolfSlot = idx;
              context.render(view);
            },
          });
        }),
      ],
    );
  });

  const center = h(
    'div',
    { class: 'arena-piles', attrs: { 'data-testid': 'golf-grid', 'data-drop-zone': 'table-center' } },
    [
      h('div', { class: 'arena-pile' }, [
        h('span', { class: 'arena-pile__label', text: `${tr('Stock', 'دسته')} (${n(view.stockCount)})` }),
        renderCardBack(
          String(view.stockCount),
          view.canAct
            ? () => context.callbacks.onAction({ type: 'swap', slotIndex: slot, source: 'stock' })
            : undefined,
        ),
      ]),
      h('div', { class: 'arena-pile' }, [
        h('span', { class: 'arena-pile__label', text: tr('Discard Top', 'کارت رو') }),
        view.discardTop
          ? renderCardFace(view.discardTop, {
              legal: view.canAct,
              testId: `trick-card-${view.discardTop.id}`,
              onClick: view.canAct
                ? () => context.callbacks.onAction({ type: 'swap', slotIndex: slot, source: 'discard' })
                : undefined,
            })
          : h('div', { class: 'arena-empty-slot', text: '—' }),
      ]),
      ...gridCols,
    ],
  );

  const swapDiscardAct = view.legal.find(
    (a) => a.type === 'swap' && a.slotIndex === slot && a.source === 'discard',
  );
  const swapStockAct = view.legal.find(
    (a) => a.type === 'swap' && a.slotIndex === slot && a.source === 'stock',
  );

  const controls = h('div', { class: 'arena-controls', attrs: { 'data-testid': 'golf-controls' } }, [
    view.canAct && swapDiscardAct
      ? h(
          'button',
          {
            class: 'btn btn--primary btn--sm',
            attrs: { type: 'button', 'data-testid': `golf-swap-discard-${slot}` },
            on: { click: () => context.callbacks.onAction(swapDiscardAct) },
          },
          [tr(`Swap Slot #${n(slot + 1)} with Discard`, `تعویض خانه #${n(slot + 1)} با کارت رو`)],
        )
      : null,
    view.canAct && swapStockAct
      ? h(
          'button',
          {
            class: 'btn btn--ghost btn--sm',
            attrs: { type: 'button', 'data-testid': `golf-swap-stock-${slot}` },
            on: { click: () => context.callbacks.onAction(swapStockAct) },
          },
          [tr(`Swap Slot #${n(slot + 1)} with Stock`, `تعویض خانه #${n(slot + 1)} با دسته`)],
        )
      : null,
    view.canAct && canKnock
      ? h(
          'button',
          {
            class: 'btn btn--primary btn--sm',
            attrs: { type: 'button', 'data-testid': 'golf-knock-btn' },
            on: { click: () => context.callbacks.onAction({ type: 'knock' }) },
          },
          [tr('Knock! (Final Round)', 'اعلام ناک! (دور پایانی)')],
        )
      : null,
  ]);

  const board = h('div', { class: 'arena-board' }, [strip, center, controls]);
  const discard = center.querySelector<HTMLElement>('[data-testid^="trick-card-"]');
  const slots = Array.from(center.querySelectorAll<HTMLElement>('[data-testid^="golf-slot-"]'));
  if (discard) {
    bindBoardCardMoves(board, context, [discard, ...slots], function* (card) {
      for (const move of view.legal) {
        if (move.type !== 'swap' || move.source !== 'discard') continue;
        const target = slots[Number(move.slotIndex)];
        if (target && card === discard) yield [target, move] as const;
        if (target && card === target) yield [discard, move] as const;
      }
    }, () => {});
  }
  return board;
}
