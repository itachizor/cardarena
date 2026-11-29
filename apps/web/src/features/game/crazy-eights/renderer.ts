import { h } from '../../../core/dom.js';
import { n } from '../../../core/format.js';
import { getActiveLang, suitName } from '../../../core/i18n.js';
import { renderCardBack, renderCardFace } from '../shared/card-renderer.js';
import { tr } from '../shared/i18n.js';
import type { GameRendererContext } from '../shared/renderer-context.js';
import type { CrazyEightsView } from '@cardarena/games';
import { SUITS, suitSymbol } from '@cardarena/games';

export function renderCrazyEights(view: CrazyEightsView, context: GameRendererContext): HTMLElement {
  const legalIds = new Set(view.legalCardIds);
  const canDraw = view.legal.some((a) => a.type === 'draw');
  const canPass = view.legal.some((a) => a.type === 'pass');

  const center = h('div', { class: 'arena-piles', attrs: { 'data-drop-zone': 'table-center', 'data-testid': 'play-drop-zone' } }, [
    h('div', { class: 'arena-pile' }, [
      h('span', { class: 'arena-pile__label', text: `${tr('Stock', 'دسته')} (${n(view.stockCount)})` }),
      renderCardBack(String(view.stockCount), canDraw ? () => context.callbacks.onAction({ type: 'draw' }) : undefined),
    ]),
    h('div', { class: 'arena-pile' }, [
      h('span', { class: 'arena-pile__label', text: tr('Top discard', 'کارت رویی') }),
      renderCardFace(view.discardTop, { testId: `trick-card-${view.discardTop.id}` }),
    ]),
    h('div', { class: 'arena-pile' }, [
      h('span', { class: 'arena-pile__label', text: tr('Active suit', 'خال فعال') }),
      h('div', {
        class: `arena-suit-ORB arena-suit-ORB--${view.activeSuit}`,
        attrs: { 'data-testid': 'active-suit-badge' },
        text: `${suitSymbol(view.activeSuit)} ${suitName(view.activeSuit, getActiveLang())}`,
      }),
    ]),
  ]);

  const wildChooser =
    context.ui.pendingWildCardId && view.canAct
      ? h('div', { class: 'arena-bid-bar', attrs: { 'data-testid': 'wild-suit-picker' } }, [
          h('div', { class: 'arena-bid-bar__title', text: tr('Choose the new suit for your Wild 8', 'خال جدید را برای کارت ۸ انتخاب کنید') }),
          h(
            'div',
            { class: 'arena-bid-bar__buttons' },
            SUITS.map((suit) =>
              h(
                'button',
                {
                  class: 'btn btn--primary btn--sm',
                  attrs: { type: 'button', 'data-testid': `wild-suit-${suit}` },
                  on: {
                    click: () => {
                      const cardId = context.ui.pendingWildCardId!;
                      context.ui.pendingWildCardId = null;
                      context.callbacks.onAction({ type: 'play', cardId, suit });
                    },
                  },
                },
                [`${suitSymbol(suit)} ${suitName(suit, getActiveLang())}`],
              ),
            ),
          ),
        ])
      : null;

  const handBar = h(
    'div',
    { class: 'arena-hand', attrs: { 'data-testid': 'player-hand' } },
    view.hand.map((card) => {
      const isLegal = view.canAct && legalIds.has(card.id);
      return context.renderInteractiveHandCard(card, {
        legal: isLegal,
        disabled: !isLegal,
        badge: card.rank === '8' ? tr('Wild', 'وحشی') : undefined,
        onPlay: () => {
          if (card.rank === '8') {
            context.ui.pendingWildCardId = card.id;
            context.render(view);
          } else {
            context.callbacks.onAction({ type: 'play', cardId: card.id });
          }
        },
      });
    }),
  );

  const controls = h('div', { class: 'arena-controls' }, [
    context.buildSelectedPlayButton(),
    canDraw
      ? h(
          'button',
          {
            class: 'btn btn--primary btn--sm',
            attrs: { type: 'button', 'data-testid': 'crazy-draw-btn' },
            on: { click: () => context.callbacks.onAction({ type: 'draw' }) },
          },
          [tr('Draw a card', 'کشیدن کارت')],
        )
      : null,
    canPass
      ? h(
          'button',
          {
            class: 'btn btn--ghost btn--sm',
            attrs: { type: 'button', 'data-testid': 'crazy-pass-btn' },
            on: { click: () => context.callbacks.onAction({ type: 'pass' }) },
          },
          [tr('Pass turn', 'رد نوبت')],
        )
      : null,
  ]);

  return h('div', { class: 'arena-board' }, [center, wildChooser, controls, handBar]);
}
