import { h } from '../../../core/dom.js';
import { n } from '../../../core/format.js';
import { toast } from '../../../core/toast.js';
import { renderCardBack, renderCardFace } from '../shared/card-renderer.js';
import { tr } from '../shared/i18n.js';
import type { GameRendererContext } from '../shared/renderer-context.js';
import type { SolitaireView } from '@cardarena/games';
import { SUITS, suitSymbol } from '@cardarena/games';

export function renderSolitaire(view: SolitaireView, context: GameRendererContext): HTMLElement {
  const src = context.ui.solitaireSource;

  const tryAutoMoveFromWaste = (): void => {
    const toFound = view.legal.find((a) => a.type === 'wasteToFoundation');
    if (toFound) {
      context.ui.solitaireSource = null;
      context.callbacks.onAction(toFound);
      return;
    }
    const toTab = view.legal.find((a) => a.type === 'wasteToTableau');
    if (toTab) {
      context.callbacks.onAction(toTab);
    } else {
      context.render(view);
    }
  };

  const tryAutoMoveFromTableau = (col: number, index: number, isTop: boolean): void => {
    if (isTop) {
      const toFound = view.legal.find((a) => a.type === 'tableauToFoundation' && a.fromCol === col);
      if (toFound) {
        context.ui.solitaireSource = null;
        context.callbacks.onAction(toFound);
        return;
      }
    }
    const toTab = view.legal.find(
      (a) => a.type === 'tableauToTableau' && a.fromCol === col && a.startIndex === index,
    );
    if (toTab) {
      context.callbacks.onAction(toTab);
    } else {
      context.render(view);
    }
  };

  const toolbar = h('div', { class: 'arena-strip' }, [
    h('span', { class: 'arena-pill', text: `${tr('Score', 'امتیاز')}: ${n(view.scores[0])} · ${tr('Moves', 'حرکت')}: ${n(view.moves)}` }),
    h(
      'button',
      {
        class: 'btn btn--ghost btn--sm',
        attrs: { type: 'button', 'data-testid': 'solitaire-draw-mode' },
        on: {
          click: () => context.callbacks.onAction({ type: 'setDrawCount', drawCount: view.drawCount === 1 ? 3 : 1 }),
        },
      },
      [tr(`Draw ${n(view.drawCount)} (switch)`, `ورق ${n(view.drawCount)}تایی (تغییر)`)],
    ),
    h(
      'button',
      {
        class: 'btn btn--ghost btn--sm',
        attrs: { type: 'button', 'data-testid': 'solitaire-undo', ...(view.canUndo ? {} : { disabled: true }) },
        on: { click: () => context.callbacks.onAction({ type: 'undo' }) },
      },
      [tr('Undo', 'بازگشت')],
    ),
    context.callbacks.onHint
      ? h(
          'button',
          {
            class: 'btn btn--ghost btn--sm',
            attrs: { type: 'button', 'data-testid': 'solitaire-hint' },
            on: {
              click: () => {
                const hint = context.callbacks.onHint?.();
                if (hint) context.callbacks.onAction(hint);
                else toast(tr('No obvious move — try drawing or recycling', 'حرکت مستقیمی نیست — دسته را ورق بزنید'), 'info');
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
        attrs: { type: 'button', 'data-testid': 'solitaire-restart' },
        on: { click: () => context.callbacks.onAction({ type: 'restart', seed: Math.floor(Math.random() * 100000) }) },
      },
      [tr('New deal', 'دست جدید')],
    ),
  ]);

  const wasteTop = view.waste[view.waste.length - 1] ?? null;

  const topRow = h('div', { class: 'sol-top' }, [
    h('div', { class: 'sol-stock-waste' }, [
      h('div', { class: 'arena-pile' }, [
        h('span', { class: 'arena-pile__label', text: `${tr('Stock', 'دسته')} (${n(view.stockCount)})` }),
        view.stockCount > 0
          ? renderCardBack(String(view.stockCount), () => {
              context.ui.solitaireSource = null;
              context.callbacks.onAction({ type: 'draw' });
            })
          : h(
              'button',
              {
                class: 'arena-empty-slot arena-empty-slot--btn',
                attrs: { type: 'button', 'data-testid': 'solitaire-recycle' },
                on: { click: () => context.callbacks.onAction({ type: 'recycle' }) },
              },
              [tr('↻ Recycle', '↻ برگرداندن')],
            ),
      ]),
      h('div', { class: 'arena-pile' }, [
        h('span', { class: 'arena-pile__label', text: tr('Waste', 'ورق‌خورده') }),
        wasteTop
          ? renderCardFace(wasteTop, {
              selected: src?.kind === 'waste',
              legal: view.legal.some((a) => a.type === 'wasteToFoundation' || a.type === 'wasteToTableau'),
              testId: 'solitaire-waste-top',
              onClick: () => {
                if (src?.kind === 'waste') {
                  context.ui.solitaireSource = null;
                  tryAutoMoveFromWaste();
                  return;
                }
                context.ui.solitaireSource = { kind: 'waste' };
                context.render(view);
              },
            })
          : h('div', { class: 'arena-empty-slot', text: '—' }),
      ]),
    ]),
    h(
      'div',
      { class: 'sol-foundations', attrs: { 'data-testid': 'solitaire-foundations' } },
      SUITS.map((suit) => {
        const pile = view.foundations[suit];
        const top = pile[pile.length - 1];
        const move = view.legal.find((action) => {
          if (src?.kind === 'waste') {
            return action.type === 'wasteToFoundation' && view.waste.at(-1)?.suit === suit;
          }
          if (src?.kind !== 'tableau') return false;
          const stack = view.tableau[src.col]?.visible;
          return action.type === 'tableauToFoundation' && action.fromCol === src.col &&
            src.index === (stack?.length ?? 0) - 1 && stack?.[src.index]?.suit === suit;
        });
        return h(
          'div',
          {
            class: 'arena-pile',
            attrs: { 'data-testid': 'solitaire-foundation-' + suit },
            on: move ? {
              click: () => {
                context.ui.solitaireSource = null;
                context.callbacks.onAction(move);
              },
            } : undefined,
          },
          [
            h('span', { class: 'arena-pile__label', text: `${suitSymbol(suit)} (${n(pile.length)}/${n(13)})` }),
            top ? renderCardFace(top, { compact: true }) : h('div', { class: 'arena-empty-slot', text: suitSymbol(suit) }),
          ],
        );
      }),
    ),
  ]);

  const tableauRow = h(
    'div',
    { class: 'sol-tableau', attrs: { 'data-testid': 'solitaire-tableau' } },
    view.tableau.map((col, colIndex) =>
      h('div', { class: 'sol-col', attrs: { 'data-testid': `sol-col-${colIndex}` } }, [
        col.hiddenCount > 0
          ? h(
              'div',
              {
                class: 'sol-col__backs',
                attrs: {
                  'aria-label': `${n(col.hiddenCount)} ${tr('hidden cards', 'کارت پنهان')}`,
                },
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
                attrs: { type: 'button' },
                on: {
                  click: () => {
                    if (src?.kind === 'waste') {
                      context.ui.solitaireSource = null;
                      context.callbacks.onAction({ type: 'wasteToTableau', toCol: colIndex });
                    } else if (src?.kind === 'tableau') {
                      context.ui.solitaireSource = null;
                      context.callbacks.onAction({
                        type: 'tableauToTableau',
                        fromCol: src.col,
                        startIndex: src.index,
                        toCol: colIndex,
                      });
                    }
                  },
                },
              },
              ['K'],
            )
          : h(
              'div',
              { class: 'sol-col__stack' },
              col.visible.map((card, idx) => {
                const isTop = idx === col.visible.length - 1;
                const canMove = view.legal.some(
                  (a) =>
                    (a.type === 'tableauToFoundation' && isTop && a.fromCol === colIndex) ||
                    (a.type === 'tableauToTableau' && a.fromCol === colIndex && a.startIndex === idx),
                );
                return renderCardFace(card, {
                  compact: true,
                  legal: canMove,
                  selected: src?.kind === 'tableau' && src.col === colIndex && src.index === idx,
                  onClick: () => {
                    if (src && (src.kind === 'waste' || src.col !== colIndex)) {
                      if (src.kind === 'waste') {
                        const move = view.legal.find(
                          (a) => a.type === 'wasteToTableau' && a.toCol === colIndex,
                        );
                        if (move) {
                          context.ui.solitaireSource = null;
                          context.callbacks.onAction(move);
                          return;
                        }
                      } else {
                        const move = view.legal.find(
                          (a) =>
                            a.type === 'tableauToTableau' &&
                            a.fromCol === src.col &&
                            a.startIndex === src.index &&
                            a.toCol === colIndex,
                        );
                        if (move) {
                          context.ui.solitaireSource = null;
                          context.callbacks.onAction(move);
                          return;
                        }
                      }
                    }
                    if (src?.kind === 'tableau' && src.col === colIndex && src.index === idx) {
                      context.ui.solitaireSource = null;
                      tryAutoMoveFromTableau(colIndex, idx, isTop);
                      return;
                    }
                    context.ui.solitaireSource = { kind: 'tableau', col: colIndex, index: idx };
                    context.render(view);
                  },
                });
              }),
            ),
      ]),
    ),
  );

  return h('div', { class: 'arena-board arena-board--solitaire' }, [toolbar, topRow, tableauRow]);
}
