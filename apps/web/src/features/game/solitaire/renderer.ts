import { confirmModal } from '../../../core/modal.js';
import { bindTableCardDrag } from '../shared/table-card-drag.js';
import { renderFinishDeal } from '../shared/finish-deal.js';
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
  type Source = NonNullable<typeof src>;
  const moveToColumn = (toCol: number, source = src) => view.legal.find((action) =>
    action.toCol === toCol && (source?.kind === 'waste'
      ? action.type === 'wasteToTableau'
      : source?.kind === 'foundation' ? action.type === 'foundationToTableau' && action.suit === source.suit
      : source?.kind === 'tableau' && action.type === 'tableauToTableau' &&
        action.fromCol === source.col && action.startIndex === source.index),
  );
  const moveToFoundation = (suit: (typeof SUITS)[number], source = src) => view.legal.find((action) => {
    if (source?.kind === 'waste') {
      return action.type === 'wasteToFoundation' && view.waste.at(-1)?.suit === suit;
    }
    if (source?.kind !== 'tableau') return false;
    const stack = view.tableau[source.col]?.visible;
    return action.type === 'tableauToFoundation' && action.fromCol === source.col &&
      source.index === (stack?.length ?? 0) - 1 && stack?.[source.index]?.suit === suit;
  });
  const dragSources = new Map<string, Source>();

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
    renderFinishDeal(view, context),
    h('span', { class: 'arena-pill', text: `${tr('Score', 'امتیاز')}: ${n(view.scores[0])} · ${tr('Moves', 'حرکت')}: ${n(view.moves)}` }),
    h(
      'button',
      {
        class: 'btn btn--ghost btn--sm',
        attrs: { type: 'button', 'data-testid': 'solitaire-draw-mode' },
        on: {
          click: async () => {
            const drawCount = view.drawCount === 1 ? 3 : 1;
            if (view.moves > 0) {
              const confirmed = await confirmModal({
                title: tr('Restart with a new draw mode?', 'دست از اول شروع شود؟'),
                body: tr('Changing the number of cards drawn restarts the current deal.', 'با تغییر تعداد کارت‌های کشیدنی، دست فعلی از اول شروع می‌شود.'),
                confirmLabel: tr('Restart deal', 'شروع دوبارهٔ دست'),
                cancelLabel: tr('Keep playing', 'ادامهٔ همین دست'),
              });
              if (!confirmed) return;
            }
            context.ui.solitaireSource = null;
            context.callbacks.onAction({ type: 'setDrawCount', drawCount });
          },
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
                if (hint && hint.type !== 'pass') context.callbacks.onAction(hint);
                else toast(tr('No new move to suggest.', 'حرکت تازه‌ای برای پیشنهاد پیدا نشد.'), 'info');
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

  const canRecycle = view.legal.some((action) => action.type === 'recycle');
  const wasteTop = view.waste[view.waste.length - 1] ?? null;

  if (wasteTop) dragSources.set(wasteTop.id, { kind: 'waste' });

  const topRow = h('div', { class: 'sol-top' }, [
    h('div', { class: 'sol-stock-waste' }, [
      h('div', { class: 'arena-pile' }, [
        h('span', { class: 'arena-pile__label', text: `${tr('Stock', 'دسته')} (${n(view.stockCount)})` }),
        view.stockCount > 0
          ? renderCardBack(String(view.stockCount), view.legal.some((a) => a.type === 'draw') ? () => {
              context.ui.solitaireSource = null;
              context.callbacks.onAction({ type: 'draw' });
            } : undefined)
          : h(
              'button',
              {
                class: 'arena-empty-slot arena-empty-slot--btn',
                attrs: { type: 'button', disabled: !canRecycle, 'data-testid': 'solitaire-recycle' },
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
        const move = moveToFoundation(suit);
        if (top) dragSources.set(top.id, { kind: 'foundation', suit });
        return h(
          'div',
          {
            class: move ? 'arena-pile card-destination' : 'arena-pile',
            attrs: { 'data-testid': 'solitaire-foundation-' + suit },
            on: {
              click: () => {
                if (move) {
                  context.ui.solitaireSource = null;
                  context.callbacks.onAction(move);
                } else if (!src || src.kind === 'foundation') {
                  context.ui.solitaireSource = src?.suit !== suit && view.legal.some((a) => a.type === 'foundationToTableau' && a.suit === suit) ? { kind: 'foundation', suit } : null;
                  context.render(view);
                }
              },
            },
          },
          [
            h('span', { class: 'arena-pile__label', text: `${suitSymbol(suit)} (${n(pile.length)}/${n(13)})` }),
            top ? renderCardFace(top, { compact: true, selected: src?.kind === 'foundation' && src.suit === suit }) : h('div', { class: 'arena-empty-slot', text: suitSymbol(suit) }),
          ],
        );
      }),
    ),
  ]);

  const tableauRow = h(
    'div',
    { class: 'sol-tableau', attrs: { 'data-testid': 'solitaire-tableau' } },
    view.tableau.map((col, colIndex) => {
      const move = moveToColumn(colIndex);
      const playMove = () => {
        if (!move) return;
        context.ui.solitaireSource = null;
        context.callbacks.onAction(move);
      };
      return h('div', {
        class: move ? 'sol-col sol-col--target' : 'sol-col',
        attrs: { 'data-testid': `sol-col-${colIndex}` },
        on: { click: (event) => {
          if (!(event.target as Element).closest('button')) playMove();
        } },
      }, [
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
                attrs: { type: 'button', disabled: !move, 'aria-label': tr('Empty tableau column', 'ستون خالی') },
                on: { click: playMove },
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
                dragSources.set(card.id, { kind: 'tableau', col: colIndex, index: idx });
                return renderCardFace(card, {
                  compact: true,
                  legal: canMove,
                  selected: src?.kind === 'tableau' && src.col === colIndex && src.index === idx,
                  onClick: () => {
                    if (isTop && move) {
                      playMove();
                      return;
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
      ]);
    }),
  );

  const board = h('div', { class: 'arena-board arena-board--solitaire' }, [toolbar, topRow, tableauRow]);
  const columns = Array.from(tableauRow.children) as HTMLElement[];
  const foundations = Array.from(topRow.querySelectorAll<HTMLElement>('.sol-foundations > .arena-pile'));
  for (const card of board.querySelectorAll<HTMLElement>('[data-card-id]')) {
    const source = dragSources.get(card.dataset.cardId ?? '');
    if (!source) continue;
    const destinations = new Map<HTMLElement, () => void>();
    const addDestination = (element: HTMLElement, action: (typeof view.legal)[number] | undefined) => {
      if (!action) return;
      destinations.set(element, () => {
        context.ui.solitaireSource = null;
        context.callbacks.onAction(action);
      });
    };
    columns.forEach((column, index) => addDestination(column, moveToColumn(index, source)));
    foundations.forEach((foundation, index) => addDestination(foundation, moveToFoundation(SUITS[index]!, source)));
    const stack = source.kind === 'tableau'
      ? Array.from(card.parentElement!.querySelectorAll<HTMLElement>('.ca-card')).slice(source.index)
      : [card];
    bindTableCardDrag(
      card, stack, destinations,
      (id, rect) => context.flight.recordSourceRect(id, rect),
      (cleanup) => context.cardCleanups.push(cleanup),
    );
  }

  return board;
}
