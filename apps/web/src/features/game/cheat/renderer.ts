import { h } from '../../../core/dom.js';
import { n } from '../../../core/format.js';
import { renderCardBack } from '../shared/card-renderer.js';
import { tr } from '../shared/i18n.js';
import type { GameRendererContext } from '../shared/renderer-context.js';
import type { CheatView, GameAction } from '@cardarena/games';

export function renderCheat(view: CheatView, context: GameRendererContext): HTMLElement {
  const canChallenge = view.legal.some((a) => a.type === 'challenge');
  const claimActions = new Map<string, GameAction>();
  for (const act of view.legal) {
    if (act.type === 'claim' && typeof act.cardId === 'string') {
      claimActions.set(act.cardId, act);
    }
  }

  const strip = h('div', { class: 'arena-strip', attrs: { 'data-testid': 'cheat-strip' } }, [
    h('span', {
      class: 'arena-pill',
      attrs: { 'data-testid': 'cheat-required-rank' },
      text: `${tr('Required Rank to Claim', 'رتبه الزامی برای ادعا')}: ${view.requiredRank}`,
    }),
    h('span', {
      class: 'arena-pill',
      text: `${tr('Face-Down Challenge Pile', 'دسته کارت‌های وسط')}: ${n(view.pileCount)}`,
    }),
  ]);

  const lastClaimBanner = view.lastClaimSummary
    ? h('div', { class: 'arena-callout', attrs: { 'data-testid': 'cheat-last-claim' } }, [
        h('span', {
          text: tr(
            `${view.seats[view.lastClaimSummary.seat]?.name ?? ''} claimed ${view.lastClaimSummary.declaredRank} — play next rank or Challenge!`,
            `${view.seats[view.lastClaimSummary.seat]?.name ?? ''} ادعای کارت ${view.lastClaimSummary.declaredRank} کرد — کارت بعدی را بازی کنید یا اعتراض (بلوف) بزنید!`,
          ),
        }),
      ])
    : null;

  const center = h(
    'div',
    { class: 'arena-piles', attrs: { 'data-testid': 'cheat-center', 'data-drop-zone': 'table-center' } },
    [
      h('div', { class: 'arena-pile' }, [
        h('span', { class: 'arena-pile__label', text: `${tr('Pile', 'دسته وسط')} (${n(view.pileCount)})` }),
        renderCardBack(String(view.pileCount)),
      ]),
      h('div', { class: 'arena-pile' }, [
        h('span', { class: 'arena-pile__label', text: tr('Must Claim Rank', 'رتبه ادعا') }),
        h('div', {
          class: 'arena-suit-ORB',
          text: `${view.requiredRank}`,
        }),
      ]),
    ],
  );

  const handBar = h(
    'div',
    { class: 'arena-hand', attrs: { 'data-testid': 'player-hand' } },
    view.hand.map((card) => {
      const claimAct = claimActions.get(card.id);
      const isLegal = Boolean(view.canAct && claimAct);
      return context.renderInteractiveHandCard(card, {
        legal: isLegal,
        disabled: !isLegal,
        badge: card.rank === view.requiredRank ? tr('Truth', 'راست') : tr('Bluff', 'بلوف'),
        onPlay: () => {
          if (claimAct) context.callbacks.onAction(claimAct);
        },
      });
    }),
  );

  const controls = h('div', { class: 'arena-controls', attrs: { 'data-testid': 'cheat-controls' } }, [
    context.buildSelectedPlayButton(),
    view.canAct && canChallenge
      ? h(
          'button',
          {
            class: 'btn btn--danger btn--sm',
            attrs: { type: 'button', 'data-testid': 'action-challenge' },
            on: { click: () => context.callbacks.onAction({ type: 'challenge' }) },
          },
          [tr('Challenge! (Call Bluff)', 'اعتراض! (افشای بلوف)')],
        )
      : null,
  ]);

  return h('div', { class: 'arena-board' }, [strip, lastClaimBanner, center, controls, handBar]);
}
