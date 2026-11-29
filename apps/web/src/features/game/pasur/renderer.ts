import { h } from '../../../core/dom.js';
import { n } from '../../../core/format.js';
import { renderCardFace } from '../shared/card-renderer.js';
import { tr } from '../shared/i18n.js';
import type { GameRendererContext } from '../shared/renderer-context.js';
import type { PasurView } from '@cardarena/games';
import { suitSymbol } from '@cardarena/games';

export function renderPasur(view: PasurView, context: GameRendererContext): HTMLElement {
  const selectedId = context.ui.selectedHandId ?? view.hand[0]?.id ?? null;
  const captureSets = selectedId ? view.optionsByCard[selectedId] ?? [] : [];
  const capturableTableIds = new Set(captureSets.flat());

  const statsStrip = h('div', { class: 'arena-strip' }, [
    h('span', {
      class: 'arena-pill',
      text: `${tr('Score', 'امتیاز')}: ${n(view.scores[0])} – ${n(view.scores[1])} (${tr('Target', 'هدف')} ${n(view.targetScore)})`,
    }),
    h('span', {
      class: 'arena-pill',
      text: `${tr('Deal', 'پخش')} ${n(view.subDeal)}/${n(view.totalSubDeals)} · ${tr('Stock', 'دسته')} ${n(view.stockCount)}`,
    }),
    h('span', {
      class: 'arena-pill',
      text: `${tr('Clubs', 'خاج')}: ${n(view.clubCounts[0])}–${n(view.clubCounts[1])} · ${tr('Suris', 'سور')}: ${n(view.suris[0])}–${n(view.suris[1])}`,
    }),
  ]);

  const poolCards =
    view.table.length > 0
      ? h(
          'div',
          { class: 'arena-pool__cards', attrs: { 'data-testid': 'pasur-table-cards' } },
          view.table.map((card) =>
            renderCardFace(card, {
              legal: capturableTableIds.has(card.id),
              selected: context.ui.selectedTableIds.has(card.id),
              onClick: () => {
                if (context.ui.selectedTableIds.has(card.id)) context.ui.selectedTableIds.delete(card.id);
                else context.ui.selectedTableIds.add(card.id);
                context.render(view);
              },
            }),
          ),
        )
      : h('div', { class: 'arena-empty-felt', text: tr('Table is clear — watch for a Suri!', 'زمین خالی است — فرصت سور!') });

  const actionButtons: HTMLElement[] = [];
  if (view.canAct && selectedId) {
    const card = view.hand.find((c) => c.id === selectedId)!;
    if (captureSets.length === 0) {
      actionButtons.push(
        h(
          'button',
          {
            class: 'btn btn--primary',
            attrs: { type: 'button', 'data-testid': 'pasur-trail-btn' },
            on: {
              click: () => {
                context.ui.selectedHandId = null;
                context.ui.selectedTableIds.clear();
                context.callbacks.onAction({ type: 'play', cardId: card.id, captureIds: [] });
              },
            },
          },
          [tr(`Place ${card.rank}${suitSymbol(card.suit)} on table`, `گذاشتن ${card.rank}${suitSymbol(card.suit)} روی زمین`)],
        ),
      );
    } else {
      for (const subset of captureSets) {
        const labels = subset
          .map((id) => {
            const tc = view.table.find((t) => t.id === id);
            return tc ? `${tc.rank}${suitSymbol(tc.suit)}` : id;
          })
          .join(' + ');
        actionButtons.push(
          h(
            'button',
            {
              class: 'btn btn--primary',
              attrs: { type: 'button', 'data-testid': 'pasur-capture-btn' },
              on: {
                click: () => {
                  context.ui.selectedHandId = null;
                  context.ui.selectedTableIds.clear();
                  context.callbacks.onAction({ type: 'play', cardId: card.id, captureIds: subset });
                },
              },
            },
            [tr(`Capture ${labels} with ${card.rank}${suitSymbol(card.suit)}`, `گرفتن ${labels} با ${card.rank}${suitSymbol(card.suit)}`)],
          ),
        );
      }
    }
  }

  const lastBanner = view.lastCapture
    ? h('div', { class: 'arena-callout' }, [
        h('span', {
          text: view.lastCapture.suri
            ? tr('SURI! Table swept for +5 bonus points!', `سور! زمین کامل جمع شد (+${n(5)} امتیاز)!`)
            : tr(
                `Captured ${view.lastCapture.taken.map((c) => `${c.rank}${suitSymbol(c.suit)}`).join(', ')}`,
                `کارت‌های گرفته‌شده: ${view.lastCapture.taken.map((c) => `${c.rank}${suitSymbol(c.suit)}`).join('، ')}`,
              ),
        }),
      ])
    : null;

  const handBar = h(
    'div',
    { class: 'arena-hand', attrs: { 'data-testid': 'player-hand' } },
    view.hand.map((card) => {
      const hasCaptures = (view.optionsByCard[card.id]?.length ?? 0) > 0;
      return context.renderInteractiveHandCard(card, {
        selected: card.id === selectedId,
        legal: view.canAct,
        disabled: !view.canAct,
        badge: hasCaptures ? tr('11!', '۱۱!') : undefined,
        onSelect: () => {
          context.ui.selectedHandId = card.id;
          context.render(view);
        },
        onPlay: () => {
          const sets = view.optionsByCard[card.id] ?? [];
          context.ui.selectedHandId = null;
          context.ui.selectedTableIds.clear();
          context.callbacks.onAction({ type: 'play', cardId: card.id, captureIds: sets[0] ?? [] });
        },
      });
    }),
  );

  return h('div', { class: 'arena-board' }, [
    statsStrip,
    lastBanner,
    h('div', { class: 'arena-pool', attrs: { 'data-drop-zone': 'table-center', 'data-testid': 'play-drop-zone' } }, [
      h('div', { class: 'arena-pool__label', text: tr('Table cards (sum to 11, or sweep with J)', 'کارت‌های روی زمین (جمع ۱۱ یا جمع با سرباز)') }),
      poolCards,
    ]),
    h('div', { class: 'arena-controls' }, actionButtons),
    handBar,
  ]);
}
