import { h } from '../../../core/dom.js';
import { n } from '../../../core/format.js';
import { renderCardBack, renderCardFace } from '../shared/card-renderer.js';
import { tr } from '../shared/i18n.js';
import type { GameRendererContext } from '../shared/renderer-context.js';
import type { ThirtyOneView } from '@cardarena/games';

export function renderThirtyOne(view: ThirtyOneView, context: GameRendererContext): HTMLElement {
  const canDrawStock = view.legal.some((a) => a.type === 'drawStock');
  const canDrawDiscard = view.legal.some((a) => a.type === 'drawDiscard');
  const canKnock = view.legal.some((a) => a.type === 'knock');
  const discardIds = new Set(
    view.legal.filter((a) => a.type === 'discard').map((a) => String(a.cardId)),
  );

  const strip = h('div', { class: 'arena-strip', attrs: { 'data-testid': 'thirtyone-strip' } }, [
    h('span', {
      class: 'arena-pill',
      text: `${tr('Your Hand Value', 'امتیاز دست شما')}: ${n(view.yourPoints)} / ${n(31)}`,
    }),
    view.knocker !== null
      ? h('span', {
          class: 'arena-pill badge--warn',
          text: tr(
            `Knocked by ${view.seats[view.knocker]?.name ?? ''} — Final Turn!`,
            `${view.seats[view.knocker]?.name ?? ''} ناک کرد — نوبت آخر!`,
          ),
        })
      : null,
  ]);

  const pilesRow = h(
    'div',
    { class: 'arena-piles', attrs: { 'data-drop-zone': 'table-center', 'data-testid': 'play-drop-zone' } },
    [
      h('div', { class: 'arena-pile' }, [
        h('span', { class: 'arena-pile__label', text: `${tr('Stock', 'دسته')} (${n(view.stockCount)})` }),
        renderCardBack(
          String(view.stockCount),
          view.canAct && canDrawStock ? () => context.callbacks.onAction({ type: 'drawStock' }) : undefined,
        ),
        view.canAct && canDrawStock
          ? h(
              'button',
              {
                class: 'btn btn--primary btn--sm',
                attrs: { type: 'button', 'data-testid': 'thirtyone-draw-stock' },
                on: { click: () => context.callbacks.onAction({ type: 'drawStock' }) },
              },
              [tr('Draw Stock', 'کشیدن از دسته')],
            )
          : null,
      ]),
      h('div', { class: 'arena-pile' }, [
        h('span', { class: 'arena-pile__label', text: tr('Discard Pile', 'کارت رو') }),
        view.discardTop
          ? renderCardFace(view.discardTop, {
              legal: view.canAct && canDrawDiscard,
              testId: `trick-card-${view.discardTop.id}`,
              onClick:
                view.canAct && canDrawDiscard
                  ? () => context.callbacks.onAction({ type: 'drawDiscard' })
                  : undefined,
            })
          : h('div', { class: 'arena-empty-slot', text: '—' }),
        view.canAct && canDrawDiscard
          ? h(
              'button',
              {
                class: 'btn btn--ghost btn--sm',
                attrs: { type: 'button', 'data-testid': 'thirtyone-draw-discard' },
                on: { click: () => context.callbacks.onAction({ type: 'drawDiscard' }) },
              },
              [tr('Take Discard', 'برداشتن از رو')],
            )
          : null,
      ]),
    ],
  );

  const handBar = h(
    'div',
    { class: 'arena-hand', attrs: { 'data-testid': 'player-hand' } },
    view.hand.map((card) => {
      const isLegal = view.canAct && discardIds.has(card.id);
      return context.renderInteractiveHandCard(card, {
        legal: isLegal,
        disabled: !isLegal,
        verb: 'discard',
        onPlay: () => context.callbacks.onAction({ type: 'discard', cardId: card.id }),
      });
    }),
  );

  const controls = h('div', { class: 'arena-controls' }, [
    context.buildSelectedPlayButton('discard'),
    view.canAct && canKnock
      ? h(
          'button',
          {
            class: 'btn btn--primary btn--sm',
            attrs: { type: 'button', 'data-testid': 'thirtyone-knock-btn' },
            on: { click: () => context.callbacks.onAction({ type: 'knock' }) },
          },
          [tr('Knock! (Final Round)', 'اعلام ناک! (دور پایانی)')],
        )
      : null,
  ]);

  return h('div', { class: 'arena-board' }, [strip, pilesRow, controls, handBar]);
}
