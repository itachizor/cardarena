import { h } from '../../../core/dom.js';
import { n } from '../../../core/format.js';
import { renderCardBack, renderCardFace } from '../shared/card-renderer.js';
import { tr } from '../shared/i18n.js';
import type { GameRendererContext } from '../shared/renderer-context.js';
import type { BlackjackView } from '@cardarena/games';

export function renderBlackjack(view: BlackjackView, context: GameRendererContext): HTMLElement {
  const canHit = view.legal.some((a) => a.type === 'hit');
  const canStand = view.legal.some((a) => a.type === 'stand');
  const canDouble = view.legal.some((a) => a.type === 'double');
  const canSplit = view.legal.some((a) => a.type === 'split');

  const policyStrip = h('div', { class: 'arena-strip' }, [
    h('span', {
      class: 'arena-pill',
      text: `${tr('Deal', 'دست')} ${n(view.deal)}/${n(view.totalDeals)} · ${tr('Skill Score', 'امتیاز مهارتی')}: ${n(view.scores[view.you >= 0 ? view.you : 0] ?? 0)}`,
    }),
    h('span', {
      class: 'arena-pill',
      text: tr('Non-redeemable match points · Dealer stands on 17', `امتیاز غیرنقدی مسابقه · دیلر روی ${n(17)} می‌ایستد`),
    }),
  ]);

  const dealerStation = h('div', { class: 'arena-pool', attrs: { 'data-testid': 'blackjack-dealer' } }, [
    h('div', {
      class: 'arena-pool__label',
      text:
        view.dealerTotal !== null
          ? `${tr('House Dealer', 'دیلر')} — ${n(view.dealerTotal)}`
          : `${tr('House Dealer', 'دیلر')} (${tr('1 hole card hidden', `${n(1)} کارت پنهان`)})`,
    }),
    h('div', { class: 'arena-pool__cards' }, [
      ...view.dealerCards.map((c) => renderCardFace(c)),
      ...Array.from({ length: view.dealerHiddenCount }, () => renderCardBack('?')),
    ]),
  ]);

  const seatIdx = view.you >= 0 ? view.you : 0;
  const myHands = view.playerHands[seatIdx] ?? [];

  const handsArea = h(
    'div',
    { class: 'bj-hands', attrs: { 'data-testid': 'blackjack-player-hands' } },
    myHands.map((hand, idx) =>
      h(
        'div',
        {
          class: `bj-hand${view.turn === seatIdx && view.activeHandIndex === idx && view.phase === 'playing' ? ' bj-hand--active' : ''}`,
        },
        [
          h('div', { class: 'bj-hand__head' }, [
            h('strong', {
              text: `${tr('Hand', 'دست')} ${n(idx + 1)}: ${n(hand.total)}${hand.soft ? ` (${tr('soft', 'نرم')})` : ''}`,
            }),
            h('span', {
              class: 'arena-pill',
              text:
                hand.delta !== null
                  ? `${hand.delta >= 0 ? `+${n(hand.delta)}` : n(hand.delta)} ${tr('pts', 'امتیاز')}`
                  : hand.status.toUpperCase(),
            }),
          ]),
          h(
            'div',
            { class: 'arena-hand', attrs: idx === 0 ? { 'data-testid': 'player-hand' } : {} },
            hand.cards.map((c) => renderCardFace(c, { testId: `hand-card-${c.id}` })),
          ),
        ],
      ),
    ),
  );

  const actionBar = h('div', { class: 'arena-controls', attrs: { 'data-testid': 'blackjack-actions' } }, [
    canHit
      ? h(
          'button',
          {
            class: 'btn btn--primary',
            attrs: { type: 'button', 'data-testid': 'bj-hit' },
            on: { click: () => context.callbacks.onAction({ type: 'hit' }) },
          },
          [tr('Hit', 'کارت بکش (Hit)')],
        )
      : null,
    canStand
      ? h(
          'button',
          {
            class: 'btn btn--ghost',
            attrs: { type: 'button', 'data-testid': 'bj-stand' },
            on: { click: () => context.callbacks.onAction({ type: 'stand' }) },
          },
          [tr('Stand', 'بایست (Stand)')],
        )
      : null,
    canDouble
      ? h(
          'button',
          {
            class: 'btn btn--ghost',
            attrs: { type: 'button', 'data-testid': 'bj-double' },
            on: { click: () => context.callbacks.onAction({ type: 'double' }) },
          },
          [tr('Double Down (×2)', 'دوبرابر (×۲)')],
        )
      : null,
    canSplit
      ? h(
          'button',
          {
            class: 'btn btn--ghost',
            attrs: { type: 'button', 'data-testid': 'bj-split' },
            on: { click: () => context.callbacks.onAction({ type: 'split' }) },
          },
          [tr('Split Pair', 'تفکیک جفت')],
        )
      : null,
  ]);

  return h('div', { class: 'arena-board' }, [policyStrip, dealerStation, handsArea, actionBar]);
}
