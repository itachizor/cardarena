import { h } from '../../../core/dom.js';
import { n } from '../../../core/format.js';
import { renderCardFace } from '../shared/card-renderer.js';
import { tr } from '../shared/i18n.js';
import type { GameRendererContext } from '../shared/renderer-context.js';
import type { SnapView } from '@cardarena/games';

export function renderSnap(view: SnapView, context: GameRendererContext): HTMLElement {
  const canFlip = view.legal.some((a) => a.type === 'flip');
  const canSnap = view.legal.some((a) => a.type === 'snap');

  const exposedGrid = h(
    'div',
    {
      class: 'arena-piles',
      attrs: { 'data-testid': 'snap-exposed-piles', 'data-drop-zone': 'table-center' },
    },
    view.seats.map((seat) => {
      const top = view.exposedTops[seat.seat];
      const count = view.exposedCounts[seat.seat] ?? 0;
      const isMatched = view.snapActive && view.matchedRank && top?.rank === view.matchedRank;
      return h('div', { class: 'arena-pile' }, [
        h('span', {
          class: 'arena-pile__label',
          text: `${seat.name} (${n(count)} ${tr('up', 'رو')})`,
        }),
        top
          ? renderCardFace(top, {
              legal: Boolean(isMatched),
              badge: isMatched ? 'SNAP!' : undefined,
              testId: `snap-top-${seat.seat}`,
              onClick: canSnap ? () => context.callbacks.onAction({ type: 'snap' }) : undefined,
            })
          : h('div', { class: 'arena-empty-slot', text: '—' }),
      ]);
    }),
  );

  const controls = h('div', { class: 'arena-controls', style: { justifyContent: 'center', gap: '12px' } }, [
    canFlip
      ? h(
          'button',
          {
            class: 'btn btn--primary',
            attrs: { type: 'button', 'data-testid': 'snap-flip-btn' },
            on: { click: () => context.callbacks.onAction({ type: 'flip' }) },
          },
          [tr('Flip Card', 'رو کردن کارت')],
        )
      : null,
    canSnap
      ? h(
          'button',
          {
            class: `btn ${view.snapActive ? 'btn--primary' : 'btn--ghost'}`,
            attrs: { type: 'button', 'data-testid': 'snap-btn' },
            on: { click: () => context.callbacks.onAction({ type: 'snap' }) },
          },
          [tr('⚡ SNAP!', '⚡ اسنپ (SNAP)!')],
        )
      : null,
  ]);

  return h('div', { class: 'arena-board' }, [
    h('div', { class: 'arena-strip' }, [
      h('span', {
        class: 'arena-pill',
        text: `${tr('Snap Pot', 'بانک جریمه')}: ${n(view.snapPotCount)} · ${view.snapActive ? tr(`MATCHING ${view.matchedRank}s!`, `تطابق رتبه ${view.matchedRank}!`) : tr('Watch for matching top ranks', 'منتظر تطابق رتبه کارت‌های رویی باشید')}`,
      }),
    ]),
    exposedGrid,
    controls,
  ]);
}
