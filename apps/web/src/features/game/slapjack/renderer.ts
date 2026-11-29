import { h } from '../../../core/dom.js';
import { n } from '../../../core/format.js';
import { renderCardFace } from '../shared/card-renderer.js';
import { tr } from '../shared/i18n.js';
import type { GameRendererContext } from '../shared/renderer-context.js';
import type { SlapjackView } from '@cardarena/games';

export function renderSlapjack(view: SlapjackView, context: GameRendererContext): HTMLElement {
  const canFlip = view.legal.some((a) => a.type === 'flip');
  const canSlap = view.legal.some((a) => a.type === 'slap');

  const centerPile = h(
    'div',
    { class: 'arena-pool stack', style: { alignItems: 'center' }, attrs: { 'data-testid': 'slapjack-center-pile' } },
    [
      h('div', {
        class: 'arena-pool__label',
        text: `${tr('Center Pile', 'دسته وسط')}: ${n(view.centerCount)} ${tr('cards', 'کارت')}${view.slapWindowOpen ? ` · ${tr('JACK! SLAP NOW!', 'سرباز! همین حالا بزن!')}` : ''}`,
      }),
      view.centerTop
        ? renderCardFace(view.centerTop, {
            legal: view.slapWindowOpen,
            badge: view.slapWindowOpen ? 'SLAP!' : undefined,
            testId: 'slapjack-top-card',
            onClick: canSlap ? () => context.callbacks.onAction({ type: 'slap' }) : undefined,
          })
        : h('div', { class: 'arena-empty-slot', text: tr('Empty', 'خالی') }),
      h('div', { class: 'row', style: { gap: '12px', justifyContent: 'center', marginTop: '8px' } }, [
        canFlip
          ? h(
              'button',
              {
                class: 'btn btn--primary',
                attrs: { type: 'button', 'data-testid': 'slapjack-flip-btn' },
                on: { click: () => context.callbacks.onAction({ type: 'flip' }) },
              },
              [tr('Flip Next Card', 'رو کردن کارت بعدی')],
            )
          : null,
        canSlap
          ? h(
              'button',
              {
                class: `btn ${view.slapWindowOpen ? 'btn--primary' : 'btn--ghost'}`,
                attrs: { type: 'button', 'data-testid': 'slapjack-slap-btn' },
                on: { click: () => context.callbacks.onAction({ type: 'slap' }) },
              },
              [tr('👋 SLAP PILE!', '👋 ضربه روی دسته (SLAP)!')],
            )
          : null,
      ]),
    ],
  );

  return h('div', { class: 'arena-board' }, [centerPile]);
}
