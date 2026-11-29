import { h } from '../../../core/dom.js';
import { n } from '../../../core/format.js';
import { renderCardFace } from './card-renderer.js';
import { tr } from './i18n.js';
import type { GameRendererContext } from './renderer-context.js';
import type { CassinoView, ScopaView } from '@cardarena/games';
import { suitSymbol } from '@cardarena/games';

export function renderFishingTable(view: ScopaView | CassinoView, context: GameRendererContext): HTMLElement {
  const selectedId =
    context.ui.selectedHandId && view.hand.some((c) => c.id === context.ui.selectedHandId)
      ? context.ui.selectedHandId
      : view.hand[0]?.id ?? null;
  const cardActions = view.legal.filter((a) => a.type === 'play' && a.cardId === selectedId);
  const capturableTableIds = new Set(
    cardActions.flatMap((a) => (Array.isArray(a.captureIds) ? (a.captureIds as string[]) : [])),
  );

  const sweepCounts = 'scopas' in view ? view.scopas : view.sweeps;
  const sweepLabel = 'scopas' in view ? tr('Scopas', 'اسکوپا') : tr('Sweeps', 'جارو');

  const strip = h('div', { class: 'arena-strip', attrs: { 'data-testid': `${view.gameId}-strip` } }, [
    h('span', {
      class: 'arena-pill',
      text: `${tr('Score', 'امتیاز')}: ${n(view.scores[0])} – ${n(view.scores[1])}`,
    }),
    h('span', {
      class: 'arena-pill',
      text: `${tr('Stock', 'دسته')}: ${n(view.stockCount)}`,
    }),
    h('span', {
      class: 'arena-pill',
      text: `${sweepLabel}: ${n(sweepCounts[0])} – ${n(sweepCounts[1])}`,
    }),
  ]);

  const poolCards =
    view.table.length > 0
      ? h(
          'div',
          { class: 'arena-pool__cards', attrs: { 'data-testid': `${view.gameId}-table-cards` } },
          view.table.map((card) =>
            renderCardFace(card, {
              legal: capturableTableIds.has(card.id),
              selected: context.ui.selectedTableIds.has(card.id),
              testId: `table-card-${card.id}`,
              onClick: () => {
                if (context.ui.selectedTableIds.has(card.id)) context.ui.selectedTableIds.delete(card.id);
                else context.ui.selectedTableIds.add(card.id);
                context.render(view);
              },
            }),
          ),
        )
      : h('div', { class: 'arena-empty-felt', text: tr('Table is clear!', 'زمین خالی است!') });

  const actionButtons: HTMLElement[] = [];
  if (view.canAct && selectedId) {
    const handCard = view.hand.find((c) => c.id === selectedId);
    for (const act of cardActions) {
      const capIds = (act.captureIds as readonly string[] | undefined) ?? [];
      if (capIds.length === 0) {
        actionButtons.push(
          h(
            'button',
            {
              class: 'btn btn--ghost btn--sm',
              attrs: { type: 'button', 'data-testid': 'fishing-trail-btn' },
              on: {
                click: () => {
                  context.ui.selectedHandId = null;
                  context.ui.selectedTableIds.clear();
                  context.callbacks.onAction(act);
                },
              },
            },
            [
              tr(
                `Place ${handCard ? `${handCard.rank}${suitSymbol(handCard.suit)}` : selectedId} on table`,
                `گذاشتن ${handCard ? `${handCard.rank}${suitSymbol(handCard.suit)}` : selectedId} روی زمین`,
              ),
            ],
          ),
        );
      } else {
        const labels = capIds
          .map((id) => {
            const tc = view.table.find((t) => t.id === id);
            return tc ? `${tc.rank}${suitSymbol(tc.suit)}` : id;
          })
          .join(' + ');
        actionButtons.push(
          h(
            'button',
            {
              class: 'btn btn--primary btn--sm',
              attrs: { type: 'button', 'data-testid': 'fishing-capture-btn' },
              on: {
                click: () => {
                  context.ui.selectedHandId = null;
                  context.ui.selectedTableIds.clear();
                  context.callbacks.onAction(act);
                },
              },
            },
            [
              tr(
                `Capture ${labels} with ${handCard ? `${handCard.rank}${suitSymbol(handCard.suit)}` : selectedId}`,
                `گرفتن ${labels} با ${handCard ? `${handCard.rank}${suitSymbol(handCard.suit)}` : selectedId}`,
              ),
            ],
          ),
        );
      }
    }
  }

  const handBar = h(
    'div',
    { class: 'arena-hand', attrs: { 'data-testid': 'player-hand' } },
    view.hand.map((card) => {
      const moves = view.legal.filter((a) => a.type === 'play' && a.cardId === card.id);
      const hasCapture = moves.some(
        (a) => Array.isArray(a.captureIds) && (a.captureIds as readonly string[]).length > 0,
      );
      return context.renderInteractiveHandCard(card, {
        selected: card.id === selectedId,
        legal: view.canAct && moves.length > 0,
        disabled: !view.canAct || moves.length === 0,
        badge: hasCapture ? tr('Capture', 'شکار') : undefined,
        onSelect: () => {
          context.ui.selectedHandId = card.id;
          context.render(view);
        },
        onPlay: () => {
          const firstMove = moves[0];
          if (firstMove) {
            context.ui.selectedHandId = null;
            context.ui.selectedTableIds.clear();
            context.callbacks.onAction(firstMove);
          }
        },
      });
    }),
  );

  return h('div', { class: 'arena-board' }, [
    strip,
    h(
      'div',
      { class: 'arena-pool', attrs: { 'data-drop-zone': 'table-center', 'data-testid': 'play-drop-zone' } },
      [
        h('div', {
          class: 'arena-pool__label',
          text: tr('Table Cards — select a hand card to see capture options', 'کارت‌های روی زمین — یک کارت از دست انتخاب کنید'),
        }),
        poolCards,
      ],
    ),
    h('div', { class: 'arena-controls' }, actionButtons),
    handBar,
  ]);
}
