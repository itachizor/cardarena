import { h } from '../../../core/dom.js';
import { n } from '../../../core/format.js';
import { renderCardBack, renderCardFace } from '../shared/card-renderer.js';
import { tr } from '../shared/i18n.js';
import type { GameRendererContext } from '../shared/renderer-context.js';
import type { RedDogView } from '@cardarena/games';
import { redDogPayoutMultiplier } from '@cardarena/games';

export function renderRedDog(view: RedDogView, context: GameRendererContext): HTMLElement {
  const mult = redDogPayoutMultiplier(view.spread);

  const strip = h('div', { class: 'arena-strip', attrs: { 'data-testid': 'red-dog-strip' } }, [
    h('span', {
      class: 'arena-pill',
      text: `${tr('Deal', 'دور')} ${n(view.round)}/${n(view.totalRounds)} · ${tr('Spread', 'فاصله')}: ${n(view.spread)} · ${tr('Payout', 'ضریب برد')}: ${n(mult)}:1`,
    }),
    h('span', {
      class: 'arena-pill',
      text: `${tr('Your Chips', 'ژتون‌های شما')}: ${n(view.scores[view.you] ?? 0)}`,
    }),
  ]);

  const tableZone = h(
    'div',
    { class: 'arena-piles', attrs: { 'data-testid': 'red-dog-table', 'data-drop-zone': 'table-center' } },
    [
      h('div', { class: 'arena-pile' }, [
        h('span', { class: 'arena-pile__label', text: tr('Left Boundary', 'مرز چپ') }),
        renderCardFace(view.boundary[0], { testId: 'red-dog-left-card' }),
      ]),
      h('div', { class: 'arena-pile' }, [
        h('span', { class: 'arena-pile__label', text: tr('3rd Card', 'کارت سوم') }),
        view.thirdCard
          ? renderCardFace(view.thirdCard, { badge: '3RD', testId: 'red-dog-third-card' })
          : renderCardBack('?'),
      ]),
      h('div', { class: 'arena-pile' }, [
        h('span', { class: 'arena-pile__label', text: tr('Right Boundary', 'مرز راست') }),
        renderCardFace(view.boundary[1], { testId: 'red-dog-right-card' }),
      ]),
    ],
  );

  const canStand = view.legal.some((a) => a.type === 'stand');
  const canDouble = view.legal.some((a) => a.type === 'double');

  const controls = h('div', { class: 'arena-controls', attrs: { 'data-testid': 'red-dog-controls' } }, [
    view.canAct && canStand
      ? h(
          'button',
          {
            class: 'btn btn--primary btn--sm',
            attrs: { type: 'button', 'data-testid': 'action-stand' },
            on: { click: () => context.callbacks.onAction({ type: 'stand' }) },
          },
          [tr('Stand (100 Bet)', 'ایست (شرط ۱۰۰)')],
        )
      : null,
    view.canAct && canDouble
      ? h(
          'button',
          {
            class: 'btn btn--ghost btn--sm',
            attrs: { type: 'button', 'data-testid': 'action-double' },
            on: { click: () => context.callbacks.onAction({ type: 'double' }) },
          },
          [tr('Double Stake (200 Bet)', 'دو برابر (شرط ۲۰۰)')],
        )
      : null,
  ]);

  return h('div', { class: 'arena-board' }, [strip, tableZone, controls]);
}
