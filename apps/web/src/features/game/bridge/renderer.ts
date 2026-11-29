import { h } from '../../../core/dom.js';
import { n } from '../../../core/format.js';
import { renderCardFace } from '../shared/card-renderer.js';
import { tr } from '../shared/i18n.js';
import type { GameRendererContext } from '../shared/renderer-context.js';
import type { BridgeView } from '@cardarena/games';

export function renderBridge(view: BridgeView, context: GameRendererContext): HTMLElement {
  const legalIds = new Set(view.legalCardIds);
  const compass = ['N', 'E', 'S', 'W'];
  const strainLabel = (strain: unknown): string => {
    const s = String(strain ?? '');
    if (s === 'clubs' || s === 'C') return '♣';
    if (s === 'diamonds' || s === 'D') return '♦';
    if (s === 'hearts' || s === 'H') return '♥';
    if (s === 'spades' || s === 'S') return '♠';
    if (s === 'notrump' || s === 'NT') return 'NT';
    return s;
  };

  const contractStr = view.contract
    ? `${view.contract.level}${strainLabel(view.contract.strain)}${view.contract.doubled === 2 ? 'XX' : view.contract.doubled === 1 ? 'X' : ''} (${compass[view.contract.declarer]})`
    : tr('Auction in progress', 'مزایده در جریان است');

  const vulLabel =
    view.vulnerable[0] && view.vulnerable[1]
      ? 'BOTH'
      : view.vulnerable[0]
        ? 'N–S'
        : view.vulnerable[1]
          ? 'E–W'
          : 'NONE';

  const strip = h('div', { class: 'arena-strip', attrs: { 'data-testid': 'bridge-strip' } }, [
    h('span', {
      class: 'arena-pill',
      text: `${tr('Deal', 'دست')} ${n(view.round)}/${n(view.totalRounds)} · ${tr('Vul', 'آسیب‌پذیری')}: ${vulLabel}`,
    }),
    h('span', {
      class: 'arena-pill',
      attrs: { 'data-testid': 'bridge-contract-pill' },
      text: `${tr('Contract', 'قرارداد')}: ${contractStr}`,
    }),
    h('span', {
      class: 'arena-pill',
      text: `N–S: ${n(view.tricksByTeam[0])} · E–W: ${n(view.tricksByTeam[1])}`,
    }),
  ]);

  let auctionPanel: HTMLElement | null = null;
  if (view.phase === 'auction') {
    const bidActs = view.legal.filter((a) => a.type === 'bridgeBid' && a.callType === 'bid');
    const passAct =
      view.legal.find((a) => a.type === 'bridgeBid' && a.callType === 'pass') ??
      view.legal.find((a) => a.type === 'pass');
    const doubleAct =
      view.legal.find((a) => a.type === 'bridgeBid' && a.callType === 'double') ??
      view.legal.find((a) => a.type === 'double');
    const redoubleAct =
      view.legal.find((a) => a.type === 'bridgeBid' && a.callType === 'redouble') ??
      view.legal.find((a) => a.type === 'redouble');

    const historyChips = view.auctionHistory.map((call) => {
      const who = compass[call.seat] ?? `P${call.seat}`;
      const label =
        call.callType === 'bid'
          ? `${call.level}${strainLabel(call.strain)}`
          : call.callType === 'double'
            ? 'X'
            : call.callType === 'redouble'
              ? 'XX'
              : 'Pass';
      return h('span', { class: 'badge', text: `${who}: ${label}` });
    });

    auctionPanel = h('div', { class: 'arena-bid-bar stack', attrs: { 'data-testid': 'bridge-bidding-box' } }, [
      h('div', {
        class: 'arena-bid-bar__title',
        text: tr('Contract Bridge Auction (1♣ – 7NT)', 'مزایده بریج (۱♣ تا ۷NT)'),
      }),
      historyChips.length > 0
        ? h(
            'div',
            {
              class: 'row',
              style: { gap: '6px', flexWrap: 'wrap', justifyContent: 'center' },
              attrs: { 'data-testid': 'bridge-call-history' },
            },
            historyChips,
          )
        : null,
      view.canAct
        ? h('div', { class: 'arena-bid-bar__buttons' }, [
            passAct
              ? h(
                  'button',
                  {
                    class: 'btn btn--ghost btn--sm',
                    attrs: { type: 'button', 'data-testid': 'bridge-pass' },
                    on: { click: () => context.callbacks.onAction(passAct) },
                  },
                  [tr('Pass', 'پاس')],
                )
              : null,
            doubleAct
              ? h(
                  'button',
                  {
                    class: 'btn btn--danger btn--sm',
                    attrs: { type: 'button', 'data-testid': 'bridge-double' },
                    on: { click: () => context.callbacks.onAction(doubleAct) },
                  },
                  ['Double (X)'],
                )
              : null,
            redoubleAct
              ? h(
                  'button',
                  {
                    class: 'btn btn--primary btn--sm',
                    attrs: { type: 'button', 'data-testid': 'bridge-redouble' },
                    on: { click: () => context.callbacks.onAction(redoubleAct) },
                  },
                  ['Redouble (XX)'],
                )
              : null,
            ...bidActs.slice(0, 10).map((act) =>
              h(
                'button',
                {
                  class: 'btn btn--primary btn--sm',
                  attrs: {
                    type: 'button',
                    'data-testid': `bridge-bid-${act.level}${act.strain}`,
                  },
                  on: { click: () => context.callbacks.onAction(act) },
                },
                [`${act.level}${strainLabel(act.strain)}`],
              ),
            ),
          ])
        : null,
    ]);
  }

  const dummySeat = view.contract?.dummy ?? null;
  const dummyPanel =
    view.dummyHand && dummySeat !== null
      ? h('div', { class: 'arena-pool', attrs: { 'data-testid': 'bridge-dummy-hand' } }, [
          h('div', {
            class: 'arena-pool__label',
            text: `${tr('Dummy Hand', 'دست دامی (یار آشکار)')} (${compass[dummySeat]} · ${view.seats[dummySeat]?.name ?? ''})`,
          }),
          h(
            'div',
            { class: 'arena-pool__cards' },
            view.dummyHand.map((card) => {
              const canPlayDummy =
                view.phase === 'playing' &&
                view.canAct &&
                view.turn === dummySeat &&
                legalIds.has(card.id);
              return renderCardFace(card, {
                compact: true,
                legal: canPlayDummy,
                testId: `dummy-card-${card.id}`,
                onClick: canPlayDummy
                  ? () => context.callbacks.onAction({ type: 'play', cardId: card.id })
                  : undefined,
              });
            }),
          ),
        ])
      : null;

  const trickElements = context.renderTrickTakingElements(view);
  const trickZone = h(
    'div',
    { class: 'arena-trick-mat', attrs: { 'data-testid': 'bridge-trick', 'data-drop-zone': 'table-center' } },
    trickElements.length > 0
      ? trickElements
      : [
          h('span', {
            class: 'muted',
            text:
              view.phase === 'auction'
                ? tr('Complete the auction to begin the 13-trick play phase', 'مزایده را کامل کنید تا بازی ۱۳ دست آغاز شود')
                : tr('Lead a card to start the trick', 'یک کارت برای شروع دست بازی کنید'),
          }),
        ],
  );

  const handBar = h(
    'div',
    { class: 'arena-hand', attrs: { 'data-testid': 'player-hand' } },
    view.hand.map((card) => {
      const isLegal =
        view.phase === 'playing' &&
        view.canAct &&
        view.turn === view.you &&
        legalIds.has(card.id);
      return context.renderInteractiveHandCard(card, {
        legal: isLegal,
        disabled: !isLegal,
        onPlay: () => context.callbacks.onAction({ type: 'play', cardId: card.id }),
      });
    }),
  );

  const playBtn = context.buildSelectedPlayButton();
  const playControls = playBtn ? h('div', { class: 'arena-controls' }, [playBtn]) : null;

  return h('div', { class: 'arena-board' }, [strip, auctionPanel, dummyPanel, trickZone, playControls, handBar]);
}
