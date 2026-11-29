import { h } from '../../../core/dom.js';
import { n } from '../../../core/format.js';
import { tr } from '../shared/i18n.js';
import type { GameRendererContext } from '../shared/renderer-context.js';
import type { GoFishView } from '@cardarena/games';

export function renderGoFish(view: GoFishView, context: GameRendererContext): HTMLElement {
  const targetSeat =
    context.ui.selectedTargetSeat !== null && view.askableTargets.includes(context.ui.selectedTargetSeat)
      ? context.ui.selectedTargetSeat
      : view.askableTargets[0] ?? null;

  const logBanner = view.lastAsk
    ? h('div', { class: 'arena-callout', attrs: { 'data-testid': 'gofish-last-ask' } }, [
        h('span', {
          text:
            view.lastAsk.countTaken > 0
              ? tr(
                  `${view.seats[view.lastAsk.asker]?.name} asked ${view.seats[view.lastAsk.target]?.name} for ${view.lastAsk.rank}s → caught ${view.lastAsk.countTaken}!`,
                  `${view.seats[view.lastAsk.asker]?.name} از ${view.seats[view.lastAsk.target]?.name} رتبه ${view.lastAsk.rank} خواست ← ${n(view.lastAsk.countTaken)} کارت گرفت!`,
                )
              : tr(
                  `${view.seats[view.lastAsk.asker]?.name} asked ${view.seats[view.lastAsk.target]?.name} for ${view.lastAsk.rank}s → Go Fish!`,
                  `${view.seats[view.lastAsk.asker]?.name} از ${view.seats[view.lastAsk.target]?.name} رتبه ${view.lastAsk.rank} خواست ← ماهی بگیر!`,
                ),
        }),
      ])
    : null;

  const booksGrid = h(
    'div',
    { class: 'arena-books', attrs: { 'data-testid': 'gofish-books', 'data-drop-zone': 'table-center' } },
    view.seats.map((seat) =>
      h('div', { class: 'arena-book-row' }, [
        h('strong', { text: `${seat.name}: ` }),
        h('span', {
          text:
            view.books[seat.seat]?.length > 0
              ? view.books[seat.seat].map((r) => `[${r}×${n(4)}]`).join(' ')
              : tr('No books yet', 'هنوز کتابی نساخته'),
        }),
      ]),
    ),
  );

  const askPanel =
    view.canAct && targetSeat !== null && view.askableRanks.length > 0
      ? h('div', { class: 'arena-bid-bar', attrs: { 'data-testid': 'gofish-ask-panel' } }, [
          h(
            'div',
            { class: 'row', style: { gap: '8px', justifyContent: 'center', flexWrap: 'wrap' } },
            view.askableTargets.map((tSeat) =>
              h(
                'button',
                {
                  class: `btn btn--sm ${tSeat === targetSeat ? 'btn--primary' : 'btn--ghost'}`,
                  attrs: { type: 'button', 'data-testid': `gofish-target-${tSeat}` },
                  on: {
                    click: () => {
                      context.ui.selectedTargetSeat = tSeat;
                      context.render(view);
                    },
                  },
                },
                [tr(`Ask ${view.seats[tSeat]?.name}`, `پرسش از ${view.seats[tSeat]?.name}`)],
              ),
            ),
          ),
          h(
            'div',
            { class: 'arena-bid-bar__buttons' },
            view.askableRanks.map((rank) =>
              h(
                'button',
                {
                  class: 'btn btn--primary btn--sm',
                  attrs: { type: 'button', 'data-testid': `gofish-rank-${rank}` },
                  on: { click: () => context.callbacks.onAction({ type: 'ask', targetSeat, rank }) },
                },
                [tr(`Ask for ${rank}s`, `درخواست ${rank}`)],
              ),
            ),
          ),
        ])
      : view.canAct && view.legal[0]?.type === 'draw'
        ? h('div', { class: 'arena-controls' }, [
            h(
              'button',
              {
                class: 'btn btn--primary',
                attrs: { type: 'button' },
                on: { click: () => context.callbacks.onAction({ type: 'draw' }) },
              },
              [tr('Draw from the ocean', 'کشیدن کارت از دریا')],
            ),
          ])
        : null;

  const handBar = h(
    'div',
    { class: 'arena-hand', attrs: { 'data-testid': 'player-hand' } },
    view.hand.map((card) => {
      const isLegal = view.canAct && targetSeat !== null;
      return context.renderInteractiveHandCard(card, {
        legal: isLegal,
        disabled: !isLegal,
        onPlay: () => {
          if (targetSeat !== null) {
            context.callbacks.onAction({ type: 'ask', targetSeat, rank: card.rank });
          }
        },
      });
    }),
  );

  return h('div', { class: 'arena-board' }, [
    h('div', { class: 'arena-strip' }, [
      h('span', { class: 'arena-pill', text: `${tr('Ocean stock', 'دریا')}: ${n(view.stockCount)}` }),
    ]),
    logBanner,
    booksGrid,
    askPanel,
    handBar,
  ]);
}
