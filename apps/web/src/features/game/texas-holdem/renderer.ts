import { h } from '../../../core/dom.js';
import { n } from '../../../core/format.js';
import { renderCardFace } from '../shared/card-renderer.js';
import { tr } from '../shared/i18n.js';
import type { GameRendererContext } from '../shared/renderer-context.js';
import type { HoldemView } from '@cardarena/games';

export function renderTexasHoldem(view: HoldemView, context: GameRendererContext): HTMLElement {
  const strip = h('div', { class: 'arena-strip', attrs: { 'data-testid': 'holdem-strip' } }, [
    h('span', {
      class: 'arena-pill',
      text: `${tr('Hand', 'دست')} ${n(view.handNumber)}/${n(view.totalHands)} · ${view.phase.toUpperCase()}`,
    }),
    h('span', {
      class: 'arena-pill',
      attrs: { 'data-testid': 'holdem-pot' },
      text: `${tr('Total Pot', 'مجموع بانک')}: ${n(view.pot)} · ${tr('Current Bet', 'شرط فعلی')}: ${n(view.currentBet)}`,
    }),
    h('span', {
      class: 'arena-pill',
      text: `${tr('Blinds', 'بلایند')}: ${n(view.smallBlind)}/${n(view.bigBlind)} · ${tr('Dealer', 'دیلر')}: ${view.seats[view.dealer]?.name ?? ''}`,
    }),
  ]);

  const communitySlots: HTMLElement[] = [];
  for (let i = 0; i < 5; i += 1) {
    const card = view.community[i];
    communitySlots.push(
      card
        ? renderCardFace(card, { testId: `community-card-${i}` })
        : h('div', {
            class: 'arena-empty-slot',
            attrs: { 'data-testid': `community-empty-${i}` },
            text: i < 3 ? 'FLOP' : i === 3 ? 'TURN' : 'RIVER',
          }),
    );
  }

  const communityBoard = h(
    'div',
    { class: 'arena-pool', attrs: { 'data-testid': 'holdem-community-cards', 'data-drop-zone': 'table-center' } },
    [
      h('div', {
        class: 'arena-pool__label',
        text: tr('Community Board (5 cards)', 'کارت‌های مشترک روی میز (۵ کارت)'),
      }),
      h('div', { class: 'arena-pool__cards' }, communitySlots),
    ],
  );

  const actionButtons: HTMLElement[] = [];
  if (view.canAct) {
    for (const act of view.legal) {
      if (act.type === 'fold') {
        actionButtons.push(
          h(
            'button',
            {
              class: 'btn btn--danger btn--sm',
              attrs: { type: 'button', 'data-testid': 'holdem-fold' },
              on: { click: () => context.callbacks.onAction(act) },
            },
            [tr('Fold', 'فولد (کناره‌گیری)')],
          ),
        );
      } else if (act.type === 'check') {
        actionButtons.push(
          h(
            'button',
            {
              class: 'btn btn--primary btn--sm',
              attrs: { type: 'button', 'data-testid': 'holdem-check' },
              on: { click: () => context.callbacks.onAction(act) },
            },
            [tr('Check', 'چک (بدون شرط)')],
          ),
        );
      } else if (act.type === 'call') {
        actionButtons.push(
          h(
            'button',
            {
              class: 'btn btn--primary btn--sm',
              attrs: { type: 'button', 'data-testid': 'holdem-call' },
              on: { click: () => context.callbacks.onAction(act) },
            },
            [`${tr('Call', 'کال')} (${n(view.toCall)})`],
          ),
        );
      } else if (act.type === 'bet') {
        const amt = Number(act.amount ?? 0);
        actionButtons.push(
          h(
            'button',
            {
              class: 'btn btn--ghost btn--sm',
              attrs: { type: 'button', 'data-testid': `holdem-bet-${amt}` },
              on: { click: () => context.callbacks.onAction(act) },
            },
            [`${tr('Bet', 'شرط')} ${n(amt)}`],
          ),
        );
      } else if (act.type === 'raise') {
        const amt = Number(act.amount ?? 0);
        actionButtons.push(
          h(
            'button',
            {
              class: 'btn btn--ghost btn--sm',
              attrs: { type: 'button', 'data-testid': `holdem-raise-${amt}` },
              on: { click: () => context.callbacks.onAction(act) },
            },
            [`${tr('Raise to', 'افزایش به')} ${n(amt)}`],
          ),
        );
      } else if (act.type === 'allIn') {
        actionButtons.push(
          h(
            'button',
            {
              class: 'btn btn--primary btn--sm',
              attrs: { type: 'button', 'data-testid': 'holdem-all-in' },
              on: { click: () => context.callbacks.onAction(act) },
            },
            [tr('All-In!', 'آل‌این (تمام ژتون‌ها)!')],
          ),
        );
      }
    }
  }

  const actionBar =
    actionButtons.length > 0
      ? h('div', { class: 'arena-bid-bar', attrs: { 'data-testid': 'holdem-action-bar' } }, [
          h('div', { class: 'arena-bid-bar__buttons' }, actionButtons),
        ])
      : null;

  const handBar = h(
    'div',
    { class: 'arena-hand', attrs: { 'data-testid': 'player-hand' } },
    view.hand.map((card) => renderCardFace(card, { testId: `hand-card-${card.id}` })),
  );

  return h('div', { class: 'arena-board' }, [strip, communityBoard, actionBar, handBar]);
}
