import { h } from '../../../core/dom.js';
import { n } from '../../../core/format.js';
import { renderCardBack, renderCardFace } from '../shared/card-renderer.js';
import { tr } from '../shared/i18n.js';
import type { GameRendererContext } from '../shared/renderer-context.js';
import type { BaccaratView } from '@cardarena/games';
import { baccaratHandValue } from '@cardarena/games';

export function renderBaccarat(view: BaccaratView, context: GameRendererContext): HTMLElement {
  const pVal = baccaratHandValue(view.punto);
  const bVal = baccaratHandValue(view.banco);

  const strip = h('div', { class: 'arena-strip', attrs: { 'data-testid': 'baccarat-strip' } }, [
    h('span', {
      class: 'arena-pill',
      text: `${tr('Coupe', 'دور')} ${n(view.round)}/${n(view.totalRounds)} · ${tr('Chips', 'ژتون‌ها')}: ${n(view.scores[view.you] ?? 0)}`,
    }),
    view.lastResult
      ? h('span', {
          class: 'arena-pill badge--ok',
          text: `${tr('Result', 'نتیجه')}: ${view.lastResult.toUpperCase()}`,
        })
      : null,
  ]);

  const tableZone = h(
    'div',
    { class: 'arena-piles', attrs: { 'data-testid': 'baccarat-table', 'data-drop-zone': 'table-center' } },
    [
      h('div', { class: 'arena-pile', attrs: { 'data-testid': 'baccarat-punto' } }, [
        h('span', {
          class: 'arena-pile__label',
          text: `PUNTO (${tr('Player', 'بازیکن')})${view.punto.length > 0 ? `: ${n(pVal)}` : ''}`,
        }),
        h(
          'div',
          { class: 'row', style: { gap: '6px' } },
          view.punto.length > 0
            ? view.punto.map((c) => renderCardFace(c, { compact: true }))
            : [renderCardBack('P')],
        ),
      ]),
      h('div', { class: 'arena-pile', attrs: { 'data-testid': 'baccarat-banco' } }, [
        h('span', {
          class: 'arena-pile__label',
          text: `BANCO (${tr('Banker', 'بانکدار')})${view.banco.length > 0 ? `: ${n(bVal)}` : ''}`,
        }),
        h(
          'div',
          { class: 'row', style: { gap: '6px' } },
          view.banco.length > 0
            ? view.banco.map((c) => renderCardFace(c, { compact: true }))
            : [renderCardBack('B')],
        ),
      ]),
    ],
  );

  const controls = h(
    'div',
    { class: 'arena-controls', attrs: { 'data-testid': 'baccarat-controls' } },
    view.canAct
      ? view.legal.map((act) => {
          if (act.type === 'bid' || act.type === 'contractBid') {
            const w = String(act.wager ?? 'banco');
            const label =
              w === 'punto'
                ? tr('Bet Punto (1:1)', 'شرط روی پونتو (۱:۱)')
                : w === 'banco'
                  ? tr('Bet Banco (1:1)', 'شرط روی بانکو (۱:۱)')
                  : tr('Bet Tie (8:1)', 'شرط روی مساوی (۸:۱)');
            return h(
              'button',
              {
                class: 'btn btn--primary btn--sm',
                attrs: { type: 'button', 'data-testid': `bid-100-${w}` },
                on: { click: () => context.callbacks.onAction(act) },
              },
              [label],
            );
          }
          return null;
        })
      : [],
  );

  return h('div', { class: 'arena-board' }, [strip, tableZone, controls]);
}
