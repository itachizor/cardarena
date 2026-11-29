import { h } from '../../../core/dom.js';
import { n } from '../../../core/format.js';
import { renderCardFace } from '../shared/card-renderer.js';
import { tr } from '../shared/i18n.js';
import type { GameRendererContext } from '../shared/renderer-context.js';
import type { Rummy500View } from '@cardarena/games';

export function renderRummy500(view: Rummy500View, context: GameRendererContext): HTMLElement {
  const canDrawStock = view.legal.some((a) => a.type === 'drawStock');
  const pickupActions = view.legal.filter(
    (a) => a.type === 'drawDiscard' || a.type === 'pickupDiscard',
  );
  const meldActions = view.legal.filter((a) => a.type === 'meld');
  const layoffActions = view.legal.filter((a) => a.type === 'layoff');
  const discardActions = view.legal.filter((a) => a.type === 'discard');

  const strip = h('div', { class: 'arena-strip', attrs: { 'data-testid': 'rummy500-strip' } }, [
    h('span', {
      class: 'arena-pill',
      text: `${tr('Round', 'دور')} ${n(view.round)} · ${tr('Target', 'هدف')}: ${n(view.targetScore)}`,
    }),
    h('span', {
      class: 'arena-pill',
      text: `${tr('Stock', 'دسته')}: ${n(view.stockCount)} · ${tr('Discard Pile', 'کارت‌های سوخته')}: ${n(view.discard.length)}`,
    }),
  ]);

  const discardRow = h(
    'div',
    { class: 'arena-pool', attrs: { 'data-testid': 'rummy500-discard-pile', 'data-drop-zone': 'table-center' } },
    [
      h('div', {
        class: 'arena-pool__label',
        text: tr(
          'Visible Discard Line (click any legal card to pick it up + all cards above it and meld immediately)',
          'ردیف کارت‌های سوخته (با کلیک روی هر کارت مجاز، آن کارت و کارت‌های رویی را بردارید و فوراً مِلد کنید)',
        ),
      }),
      h('div', { class: 'arena-pool__cards' }, [
        view.canAct && canDrawStock
          ? h(
              'button',
              {
                class: 'btn btn--primary btn--sm',
                attrs: { type: 'button', 'data-testid': 'rummy500-draw-stock' },
                on: { click: () => context.callbacks.onAction({ type: 'drawStock' }) },
              },
              [`${tr('Draw Stock', 'کشیدن از دسته')} (${n(view.stockCount)})`],
            )
          : null,
        ...view.discard.map((card, idx) => {
          const pickupAct = pickupActions.find(
            (a) => Number(a.pickupIndex ?? a.discardIndex) === idx,
          );
          return renderCardFace(card, {
            compact: true,
            legal: Boolean(view.canAct && pickupAct),
            badge: pickupAct ? tr('Pick+Meld', 'بردار+مِلد') : undefined,
            testId: `rummy500-discard-${idx}`,
            onClick:
              view.canAct && pickupAct ? () => context.callbacks.onAction(pickupAct) : undefined,
          });
        }),
      ]),
    ],
  );

  const meldsZone = h(
    'div',
    { class: 'arena-melds', attrs: { 'data-testid': 'rummy500-melds' } },
    view.melds.length === 0
      ? [h('p', { class: 'muted', text: tr('No table melds yet.', 'هنوز مِلدی روی میز ثبت نشده است.') })]
      : view.melds.map((meld) => {
          const matchingLayoff = layoffActions.find((l) => l.meldId === meld.id);
          return h('div', { class: 'arena-meld-group' }, [
            h(
              'div',
              { class: 'arena-meld-group__cards' },
              meld.cards.map((c) => renderCardFace(c, { compact: true })),
            ),
            view.canAct && matchingLayoff
              ? h(
                  'button',
                  {
                    class: 'btn btn--ghost btn--sm',
                    attrs: { type: 'button', 'data-testid': `rummy500-layoff-${meld.id}` },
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
    for (const m of meldActions.slice(0, 4)) {
      controls.push(
        h(
          'button',
          {
            class: 'btn btn--primary btn--sm',
            attrs: { type: 'button', 'data-testid': 'rummy500-meld-btn' },
            on: { click: () => context.callbacks.onAction(m) },
          },
          [tr(`Meld (${(m.cardIds as readonly string[]).join(', ')})`, `مِلد (${(m.cardIds as readonly string[]).join(', ')})`)],
        ),
      );
    }
    if (discardActions.length > 0) {
      const chosen =
        discardActions.find((d) => d.cardId === context.ui.selectedHandId) ?? discardActions[0]!;
      controls.push(
        h(
          'button',
          {
            class: 'btn btn--primary btn--sm',
            attrs: { type: 'button', 'data-testid': 'rummy500-discard-btn' },
            on: { click: () => context.callbacks.onAction(chosen) },
          },
          [tr(`Discard ${String(chosen.cardId)}`, `سوزاندن ${String(chosen.cardId)}`)],
        ),
      );
    }
  }

  const discardIds = new Set(discardActions.map((d) => String(d.cardId)));
  const handBar = h(
    'div',
    { class: 'arena-hand', attrs: { 'data-testid': 'player-hand' } },
    view.hand.map((card) => {
      const canDiscard = view.canAct && view.step === 'play' && discardIds.has(card.id);
      return context.renderInteractiveHandCard(card, {
        legal: canDiscard,
        disabled: !view.canAct,
        onSelect: () => {
          context.ui.selectedHandId = card.id;
          context.render(view);
        },
        onPlay: () => {
          if (canDiscard) {
            context.callbacks.onAction({ type: 'discard', cardId: card.id });
          }
        },
      });
    }),
  );

  return h('div', { class: 'arena-board' }, [
    strip,
    discardRow,
    meldsZone,
    h('div', { class: 'arena-controls' }, controls),
    handBar,
  ]);
}
