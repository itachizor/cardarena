import { h } from '../../../core/dom.js';
import { n } from '../../../core/format.js';
import { renderCardBack, renderCardFace } from '../shared/card-renderer.js';
import { tr } from '../shared/i18n.js';
import type { GameRendererContext } from '../shared/renderer-context.js';
import type { PalaceView } from '@cardarena/games';

export function renderPalace(view: PalaceView, context: GameRendererContext): HTMLElement {
  const legalCardIds = new Set(
    view.legal.filter((a) => a.type === 'playCard').map((a) => String(a.cardId)),
  );
  const canTake = view.legal.some((a) => a.type === 'take');
  const canDrawBlind = view.legal.some((a) => a.type === 'draw');

  const strip = h('div', { class: 'arena-strip', attrs: { 'data-testid': 'palace-strip' } }, [
    h('span', {
      class: 'arena-pill',
      text: `${tr('Stock', 'دسته')}: ${n(view.stockCount)} · ${tr('Central Pile', 'کارت‌های وسط')}: ${n(view.pileCount)}`,
    }),
    h('span', {
      class: 'arena-pill',
      text: tr('2 = Reset · 10 = Burn Pile', '۲ = شروع مجدد · ۱۰ = سوزاندن کل دسته'),
    }),
  ]);

  const guardsZone = h(
    'div',
    { class: 'arena-piles', attrs: { 'data-testid': 'palace-guards-zone', 'data-drop-zone': 'table-center' } },
    [
      h('div', { class: 'arena-pile' }, [
        h('span', { class: 'arena-pile__label', text: `${tr('Pile', 'وسط')} (${n(view.pileCount)})` }),
        view.discardTop
          ? renderCardFace(view.discardTop, { testId: `trick-card-${view.discardTop.id}` })
          : h('div', { class: 'arena-empty-slot', text: tr('Any card', 'هر کارتی') }),
      ]),
      ...view.seats.map((seat) => {
        const up = view.faceUp[seat.seat] ?? [];
        const downCount = view.faceDownCounts[seat.seat] ?? 0;
        return h(
          'div',
          { class: 'arena-pile', attrs: { 'data-testid': `palace-guards-${seat.seat}` } },
          [
            h('span', {
              class: 'arena-pile__label',
              text: `${seat.name}: ${n(up.length)} ${tr('up', 'رو')} / ${n(downCount)} ${tr('blind', 'پشت')}`,
            }),
            h(
              'div',
              { class: 'row', style: { gap: '4px', flexWrap: 'wrap', justifyContent: 'center' } },
              up.length > 0
                ? up.map((c) => renderCardFace(c, { compact: true }))
                : downCount > 0
                  ? [renderCardBack(String(downCount))]
                  : [h('span', { class: 'muted small', text: '—' })],
            ),
          ],
        );
      }),
    ],
  );

  const activeCards =
    view.hand.length > 0 ? view.hand : (view.faceUp[view.you] ?? []);

  const handBar = h(
    'div',
    { class: 'arena-hand', attrs: { 'data-testid': 'player-hand' } },
    activeCards.length > 0
      ? activeCards.map((card) => {
          const isLegal = view.canAct && legalCardIds.has(card.id);
          return context.renderInteractiveHandCard(card, {
            legal: isLegal,
            disabled: !isLegal,
            badge: card.rank === '10' ? 'BURN' : card.rank === '2' ? 'RESET' : undefined,
            onPlay: () => context.callbacks.onAction({ type: 'playCard', cardId: card.id }),
          });
        })
      : Array.from({ length: view.faceDownCounts[view.you] ?? 0 }, (_, idx) =>
          renderCardBack(
            `#${idx + 1}`,
            view.canAct && canDrawBlind ? () => context.callbacks.onAction({ type: 'draw' }) : undefined,
          ),
        ),
  );

  const controls: (HTMLElement | null)[] = [
    context.buildSelectedPlayButton(),
    view.canAct && canDrawBlind
      ? h(
          'button',
          {
            class: 'btn btn--primary btn--sm',
            attrs: { type: 'button', 'data-testid': 'action-draw' },
            on: { click: () => context.callbacks.onAction({ type: 'draw' }) },
          },
          [tr('Flip Blind Palace Card', 'بازی کارت پنهان قصر')],
        )
      : null,
    view.canAct && canTake
      ? h(
          'button',
          {
            class: 'btn btn--ghost btn--sm',
            attrs: { type: 'button', 'data-testid': 'action-take' },
            on: { click: () => context.callbacks.onAction({ type: 'take' }) },
          },
          [tr('Pick Up Pile', 'برداشتن کارت‌های وسط')],
        )
      : null,
  ];

  return h('div', { class: 'arena-board' }, [
    strip,
    guardsZone,
    h('div', { class: 'arena-controls' }, controls),
    handBar,
  ]);
}
