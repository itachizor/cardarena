import { bindBoardCardMoves } from '../shared/board-card-moves.js';
import { h } from '../../../core/dom.js';
import { n } from '../../../core/format.js';
import { renderCardBack, renderCardFace } from '../shared/card-renderer.js';
import { tr } from '../shared/i18n.js';
import type { GameRendererContext } from '../shared/renderer-context.js';
import type { Card, PyramidView } from '@cardarena/games';
import { isPyramidCardExposed, pyramidCardValue, pyramidIndex } from '@cardarena/games';

export function renderPyramid(view: PyramidView, context: GameRendererContext): HTMLElement {
  const selectedId = context.ui.selectedHandId;
  const allExposed = view.discardTop ? [...view.exposedCards, view.discardTop] : [...view.exposedCards];
  const selectedCard = selectedId ? allExposed.find((c) => c.id === selectedId) ?? null : null;

  const handleExposedCardClick = (card: Card) => {
    if (!view.canAct) return;
    if (pyramidCardValue(card) === 13) {
      context.ui.selectedHandId = null;
      context.callbacks.onAction({ type: 'pair', cardIds: [card.id] });
      return;
    }
    if (selectedCard && selectedCard.id !== card.id) {
      if (pyramidCardValue(selectedCard) + pyramidCardValue(card) === 13) {
        context.ui.selectedHandId = null;
        context.callbacks.onAction({ type: 'pair', cardIds: [selectedCard.id, card.id] });
        return;
      }
    }
    context.ui.selectedHandId = selectedCard?.id === card.id ? null : card.id;
    context.render(view);
  };

  const strip = h('div', { class: 'arena-strip', attrs: { 'data-testid': 'pyramid-strip' } }, [
    h('span', {
      class: 'arena-pill',
      text: `${tr('Score', 'امتیاز')}: ${n(view.scores[0])} · ${tr('Pyramid Left', 'باقی‌مانده در هرم')}: ${n(view.pyramidRemaining)}/${n(28)}`,
    }),
    h('span', {
      class: 'arena-pill',
      text: `${tr('Stock', 'دسته')}: ${n(view.stockCount)} · ${tr('Recycles', 'بازیافت')}: ${n(view.recyclesLeft)}`,
    }),
  ]);

  const rows = Array.from({ length: 7 }, (_, r) =>
    h(
      'div',
      {
        class: 'row',
        style: { gap: '6px', justifyContent: 'center' },
        attrs: { 'data-testid': `pyramid-row-${r}` },
      },
      Array.from({ length: r + 1 }, (__, c) => {
        const idx = pyramidIndex(r, c);
        const card = view.pyramid[idx] ?? null;
        if (!card) {
          return h('div', { class: 'arena-empty-slot', style: { width: '48px', height: '66px' }, text: '·' });
        }
        const exposed = isPyramidCardExposed(view.pyramid, r, c);
        const canPairWithSelected = Boolean(
          exposed &&
            selectedCard &&
            selectedCard.id !== card.id &&
            pyramidCardValue(selectedCard) + pyramidCardValue(card) === 13,
        );
        return renderCardFace(card, {
          compact: true,
          selected: selectedCard?.id === card.id,
          destination: canPairWithSelected,
          legal: exposed && (pyramidCardValue(card) === 13 || canPairWithSelected || !selectedCard),
          disabled: !exposed,
          badge: exposed ? `${pyramidCardValue(card)}` : undefined,
          testId: `pyramid-card-${card.id}`,
          onClick: exposed ? () => handleExposedCardClick(card) : undefined,
        });
      }),
    ),
  );

  const canDraw = view.legal.some((a) => a.type === 'drawStock');
  const canRecycle = view.legal.some((a) => a.type === 'recycle');
  const canPass = view.legal.some((a) => a.type === 'pass');
  const pairActions = view.legal.filter((a) => a.type === 'pair');

  const wasteRow = h('div', { class: 'arena-piles' }, [
    h('div', { class: 'arena-pile' }, [
      h('span', { class: 'arena-pile__label', text: `${tr('Stock', 'دسته')} (${n(view.stockCount)})` }),
      renderCardBack(
        String(view.stockCount),
        view.canAct && canDraw ? () => context.callbacks.onAction({ type: 'drawStock' }) : undefined,
      ),
    ]),
    h('div', { class: 'arena-pile' }, [
      h('span', { class: 'arena-pile__label', text: tr('Waste Top', 'کارت رو') }),
      view.discardTop
        ? renderCardFace(view.discardTop, {
            compact: true,
            selected: selectedCard?.id === view.discardTop.id,
            destination: Boolean(selectedCard && selectedCard.id !== view.discardTop.id && pyramidCardValue(selectedCard) + pyramidCardValue(view.discardTop) === 13),
            legal: true,
            badge: `${pyramidCardValue(view.discardTop)}`,
            testId: `pyramid-waste-${view.discardTop.id}`,
            onClick: () => handleExposedCardClick(view.discardTop!),
          })
        : h('div', { class: 'arena-empty-slot', text: '—' }),
    ]),
  ]);

  const controls = h('div', { class: 'arena-controls', attrs: { 'data-testid': 'pyramid-controls' } }, [
    ...pairActions.map((act) => {
      const ids = (act.cardIds as readonly string[]) ?? [];
      return h(
        'button',
        {
          class: 'btn btn--primary btn--sm',
          attrs: { type: 'button', 'data-testid': `action-pair-${ids.join('-')}` },
          on: {
            click: () => {
              context.ui.selectedHandId = null;
              context.callbacks.onAction(act);
            },
          },
        },
        [`${tr('Clear 13', 'حذف ۱۳')}: ${ids.join(' + ')}`],
      );
    }),
    view.canAct && canDraw
      ? h(
          'button',
          {
            class: 'btn btn--ghost btn--sm',
            attrs: { type: 'button', 'data-testid': 'pyramid-draw-stock' },
            on: { click: () => context.callbacks.onAction({ type: 'drawStock' }) },
          },
          [tr('Draw Stock', 'کشیدن از دسته')],
        )
      : null,
    view.canAct && canRecycle
      ? h(
          'button',
          {
            class: 'btn btn--ghost btn--sm',
            attrs: { type: 'button', 'data-testid': 'pyramid-recycle' },
            on: { click: () => context.callbacks.onAction({ type: 'recycle' }) },
          },
          [tr('Recycle Waste', 'بازگردانی سوخته')],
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
          [tr('Finish Deal', 'پایان بازی')],
        )
      : null,
  ]);

  const board = h('div', { class: 'arena-board arena-board--solitaire' }, [
    strip,
    h('div', { class: 'stack', attrs: { 'data-testid': 'pyramid-board' } }, rows),
    wasteRow,
    controls,
  ]);
  const cards = new Map(Array.from(board.querySelectorAll<HTMLElement>('[data-card-id]'))
    .map((element) => [element.dataset.cardId, element]));
  bindBoardCardMoves(board, context, allExposed.map((card) => cards.get(card.id)!), function* (card) {
    for (const move of pairActions) {
      const ids = move.cardIds as readonly string[] | undefined;
      if (ids?.length !== 2 || !ids.includes(card.dataset.cardId!)) continue;
      const target = cards.get(ids.find((id) => id !== card.dataset.cardId));
      if (target) yield [target, move] as const;
    }
  }, () => { context.ui.selectedHandId = null; });

  return board;
}
