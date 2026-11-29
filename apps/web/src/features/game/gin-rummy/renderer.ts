import { h } from '../../../core/dom.js';
import { n } from '../../../core/format.js';
import { renderCardBack, renderCardFace } from '../shared/card-renderer.js';
import { tr } from '../shared/i18n.js';
import type { GameRendererContext } from '../shared/renderer-context.js';
import type { GameAction, GinRummyView } from '@cardarena/games';
import { suitSymbol } from '@cardarena/games';

export function renderGinRummy(view: GinRummyView, context: GameRendererContext): HTMLElement {
  const canDrawStock = view.legal.some((a) => a.type === 'drawStock');
  const canDrawDiscard = view.legal.some((a) => a.type === 'drawDiscard');
  const discardMap = new Map<string, GameAction>();
  const knockMap = new Map<string, GameAction>();
  for (const act of view.legal) {
    if (act.type === 'discard' && typeof act.cardId === 'string') {
      discardMap.set(act.cardId, act);
    } else if (act.type === 'knock' && typeof act.cardId === 'string') {
      knockMap.set(act.cardId, act);
    }
  }

  const strip = h('div', { class: 'arena-strip', attrs: { 'data-testid': 'gin-strip' } }, [
    h('span', {
      class: 'arena-pill',
      text: `${tr('Your Deadwood', 'کارت‌های بدون ست (Deadwood)')}: ${n(view.yourDeadwood)} ${tr('pts (Knock at ≤10)', 'امتیاز (ناک در ≤۱۰)')}`,
    }),
    h('span', {
      class: 'arena-pill',
      text: `${tr('Stock', 'دسته')}: ${n(view.stockCount)}`,
    }),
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
                attrs: { type: 'button', 'data-testid': 'gin-draw-stock' },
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
                attrs: { type: 'button', 'data-testid': 'gin-draw-discard' },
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
      const discardAct = discardMap.get(card.id);
      const canKnockWithCard = knockMap.has(card.id);
      const isLegal = Boolean(view.canAct && discardAct);
      return context.renderInteractiveHandCard(card, {
        legal: isLegal,
        disabled: !isLegal,
        verb: 'discard',
        badge: canKnockWithCard ? 'KNOCK' : undefined,
        onPlay: () => {
          if (discardAct) context.callbacks.onAction(discardAct);
        },
      });
    }),
  );

  const controls: (HTMLElement | null)[] = [context.buildSelectedPlayButton('discard')];
  for (const [cardId, knockAct] of knockMap) {
    const card = view.hand.find((c) => c.id === cardId);
    const label = card ? `${card.rank}${suitSymbol(card.suit)}` : cardId;
    controls.push(
      h(
        'button',
        {
          class: 'btn btn--primary btn--sm',
          attrs: { type: 'button', 'data-testid': `action-knock-${cardId}` },
          on: {
            click: () => {
              context.ui.selectedHandId = null;
              context.callbacks.onAction(knockAct);
            },
          },
        },
        [tr(`Knock with ${label}!`, `اعلام ناک با ${label}!`)],
      ),
    );
  }

  return h('div', { class: 'arena-board' }, [
    strip,
    pilesRow,
    h('div', { class: 'arena-controls', attrs: { 'data-testid': 'gin-controls' } }, controls),
    handBar,
  ]);
}
