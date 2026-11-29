import { h } from '../../../core/dom.js';
import { n } from '../../../core/format.js';
import { renderCardBack, renderCardFace } from '../shared/card-renderer.js';
import { tr } from '../shared/i18n.js';
import type { GameRendererContext } from '../shared/renderer-context.js';
import type { CribbageView } from '@cardarena/games';

export function renderCribbage(view: CribbageView, context: GameRendererContext): HTMLElement {
  const isCribPhase = view.phase === 'discardCrib';
  const canPass = view.legal.some((a) => a.type === 'pass');
  const legalCardIds = new Set(
    view.legal
      .filter((a) => a.type === 'discard' || a.type === 'playCard')
      .map((a) => String(a.cardId)),
  );

  const strip = h('div', { class: 'arena-strip', attrs: { 'data-testid': 'cribbage-strip' } }, [
    h('span', {
      class: 'arena-pill',
      text: `${tr('Hand', 'دست')} ${n(view.round)} · ${view.seats[0]?.name ?? 'P1'}: ${n(view.scores[0])} / ${n(view.targetScore)} · ${view.seats[1]?.name ?? 'P2'}: ${n(view.scores[1])} / ${n(view.targetScore)}`,
    }),
    h('span', {
      class: 'arena-pill',
      text: `${tr('Dealer', 'دیلر')}: ${view.seats[view.dealer]?.name ?? ''} · ${tr('Crib', 'کریب')}: ${n(view.cribCount)}/${n(4)} · ${tr('Count', 'شمارش')}: ${n(view.pegCount)}/${n(31)}`,
    }),
  ]);

  const boardCenter = h(
    'div',
    { class: 'arena-piles', attrs: { 'data-testid': 'cribbage-board', 'data-drop-zone': 'table-center' } },
    [
      h('div', { class: 'arena-pile' }, [
        h('span', { class: 'arena-pile__label', text: tr('Starter Cut', 'کارت استارتر') }),
        view.starter
          ? renderCardFace(view.starter, { compact: true, testId: 'cribbage-starter-card' })
          : renderCardBack('CUT'),
      ]),
      h('div', { class: 'arena-pile' }, [
        h('span', {
          class: 'arena-pile__label',
          text: `${tr('Crib', 'گهواره')} (${n(view.cribCount)}/${n(4)})`,
        }),
        renderCardBack(`${view.cribCount}/4`),
      ]),
      h('div', { class: 'arena-pile' }, [
        h('span', {
          class: 'arena-pile__label',
          text: `${tr('Pegging Series', 'کارت‌های شمارش')} (${n(view.pegCount)}/${n(31)})`,
        }),
        h(
          'div',
          { class: 'row', style: { gap: '4px', flexWrap: 'wrap', justifyContent: 'center' } },
          view.pegSeries.length > 0
            ? view.pegSeries.map((c) => renderCardFace(c, { compact: true }))
            : [h('span', { class: 'muted small', text: isCribPhase ? tr('Discard 2 to Crib first', 'ابتدا ۲ کارت به کریب بفرستید') : '0 / 31' })],
        ),
      ]),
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
        verb: isCribPhase ? 'discard' : 'play',
        onPlay: () =>
          context.callbacks.onAction({
            type: isCribPhase ? 'discard' : 'playCard',
            cardId: card.id,
          }),
      });
    }),
  );

  const controls = h('div', { class: 'arena-controls', attrs: { 'data-testid': 'cribbage-controls' } }, [
    context.buildSelectedPlayButton(isCribPhase ? 'discard' : 'play'),
    view.canAct && canPass
      ? h(
          'button',
          {
            class: 'btn btn--ghost btn--sm',
            attrs: { type: 'button', 'data-testid': 'action-pass' },
            on: { click: () => context.callbacks.onAction({ type: 'pass' }) },
          },
          [tr('Call "Go!" (Pass)', 'اعلام «گو!» (پاس)')],
        )
      : null,
  ]);

  const target = Math.max(1, view.targetScore || 121);
  const p0Pct = Math.min(100, Math.round(((view.scores[0] ?? 0) / target) * 100));
  const p1Pct = Math.min(100, Math.round(((view.scores[1] ?? 0) / target) * 100));
  const pegboard = h('div', { class: 'cribbage-pegboard', attrs: { 'data-testid': 'cribbage-pegboard' } }, [
    h('div', { class: 'cribbage-pegboard__lane' }, [
      h('span', { class: 'cribbage-pegboard__name', text: `${view.seats[0]?.name ?? 'P1'} (${n(view.scores[0] ?? 0)}/${n(target)})` }),
      h('div', { class: 'cribbage-pegboard__track' }, [
        h('div', { class: 'cribbage-pegboard__fill cribbage-pegboard__fill--gold', style: { width: `${p0Pct}%` } }),
        h('span', { class: 'cribbage-pegboard__peg cribbage-pegboard__peg--gold', style: { insetInlineStart: `${p0Pct}%` } }),
      ]),
    ]),
    h('div', { class: 'cribbage-pegboard__lane' }, [
      h('span', { class: 'cribbage-pegboard__name', text: `${view.seats[1]?.name ?? 'P2'} (${n(view.scores[1] ?? 0)}/${n(target)})` }),
      h('div', { class: 'cribbage-pegboard__track' }, [
        h('div', { class: 'cribbage-pegboard__fill cribbage-pegboard__fill--ruby', style: { width: `${p1Pct}%` } }),
        h('span', { class: 'cribbage-pegboard__peg cribbage-pegboard__peg--ruby', style: { insetInlineStart: `${p1Pct}%` } }),
      ]),
    ]),
  ]);

  return h('div', { class: 'arena-board' }, [strip, pegboard, boardCenter, controls, handBar]);
}
