import { h } from '../../../core/dom.js';
import { n } from '../../../core/format.js';
import { tr } from '../shared/i18n.js';
import type { GameRendererContext } from '../shared/renderer-context.js';
import type { SpadesView } from '@cardarena/games';

export function renderSpades(view: SpadesView, context: GameRendererContext): HTMLElement {
  const legalIds = new Set(view.legalCardIds);

  const strip = h('div', { class: 'arena-strip' }, [
    h('span', {
      class: 'arena-pill',
      text: `${tr('Team A', 'تیم الف')}: ${n(view.scores[0])} (${n(view.bags[0])} ${tr('bags', 'کیسه')}) · ${tr('Team B', 'تیم ب')}: ${n(view.scores[1])} (${n(view.bags[1])} ${tr('bags', 'کیسه')})`,
    }),
    h('span', {
      class: 'arena-pill',
      text: view.spadesBroken ? tr('♠ Spades broken', '♠ پیک شکسته شد') : tr('♠ Spades unbroken', '♠ پیک هنوز نشکسته'),
    }),
  ]);

  const bidPanel =
    view.phase === 'bidding' && view.canAct
      ? h('div', { class: 'arena-bid-bar', attrs: { 'data-testid': 'spades-bid-bar' } }, [
          h('div', { class: 'arena-bid-bar__title', text: tr('Select your contract (0 = Nil ±100)', `تعداد دست خود را پیشنهاد دهید (${n(0)} = نیل)`) }),
          h(
            'div',
            { class: 'arena-bid-bar__buttons' },
            Array.from({ length: 14 }, (_, bid) =>
              h(
                'button',
                {
                  class: `btn btn--sm ${bid === 0 ? 'btn--ghost' : 'btn--primary'}`,
                  attrs: { type: 'button', 'data-testid': `bid-${bid}` },
                  on: { click: () => context.callbacks.onAction({ type: 'bid', bid }) },
                },
                [bid === 0 ? tr('Nil (0)', `نیل (${n(0)})`) : n(bid)],
              ),
            ),
          ),
        ])
      : null;

  const trickElements = context.renderTrickTakingElements(view);
  const trickZone = h(
    'div',
    { class: 'arena-trick-mat', attrs: { 'data-testid': 'spades-trick', 'data-drop-zone': 'table-center' } },
    trickElements.length > 0
      ? trickElements
      : [h('span', { class: 'muted', text: tr('Lead a card to start the trick', 'یک کارت برای شروع دست بازی کنید') })],
  );

  const handBar = h(
    'div',
    { class: 'arena-hand', attrs: { 'data-testid': 'player-hand' } },
    view.hand.map((card) => {
      const isLegal = view.phase === 'playing' && view.canAct && legalIds.has(card.id);
      return context.renderInteractiveHandCard(card, {
        legal: isLegal,
        disabled: !isLegal,
        onPlay: () => context.callbacks.onAction({ type: 'play', cardId: card.id }),
      });
    }),
  );

  const playBtn = context.buildSelectedPlayButton();
  const playControls = playBtn ? h('div', { class: 'arena-controls' }, [playBtn]) : null;

  return h('div', { class: 'arena-board' }, [strip, bidPanel, trickZone, playControls, handBar]);
}
