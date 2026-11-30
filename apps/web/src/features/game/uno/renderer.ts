import { h } from '../../../core/dom.js';
import { n } from '../../../core/format.js';
import { getActiveLang, suitName } from '../../../core/i18n.js';
import { renderCardBack, renderCardFace } from '../shared/card-renderer.js';
import { tr } from '../shared/i18n.js';
import type { GameRendererContext } from '../shared/renderer-context.js';
import type { UnoView } from '@cardarena/games';
import { SUITS, suitSymbol, unoCardKind } from '@cardarena/games';

export function renderUno(view: UnoView, context: GameRendererContext): HTMLElement {
  const legalIds = new Set(view.legalCardIds);
  const canDraw = view.legal.some((a) => a.type === 'draw');
  const canPass = view.legal.some((a) => a.type === 'pass');
  const catchAct = view.legal.find((a) => a.type === 'catchUno');
  const takeW4 = view.legal.find((a) => a.type === 'take');
  const challengeW4 = view.legal.find((a) => a.type === 'challenge');

  const center = h(
    'div',
    { class: 'arena-piles', attrs: { 'data-drop-zone': 'table-center', 'data-testid': 'play-drop-zone' } },
    [
      h('div', { class: 'arena-pile' }, [
        h('span', { class: 'arena-pile__label', text: `${tr('Stock', 'دسته')} (${n(view.stockCount)})` }),
        renderCardBack(
          String(view.stockCount),
          view.canAct && canDraw ? () => context.callbacks.onAction({ type: 'draw' }) : undefined,
        ),
      ]),
      h('div', { class: 'arena-pile' }, [
        h('span', { class: 'arena-pile__label', text: tr('Top discard', 'کارت رویی') }),
        renderCardFace(view.discardTop, {
          badge:
            unoCardKind(view.discardTop) === 'skip'
              ? 'SKIP'
              : unoCardKind(view.discardTop) === 'reverse'
                ? 'REV'
                : unoCardKind(view.discardTop) === 'drawTwo'
                  ? '+2'
                  : unoCardKind(view.discardTop) === 'wild'
                    ? 'WILD'
                    : unoCardKind(view.discardTop) === 'wildDrawFour'
                      ? '+4'
                      : undefined,
          testId: `trick-card-${view.discardTop.id}`,
        }),
      ]),
      h('div', { class: 'arena-pile' }, [
        h('span', {
          class: 'arena-pile__label',
          text: `${tr('Active Color', 'رنگ/خال فعال')} (${view.direction === 1 ? '↻' : '↺'})`,
        }),
        h('div', {
          class: `arena-suit-ORB arena-suit-ORB--${view.activeSuit}`,
          attrs: { 'data-testid': 'uno-active-suit' },
          text: `${suitSymbol(view.activeSuit)} ${suitName(view.activeSuit, getActiveLang())}`,
        }),
      ]),
    ],
  );

  const w4ChallengeBar =
    view.pendingWildDrawFour && view.canAct
      ? h('div', { class: 'arena-bid-bar', attrs: { 'data-testid': 'uno-w4-bar' } }, [
          h('div', {
            class: 'arena-bid-bar__title',
            text: tr(
              'Wild Draw Four (+4) played against you! Accept +4 or Challenge an illegal bluff:',
              'کارت +۴ وحشی علیه شما بازی شد! +۴ را بپذیرید یا به بلوف غیرقانونی اعتراض کنید:',
            ),
          }),
          h('div', { class: 'arena-bid-bar__buttons' }, [
            takeW4
              ? h(
                  'button',
                  {
                    class: 'btn btn--primary btn--sm',
                    attrs: { type: 'button', 'data-testid': 'uno-take-w4' },
                    on: { click: () => context.callbacks.onAction(takeW4) },
                  },
                  [tr('Accept (+4 cards)', 'پذیرش (+۴ کارت)')],
                )
              : null,
            challengeW4
              ? h(
                  'button',
                  {
                    class: 'btn btn--danger btn--sm',
                    attrs: { type: 'button', 'data-testid': 'uno-challenge-w4' },
                    on: { click: () => context.callbacks.onAction(challengeW4) },
                  },
                  [tr('Challenge Wild +4!', 'اعتراض به +۴ وحشی!')],
                )
              : null,
          ]),
        ])
      : null;

  const wildChooser =
    context.ui.pendingWildCardId && view.canAct
      ? h('div', { class: 'arena-bid-bar', attrs: { 'data-testid': 'uno-wild-picker' } }, [
          h('div', {
            class: 'arena-bid-bar__title',
            text: tr('Choose the active color/suit for your Wild card', 'خال/رنگ جدید را برای کارت وحشی انتخاب کنید'),
          }),
          h(
            'div',
            { class: 'arena-bid-bar__buttons' },
            SUITS.map((suit) =>
              h(
                'button',
                {
                  class: 'btn btn--primary btn--sm',
                  attrs: { type: 'button', 'data-testid': `uno-wild-suit-${suit}` },
                  on: {
                    click: () => {
                      const cardId = context.ui.pendingWildCardId!;
                      context.ui.pendingWildCardId = null;
                      context.callbacks.onAction({
                        type: 'play',
                        cardId,
                        suit,
                        ...(view.hand.length === 2 ? { callUno: true } : {}),
                      });
                    },
                  },
                },
                [`${suitSymbol(suit)} ${suitName(suit, getActiveLang())}`],
              ),
            ),
          ),
        ])
      : null;

  const controls = h('div', { class: 'arena-controls' }, [
    view.canAct && canDraw
      ? h(
          'button',
          {
            class: 'btn btn--primary btn--sm',
            attrs: { type: 'button', 'data-testid': 'uno-draw-btn' },
            on: { click: () => context.callbacks.onAction({ type: 'draw' }) },
          },
          [tr('Draw a card', 'کشیدن کارت')],
        )
      : null,
    view.canAct && canPass
      ? h(
          'button',
          {
            class: 'btn btn--ghost btn--sm',
            attrs: { type: 'button', 'data-testid': 'uno-pass-btn' },
            on: { click: () => context.callbacks.onAction({ type: 'pass' }) },
          },
          [tr('Pass turn', 'رد نوبت')],
        )
      : null,
    view.hand.length <= 2
      ? h(
          'button',
          {
            class: 'btn btn--primary btn--sm',
            attrs: { type: 'button', 'data-testid': 'uno-call-btn' },
            on: { click: () => context.callbacks.onAction({ type: 'callUno' }) },
          },
          [tr('Call UNO!', 'اعلام تک‌کارت (UNO)!')],
        )
      : null,
    catchAct
      ? h(
          'button',
          {
            class: 'btn btn--danger btn--sm',
            attrs: { type: 'button', 'data-testid': 'uno-catch-btn' },
            on: { click: () => context.callbacks.onAction(catchAct) },
          },
          [tr('Catch Missed UNO! (+2)', 'مچ‌گیری نگفتن اونو (+۲)!')],
        )
      : null,
  ]);

  const handBar = h(
    'div',
    { class: 'arena-hand', attrs: { 'data-testid': 'player-hand' } },
    view.hand.map((card) => {
      const isLegal = view.canAct && legalIds.has(card.id);
      const kind = unoCardKind(card);
      const badge =
        kind === 'skip'
          ? 'SKIP'
          : kind === 'reverse'
            ? 'REV'
            : kind === 'drawTwo'
              ? '+2'
              : kind === 'wild'
                ? 'WILD'
                : kind === 'wildDrawFour'
                  ? '+4'
                  : undefined;
      return context.renderInteractiveHandCard(card, {
        legal: isLegal,
        disabled: !isLegal,
        dropTarget: () => center.querySelector<HTMLElement>('[data-testid^="trick-card-"]'),
        badge,
        onPlay: () => {
          if (kind === 'wild' || kind === 'wildDrawFour') {
            context.ui.pendingWildCardId = card.id;
            context.render(view);
          } else {
            context.callbacks.onAction({
              type: 'play',
              cardId: card.id,
              ...(view.hand.length === 2 ? { callUno: true } : {}),
            });
          }
        },
      });
    }),
  );

  const playBtn = context.buildSelectedPlayButton();
  if (playBtn) {
    controls.prepend(playBtn);
  }

  return h('div', { class: 'arena-board' }, [
    center,
    w4ChallengeBar,
    wildChooser,
    controls,
    handBar,
  ]);
}
