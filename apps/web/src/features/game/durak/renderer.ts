import { h } from '../../../core/dom.js';
import { n } from '../../../core/format.js';
import { renderCardFace } from '../shared/card-renderer.js';
import { tr } from '../shared/i18n.js';
import type { GameRendererContext } from '../shared/renderer-context.js';
import type { DurakView } from '@cardarena/games';
import { suitSymbol } from '@cardarena/games';

export function renderDurak(view: DurakView, context: GameRendererContext): HTMLElement {
  const canTake = view.legal.some((a) => a.type === 'take');
  const canPass = view.legal.some((a) => a.type === 'pass');
  const legalCardIds = new Set(
    view.legal.filter((a) => a.type === 'playCard').map((a) => String(a.cardId)),
  );

  const strip = h('div', { class: 'arena-strip', attrs: { 'data-testid': 'durak-strip' } }, [
    h('span', {
      class: 'arena-pill',
      text: `${tr('Trump', 'حکم')}: ${suitSymbol(view.trumpSuit)} · ${tr('Talon', 'دسته')}: ${n(view.talonCount)}`,
    }),
    h('span', {
      class: 'arena-pill',
      text: `${tr('Attacker', 'مهاجم')}: ${view.seats[view.attacker]?.name ?? ''} → ${tr('Defender', 'مدافع')}: ${view.seats[view.defender]?.name ?? ''}`,
    }),
  ]);

  const boutNodes =
    view.bout.length > 0
      ? view.bout.map((pair, idx) =>
          h('div', { class: 'arena-trick-play', attrs: { 'data-testid': `durak-bout-pair-${idx}` } }, [
            renderCardFace(pair.attack, { compact: true, testId: `durak-attack-${pair.attack.id}` }),
            pair.defense
              ? renderCardFace(pair.defense, {
                  compact: true,
                  badge: '✓',
                  testId: `durak-defense-${pair.defense.id}`,
                })
              : h('span', { class: 'badge badge--warn', text: tr('Defend!', 'دفاع کنید!') }),
          ]),
        )
      : [
          h('span', {
            class: 'muted',
            text: tr(
              'Bout is clear — Attacker leads a card to start the bout',
              'میدان نبرد خالی است — مهاجم یک کارت برای شروع حمله بازی کند',
            ),
          }),
        ];

  const center = h(
    'div',
    {
      class: 'arena-trick-mat',
      attrs: { 'data-testid': 'durak-center', 'data-drop-zone': 'table-center' },
    },
    [
      h('div', { class: 'arena-trick-play', attrs: { 'data-testid': 'durak-talon' } }, [
        renderCardFace(view.trumpCard, { compact: true, testId: 'durak-trump-card' }),
        h('span', {
          class: 'arena-trick-play__who',
          text: `${tr('Trump', 'حکم')} · ${n(view.talonCount)} ${tr('left', 'باقی')}`,
        }),
      ]),
      ...boutNodes,
    ],
  );

  const handBar = h(
    'div',
    { class: 'arena-hand', attrs: { 'data-testid': 'player-hand' } },
    view.hand.map((card) => {
      const isLegal = view.canAct && legalCardIds.has(card.id);
      return context.renderInteractiveHandCard(card, {
        legal: isLegal,
        disabled: !isLegal,
        dropTarget: () => {
          const attack = view.bout.find((pair) => !pair.defense)?.attack;
          return attack
            ? center.querySelector<HTMLElement>(`[data-testid="durak-attack-${attack.id}"]`)
            : center;
        },
        onPlay: () => context.callbacks.onAction({ type: 'playCard', cardId: card.id }),
      });
    }),
  );

  const controls: (HTMLElement | null)[] = [
    context.buildSelectedPlayButton(),
    view.canAct && canTake
      ? h(
          'button',
          {
            class: 'btn btn--ghost btn--sm',
            attrs: { type: 'button', 'data-testid': 'action-take' },
            on: { click: () => context.callbacks.onAction({ type: 'take' }) },
          },
          [tr('Take Bout Cards', 'برداشتن کارت‌های نبرد')],
        )
      : null,
    view.canAct && canPass
      ? h(
          'button',
          {
            class: 'btn btn--ghost btn--sm',
            attrs: { type: 'button', 'data-testid': 'action-pass' },
            on: { click: () => context.callbacks.onAction({ type: 'pass' }) },
          },
          [tr('End Bout (Bitó)', 'پایان حمله (بیتو)')],
        )
      : null,
  ];

  return h('div', { class: 'arena-board' }, [
    strip,
    center,
    h('div', { class: 'arena-controls', attrs: { 'data-testid': 'durak-controls' } }, controls),
    handBar,
  ]);
}
