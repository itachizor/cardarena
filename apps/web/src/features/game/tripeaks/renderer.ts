import { bindBoardCardMoves } from '../shared/board-card-moves.js';
import { h } from '../../../core/dom.js';
import { n } from '../../../core/format.js';
import { renderCardBack, renderCardFace } from '../shared/card-renderer.js';
import { tr } from '../shared/i18n.js';
import type { GameRendererContext } from '../shared/renderer-context.js';
import type { TriPeaksView } from '@cardarena/games';
import { isTriPeaksAdjacent, isTriPeaksSlotExposed } from '@cardarena/games';

export function renderTriPeaks(view: TriPeaksView, context: GameRendererContext): HTMLElement {
  const canDraw = view.legal.some((a) => a.type === 'drawStock');
  const canPass = view.legal.some((a) => a.type === 'pass');

  const strip = h('div', { class: 'arena-strip', attrs: { 'data-testid': 'tripeaks-strip' } }, [
    h('span', {
      class: 'arena-pill',
      text: `${tr('Score', 'امتیاز')}: ${n(view.scores[0])} · ${tr('Streak', 'زنجیره')}: ×${n(view.streak)}`,
    }),
    h('span', {
      class: 'arena-pill',
      text: `${tr('Peaks Left', 'کارت‌های قله')}: ${n(view.peaksRemaining)}/${n(18)} · ${tr('Stock', 'دسته')}: ${n(view.stockCount)}`,
    }),
  ]);

  const rowRanges: readonly [number, number][] = [
    [0, 3],
    [3, 9],
    [9, 18],
  ];

  const peakRows = rowRanges.map(([start, end], rowIdx) =>
    h(
      'div',
      {
        class: 'row',
        style: { gap: rowIdx === 0 ? '36px' : rowIdx === 1 ? '14px' : '6px', justifyContent: 'center' },
        attrs: { 'data-testid': `tripeaks-row-${rowIdx}` },
      },
      Array.from({ length: end - start }, (_, offset) => {
        const idx = start + offset;
        const card = view.peaks[idx] ?? null;
        if (!card) {
          return h('div', { class: 'arena-empty-slot', style: { width: '48px', height: '66px' }, text: '·' });
        }
        const exposed = isTriPeaksSlotExposed(view.peaks, idx);
        if (!exposed) {
          return renderCardBack();
        }
        const playable = Boolean(
          view.canAct && view.discardTop && isTriPeaksAdjacent(card, view.discardTop),
        );
        return renderCardFace(card, {
          compact: true,
          legal: playable,
          disabled: !playable,
          badge: playable ? '±1' : undefined,
          testId: `tripeaks-card-${card.id}`,
          onClick: playable ? () => context.callbacks.onAction({ type: 'play', cardId: card.id }) : undefined,
        });
      }),
    ),
  );

  const baseRow = h('div', { class: 'arena-piles' }, [
    h('div', { class: 'arena-pile' }, [
      h('span', { class: 'arena-pile__label', text: `${tr('Stock', 'دسته')} (${n(view.stockCount)})` }),
      renderCardBack(
        String(view.stockCount),
        view.canAct && canDraw ? () => context.callbacks.onAction({ type: 'drawStock' }) : undefined,
      ),
      view.canAct && canDraw
        ? h(
            'button',
            {
              class: 'btn btn--primary btn--sm',
              attrs: { type: 'button', 'data-testid': 'tripeaks-draw-stock' },
              on: { click: () => context.callbacks.onAction({ type: 'drawStock' }) },
            },
            [tr('Draw Base Card', 'کشیدن کارت پایه جدید')],
          )
        : null,
    ]),
    h('div', { class: 'arena-pile' }, [
      h('span', { class: 'arena-pile__label', text: tr('Base Card (±1)', 'کارت پایه (±۱)') }),
      view.discardTop
        ? renderCardFace(view.discardTop, { testId: 'tripeaks-base-card' })
        : h('div', { class: 'arena-empty-slot', text: '—' }),
    ]),
    view.canAct && canPass
      ? h(
          'button',
          {
            class: 'btn btn--ghost btn--sm',
            attrs: { type: 'button', 'data-testid': 'action-pass' },
            on: { click: () => context.callbacks.onAction({ type: 'pass' }) },
          },
          [tr('Finish Deal', 'پایان بازی')],
        )
      : null,
  ]);

  const board = h('div', { class: 'arena-board arena-board--solitaire' }, [
    strip,
    h('div', { class: 'stack', attrs: { 'data-testid': 'tripeaks-board' } }, peakRows),
    baseRow,
  ]);
  const base = board.querySelector<HTMLElement>('[data-testid="tripeaks-base-card"]');
  bindBoardCardMoves(board, context, board.querySelectorAll<HTMLElement>('[data-testid^="tripeaks-card-"]'), function* (card) {
    const move = view.legal.find((action) => action.type === 'play' && action.cardId === card.dataset.cardId);
    if (base && move) yield [base, move] as const;
  }, () => { context.ui.selectedHandId = null; });

  return board;
}
