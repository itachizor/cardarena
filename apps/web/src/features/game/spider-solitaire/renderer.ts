import { bindBoardCardMoves } from '../shared/board-card-moves.js';
import { renderFinishDeal } from '../shared/finish-deal.js';
import { h } from '../../../core/dom.js';
import { n } from '../../../core/format.js';
import { renderCardFace } from '../shared/card-renderer.js';
import { tr } from '../shared/i18n.js';
import type { GameRendererContext } from '../shared/renderer-context.js';
import type { SpiderView } from '@cardarena/games';

export function renderSpiderSolitaire(view: SpiderView, context: GameRendererContext): HTMLElement {
  const src = context.ui.spiderSource;

  const toolbar = h('div', { class: 'arena-strip', attrs: { 'data-testid': 'spider-toolbar' } }, [
    renderFinishDeal(view, context),
    h('span', {
      class: 'arena-pill',
      text: `${tr('Suits', 'حالت')}: ${n(view.suitCount)} · ${tr('Completed', 'ردیف کامل')}: ${n(view.completedSuits.length)}/${n(8)} · ${tr('Moves', 'حرکت')}: ${n(view.moves)} · ${tr('Score', 'امتیاز')}: ${n(view.scores[0])}`,
    }),
    ...([1, 2, 4] as const).map((sc) =>
      h(
        'button',
        {
          class: `btn btn--sm ${view.suitCount === sc ? 'btn--primary' : 'btn--ghost'}`,
          attrs: { type: 'button', 'data-testid': `spider-suits-${sc}` },
          on: {
            click: () => {
              context.ui.spiderSource = null;
              context.callbacks.onAction({ type: 'setSuitCount', suitCount: sc });
            },
          },
        },
        [tr(`${n(sc)}-Suit`, `${n(sc)} خال`)],
      ),
    ),
    h(
      'button',
      {
        class: 'btn btn--primary btn--sm',
        attrs: {
          type: 'button',
          'data-testid': 'spider-deal-row',
          ...(view.canDealRow ? {} : { disabled: true }),
        },
        on: {
          click: () => {
            context.ui.spiderSource = null;
            context.callbacks.onAction({ type: 'dealRow' });
          },
        },
      },
      [`${tr('Deal 10 Cards', 'پخش ۱۰ کارت')} (${n(view.stockDealsLeft)})`],
    ),
    h(
      'button',
      {
        class: 'btn btn--ghost btn--sm',
        attrs: {
          type: 'button',
          'data-testid': 'spider-undo',
          ...(view.canUndo ? {} : { disabled: true }),
        },
        on: {
          click: () => {
            context.ui.spiderSource = null;
            context.callbacks.onAction({ type: 'undo' });
          },
        },
      },
      [tr('Undo', 'بازگشت')],
    ),
    context.callbacks.onHint
      ? h(
          'button',
          {
            class: 'btn btn--ghost btn--sm',
            attrs: { type: 'button', 'data-testid': 'spider-hint' },
            on: {
              click: () => {
                const hint = context.callbacks.onHint?.();
                if (hint && hint.type !== 'pass') context.callbacks.onAction(hint);
              },
            },
          },
          [tr('Smart move', 'حرکت هوشمند')],
        )
      : null,
    h(
      'button',
      {
        class: 'btn btn--ghost btn--sm',
        attrs: { type: 'button', 'data-testid': 'spider-restart' },
        on: {
          click: () => {
            context.ui.spiderSource = null;
            context.callbacks.onAction({
              type: 'restart',
              suitCount: view.suitCount,
              seed: Math.floor(Math.random() * 100000),
            });
          },
        },
      },
      [tr('New deal', 'دست جدید')],
    ),
  ]);

  const tableauRow = h(
    'div',
    { class: 'sol-tableau', attrs: { 'data-testid': 'spider-tableau' } },
    view.tableau.map((col, colIndex) =>
      h('div', { class: src && view.legal.some((a) => a.type === 'tableauToTableau' && a.fromCol === src.col && a.startIndex === src.index && a.toCol === colIndex) ? 'sol-col card-destination' : 'sol-col', attrs: { 'data-testid': `spider-col-${colIndex}` } }, [
        col.hiddenCount > 0
          ? h(
              'div',
              {
                class: 'sol-col__backs',
                attrs: { 'aria-label': `${n(col.hiddenCount)} ${tr('hidden cards', 'کارت پنهان')}` },
              },
              [
                ...Array.from({ length: Math.min(col.hiddenCount, 3) }, () =>
                  h('span', { class: 'sol-col__back-slice', attrs: { 'aria-hidden': 'true' } }),
                ),
                h('span', {
                  class: 'sol-col__hidden',
                  text: `${n(col.hiddenCount)} ${tr('down', 'پنهان')}`,
                }),
              ],
            )
          : null,
        col.visible.length === 0
          ? h(
              'button',
              {
                class: 'arena-empty-slot arena-empty-slot--btn',
                attrs: { type: 'button', 'data-testid': `spider-empty-col-${colIndex}` },
                on: {
                  click: () => {
                    if (src) {
                      const move = view.legal.find(
                        (a) =>
                          a.type === 'tableauToTableau' &&
                          a.fromCol === src.col &&
                          a.startIndex === src.index &&
                          a.toCol === colIndex,
                      );
                      if (move) {
                        context.ui.spiderSource = null;
                        context.callbacks.onAction(move);
                      }
                    }
                  },
                },
              },
              ['—'],
            )
          : h(
              'div',
              { class: 'sol-col__stack' },
              col.visible.map((card, idx) => {
                const canMove = view.legal.some(
                  (a) =>
                    a.type === 'tableauToTableau' &&
                    a.fromCol === colIndex &&
                    a.startIndex === idx,
                );
                return renderCardFace(card, {
                  compact: true,
                  legal: canMove,
                  selected: src?.col === colIndex && src.index === idx,
                  testId: `spider-card-${card.id}`,
                  onClick: () => {
                    if (src && src.col !== colIndex) {
                      const move = view.legal.find(
                        (a) =>
                          a.type === 'tableauToTableau' &&
                          a.fromCol === src.col &&
                          a.startIndex === src.index &&
                          a.toCol === colIndex,
                      );
                      if (move) {
                        context.ui.spiderSource = null;
                        context.callbacks.onAction(move);
                        return;
                      }
                    }
                    if (src && src.col === colIndex && src.index === idx) {
                      const autoAct = view.legal.find(
                        (a) =>
                          a.type === 'tableauToTableau' &&
                          a.fromCol === colIndex &&
                          a.startIndex === idx,
                      );
                      context.ui.spiderSource = null;
                      if (autoAct) {
                        context.callbacks.onAction(autoAct);
                        return;
                      }
                      context.render(view);
                      return;
                    }
                    context.ui.spiderSource = { col: colIndex, index: idx };
                    context.render(view);
                  },
                });
              }),
            ),
      ]),
    ),
  );

  const board = h('div', { class: 'arena-board arena-board--solitaire' }, [toolbar, tableauRow]);
  const columns = Array.from(tableauRow.children) as HTMLElement[];
  bindBoardCardMoves(board, context, tableauRow.querySelectorAll<HTMLElement>('[data-card-id]'), function* (card) {
    const col = columns.findIndex((column) => column.contains(card));
    const index = Array.from(card.parentElement!.children).indexOf(card);
    for (const move of view.legal) {
      if (move.type !== 'tableauToTableau' || move.fromCol !== col || move.startIndex !== index) continue;
      const target = columns[Number(move.toCol)];
      if (target) yield [target, move] as const;
    }
  }, () => { context.ui.spiderSource = null; });

  return board;
}
