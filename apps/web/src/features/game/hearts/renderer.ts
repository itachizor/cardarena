import { h } from '../../../core/dom.js';
import { n } from '../../../core/format.js';
import { renderCardFace } from '../shared/card-renderer.js';
import { tr } from '../shared/i18n.js';
import type { GameRendererContext } from '../shared/renderer-context.js';
import type { HeartsView } from '@cardarena/games';

export function renderHearts(view: HeartsView, context: GameRendererContext): HTMLElement {
  const legalIds = new Set(view.legalCardIds);
  const chosenPass = [...context.ui.selectedHandIds];

  const strip = h('div', { class: 'arena-strip' }, [
    h('span', {
      class: 'arena-pill',
      text: `${tr('Trick', 'دست')} ${n(view.trickNumber)}/${n(13)} · ${view.heartsBroken ? tr('♥ Hearts broken', '♥ دل شکسته شد') : tr('♥ Hearts unbroken', '♥ دل نشکسته')}`,
    }),
    h('span', {
      class: 'arena-pill',
      text: `${tr('Lowest score wins (limit', 'کمترین امتیاز برنده است (سقف')} ${n(view.targetScore)})`,
    }),
  ]);

  const passBar =
    view.phase === 'passing' && view.canAct
      ? h('div', { class: 'arena-bid-bar', attrs: { 'data-testid': 'hearts-pass-bar' } }, [
          h('div', {
            class: 'arena-bid-bar__title',
            text: tr(
              `Choose 3 cards to pass ${view.passDirection} (${chosenPass.length}/3 selected)`,
              `۳ کارت برای پاس (${view.passDirection}) انتخاب کنید (${n(chosenPass.length)} از ${n(3)})`,
            ),
          }),
          h('div', { class: 'row', style: { gap: '8px', justifyContent: 'center' } }, [
            h(
              'button',
              {
                class: 'btn btn--primary btn--sm',
                attrs: {
                  type: 'button',
                  'data-testid': 'hearts-confirm-pass',
                  ...(chosenPass.length !== 3 ? { disabled: true } : {}),
                },
                on: {
                  click: () => {
                    context.ui.selectedHandIds.clear();
                    context.callbacks.onAction({ type: 'pass', cardIds: chosenPass });
                  },
                },
              },
              [tr('Pass selected 3 cards', 'ارسال ۳ کارت انتخابی')],
            ),
            h(
              'button',
              {
                class: 'btn btn--ghost btn--sm',
                attrs: { type: 'button', 'data-testid': 'hearts-auto-pass' },
                on: {
                  click: () => {
                    context.ui.selectedHandIds.clear();
                    const fallback = view.legal[0];
                    if (fallback) context.callbacks.onAction(fallback);
                  },
                },
              },
              [tr('Auto-pick 3', 'انتخاب خودکار ۳ کارت')],
            ),
          ]),
        ])
      : null;

  const heartsTrickElements = context.renderTrickTakingElements(view);
  const trickZone = h(
    'div',
    { class: 'arena-trick-mat', attrs: { 'data-testid': 'hearts-trick', 'data-drop-zone': 'table-center' } },
    heartsTrickElements.length > 0
      ? heartsTrickElements
      : [h('span', { class: 'muted', text: tr('2♣ leads the first trick; avoid ♥ and Q♠', '۲ خاج شروع‌کننده است؛ از دل و بی‌بی پیک دوری کنید') })],
  );

  const handBar = h(
    'div',
    { class: 'arena-hand', attrs: { 'data-testid': 'player-hand' } },
    view.hand.map((card) => {
      if (view.phase === 'passing') {
        return renderCardFace(card, {
          selected: context.ui.selectedHandIds.has(card.id),
          legal: view.canAct,
          testId: `hand-card-${card.id}`,
          onClick: () => {
            if (!view.canAct) return;
            if (context.ui.selectedHandIds.has(card.id)) context.ui.selectedHandIds.delete(card.id);
            else if (context.ui.selectedHandIds.size < 3) context.ui.selectedHandIds.add(card.id);
            context.render(view);
          },
        });
      }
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

  return h('div', { class: 'arena-board' }, [strip, passBar, trickZone, playControls, handBar]);
}
