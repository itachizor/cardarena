import { h } from '../../../core/dom.js';
import { n } from '../../../core/format.js';
import { getActiveLang, suitName } from '../../../core/i18n.js';
import { renderCardFace } from '../shared/card-renderer.js';
import { tr } from '../shared/i18n.js';
import type { GameRendererContext } from '../shared/renderer-context.js';
import type { SevensView, Suit } from '@cardarena/games';
import { SUITS, laneExtremeCards, suitSymbol } from '@cardarena/games';

export function renderSevens(view: SevensView, context: GameRendererContext): HTMLElement {
  const legalIds = new Set(view.legalCardIds);
  const canPass = view.legal.some((a) => a.type === 'pass');

  const lanesBoard = h(
    'div',
    { class: 'arena-lanes', attrs: { 'data-testid': 'sevens-lanes', 'data-drop-zone': 'table-center' } },
    SUITS.map((suit: Suit) => {
      const lane = view.lanes[suit];
      const extremes = laneExtremeCards(suit, lane);
      return h('div', { class: 'arena-lane', attrs: { 'data-lane-suit': suit } }, [
        h('div', { class: 'arena-lane__suit', text: `${suitSymbol(suit)} ${suitName(suit, getActiveLang())}` }),
        h('div', { class: 'arena-lane__slots' }, [
          extremes.low
            ? renderCardFace(extremes.low, { compact: true, badge: '↓' })
            : h('div', { class: 'arena-empty-slot', text: `${n(6)}..${n(2)}` }),
          extremes.seven
            ? renderCardFace(extremes.seven, { compact: true, badge: '7' })
            : h('div', { class: 'arena-empty-slot', text: n(7) }),
          extremes.high
            ? renderCardFace(extremes.high, { compact: true, badge: '↑' })
            : h('div', { class: 'arena-empty-slot', text: `${n(8)}..A` }),
        ]),
      ]);
    }),
  );

  const handBar = h(
    'div',
    { class: 'arena-hand', attrs: { 'data-testid': 'player-hand' } },
    view.hand.map((card) => {
      const isLegal = view.canAct && legalIds.has(card.id);
      return context.renderInteractiveHandCard(card, {
        legal: isLegal,
        disabled: !isLegal,
        dropTarget: () => {
          const slots = lanesBoard.querySelector(`[data-lane-suit="${card.suit}"] .arena-lane__slots`);
          return slots?.children[card.value < 7 ? 0 : card.value === 7 ? 1 : 2] as HTMLElement | undefined ?? null;
        },
        onPlay: () => context.callbacks.onAction({ type: 'play', cardId: card.id }),
      });
    }),
  );

  const controls = h('div', { class: 'arena-controls' }, [
    context.buildSelectedPlayButton(),
    view.canAct && canPass
      ? h(
          'button',
          {
            class: 'btn btn--primary',
            attrs: { type: 'button', 'data-testid': 'sevens-pass-btn' },
            on: { click: () => context.callbacks.onAction({ type: 'pass' }) },
          },
          [tr('No playable card — Pass turn', 'کارتی ندارم — رد نوبت')],
        )
      : null,
  ]);

  return h('div', { class: 'arena-board' }, [lanesBoard, controls, handBar]);
}
