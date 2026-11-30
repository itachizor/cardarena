import { h } from '../../../core/dom.js';
import { n } from '../../../core/format.js';
import { attachCardDragAndTap, getDoubleTapIntervalMs } from '../shared/card-flight.js';
import { renderCardBack, renderCardFace } from '../shared/card-renderer.js';
import { tr } from '../shared/i18n.js';
import type { GameRendererContext } from '../shared/renderer-context.js';
import type { Card, RummyView } from '@cardarena/games';
import { isValidRummyMeld, suitSymbol } from '@cardarena/games';

export function renderRummy(view: RummyView, context: GameRendererContext): HTMLElement {
  const selectedIds = [...context.ui.selectedHandIds];
  const autoMelds = view.legal.filter((a) => a.type === 'meld') as { type: 'meld'; cardIds: string[] }[];
  const layoffs = view.legal.filter((a) => a.type === 'layoff') as {
    type: 'layoff';
    meldId: string;
    cardId: string;
  }[];
  const canDrawStock = view.legal.some((a) => a.type === 'drawStock');

  const pilesRow = h('div', { class: 'arena-piles', attrs: { 'data-drop-zone': 'table-center', 'data-testid': 'play-drop-zone' } }, [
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
              attrs: { type: 'button', 'data-testid': 'rummy-draw-stock' },
              on: { click: () => context.callbacks.onAction({ type: 'drawStock' }) },
            },
            [tr('Draw stock', 'کشیدن از دسته')],
          )
        : null,
    ]),
    h('div', { class: 'arena-pile' }, [
      h('span', { class: 'arena-pile__label', text: `${tr('Discard', 'سوخته')} (${n(view.discardCount)})` }),
      view.discardTop
        ? renderCardFace(view.discardTop, {
            legal: view.canAct && view.step === 'draw',
            onClick:
              view.canAct && view.step === 'draw'
                ? () => context.callbacks.onAction({ type: 'drawDiscard' })
                : undefined,
          })
        : h('div', { class: 'arena-empty-slot', text: '—' }),
      view.canAct && view.step === 'draw' && view.discardTop
        ? h(
            'button',
            {
              class: 'btn btn--ghost btn--sm',
              attrs: { type: 'button', 'data-testid': 'rummy-draw-discard' },
              on: { click: () => context.callbacks.onAction({ type: 'drawDiscard' }) },
            },
            [tr('Take discard', 'برداشتن سوخته')],
          )
        : null,
    ]),
  ]);

  const meldsZone = h(
    'div',
    { class: 'arena-melds', attrs: { 'data-testid': 'rummy-melds' } },
    view.melds.length === 0
      ? [h('p', { class: 'muted', text: tr('No melds on the table yet — lay down 3+ of a kind or a suited run.', 'هنوز مِلدی روی زمین نیست — ست سه‌تایی یا ردیف هم‌خال بگذارید.') })]
      : view.melds.map((meld) => {
          const matchingLayoff = layoffs.find((l) => l.meldId === meld.id);
          return h('div', { class: 'arena-meld-group' }, [
            h('div', { class: 'arena-meld-group__cards' }, meld.cards.map((c) => renderCardFace(c, { compact: true }))),
            matchingLayoff && view.canAct
              ? h(
                  'button',
                  {
                    class: 'btn btn--ghost btn--sm',
                    attrs: { type: 'button' },
                    on: { click: () => context.callbacks.onAction(matchingLayoff) },
                  },
                  [tr('+ Lay off', '+ افزودن کارت')],
                )
              : null,
          ]);
        }),
  );

  const controls: HTMLElement[] = [];
  if (view.canAct && view.step === 'play') {
    for (const m of autoMelds) {
      const label = m.cardIds
        .map((id) => {
          const c = view.hand.find((hCard) => hCard.id === id);
          return c ? `${c.rank}${suitSymbol(c.suit)}` : id;
        })
        .join(' ');
      controls.push(
        h(
          'button',
          {
            class: 'btn btn--primary btn--sm',
            attrs: { type: 'button', 'data-testid': 'rummy-auto-meld' },
            on: {
              click: () => {
                context.ui.selectedHandIds.clear();
                context.callbacks.onAction(m);
              },
            },
          },
          [tr(`Meld ${label}`, `مِلد ${label}`)],
        ),
      );
    }
    if (selectedIds.length >= 3) {
      const selectedCards = selectedIds
        .map((id) => view.hand.find((c) => c.id === id))
        .filter((c): c is Card => Boolean(c));
      const validMeld = isValidRummyMeld(selectedCards) !== null;
      controls.push(
        h(
          'button',
          {
            class: 'btn btn--primary btn--sm',
            attrs: {
              type: 'button',
              'data-testid': 'rummy-meld-selected',
              ...(validMeld ? {} : { disabled: true }),
            },
            on: {
              click: () => {
                if (!validMeld) return;
                context.ui.selectedHandIds.clear();
                context.callbacks.onAction({ type: 'meld', cardIds: selectedIds });
              },
            },
          },
          [tr(`Meld selected (${n(selectedIds.length)})`, `ثبت مِلد انتخابی (${n(selectedIds.length)})`)],
        ),
      );
    }
    if (selectedIds.length === 1) {
      const cid = selectedIds[0];
      const card = view.hand.find((c) => c.id === cid);
      if (card && (cid !== view.drawnFromDiscardId || view.hand.length === 1)) {
        controls.push(
          h(
            'button',
            {
              class: 'btn btn--primary',
              attrs: { type: 'button', 'data-testid': 'rummy-discard-btn' },
              on: {
                click: () => {
                  context.ui.selectedHandIds.clear();
                  context.callbacks.onAction({ type: 'discard', cardId: cid });
                },
              },
            },
            [tr(`Discard ${card.rank}${suitSymbol(card.suit)}`, `سوزاندن ${card.rank}${suitSymbol(card.suit)}`)],
          ),
        );
      }
    }
  }

  const handBar = h(
    'div',
    { class: 'arena-hand', attrs: { 'data-testid': 'player-hand' } },
    view.hand.map((card) => {
      const canDiscardCard =
        view.canAct &&
        view.step === 'play' &&
        (card.id !== view.drawnFromDiscardId || view.hand.length === 1);
      const cardEl = renderCardFace(card, {
        selected: context.ui.selectedHandIds.has(card.id),
        legal: canDiscardCard,
        interactive: true,
        testId: `hand-card-${card.id}`,
      });

      attachCardDragAndTap({
        cardEl,
        cardId: card.id,
        canInteract: () => view.canAct,
        getDropZone: () => canDiscardCard
          ? context.host.querySelector<HTMLElement>('[data-drop-zone="table-center"] > .arena-pile:nth-child(2)')
          : null,
        onTapActivate: () => {
          const now = Date.now();
          const prevTap = context.ui.lastRummyTap;
          context.ui.lastRummyTap = { cardId: card.id, time: now };

          if (context.ui.selectedHandIds.has(card.id)) {
            const withinDoubleTap =
              prevTap !== null &&
              prevTap.cardId === card.id &&
              now - prevTap.time >= 0 &&
              now - prevTap.time <= getDoubleTapIntervalMs();
            if (context.ui.selectedHandIds.size === 1 && canDiscardCard && withinDoubleTap) {
              context.ui.selectedHandIds.clear();
              context.ui.lastRummyTap = null;
              context.callbacks.onAction({ type: 'discard', cardId: card.id });
              return;
            }
            context.ui.selectedHandIds.delete(card.id);
          } else {
            context.ui.selectedHandIds.add(card.id);
          }
          context.render(view);
        },
        onDragCommit: (releaseRect) => {
          if (!canDiscardCard) return;
          context.flight.recordSourceRect(card.id, releaseRect);
          context.ui.selectedHandIds.clear();
          context.ui.lastRummyTap = null;
          context.callbacks.onAction({ type: 'discard', cardId: card.id });
        },
        registerCleanup: (cleanup) => context.cardCleanups.push(cleanup),
      });

      return cardEl;
    }),
  );

  return h('div', { class: 'arena-board' }, [
    h('div', { class: 'arena-strip' }, [
      h('span', { class: 'arena-pill', text: `${tr('Deadwood in hand', 'امتیاز دست')}: ${n(view.deadwood)}` }),
      h('span', { class: 'arena-pill', text: `${tr('Target', 'هدف')}: ${n(view.targetScore)}` }),
    ]),
    pilesRow,
    view.legal.some((action) => action.type === 'pass') ? h('button', {
      class: 'btn btn--ghost', attrs: { type: 'button', 'data-testid': 'action-pass' },
      text: tr('End round', 'پایان دست'),
      on: { click: () => context.callbacks.onAction({ type: 'pass' }) },
    }) : null,
    meldsZone,
    h('div', { class: 'arena-controls' }, controls),
    handBar,
  ]);
}
