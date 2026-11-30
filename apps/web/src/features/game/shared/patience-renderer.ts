import { bindBoardCardMoves } from './board-card-moves.js';
import { h } from '../../../core/dom.js';
import { n } from '../../../core/format.js';
import { renderCardFace } from './card-renderer.js';
import { tr } from './i18n.js';
import type { GameRendererContext } from './renderer-context.js';
import type { PatienceView } from '@cardarena/games';

export function renderPatience(view: PatienceView, context: GameRendererContext): HTMLElement {
  const byId = context.ui.selectedTableIds;
  const activeId = [...byId][0];
  const from = view.piles.findIndex((pile) => pile.top?.id === activeId);
  const moves = view.legal;
  const select = (index: number) => {
    const pair = moves.find((move) =>
      (move.from === from && move.to === index) ||
      (move.type === 'removePair' && move.from === index && move.to === from),
    );
    const take = moves.find((move) => move.type === 'takeCard' && move.from === index);
    if (pair || take) {
      byId.clear();
      context.callbacks.onAction((pair ?? take)!);
      return;
    }
    const card = view.piles[index]?.top;
    byId.clear();
    if (card && from !== index && moves.some((move) =>
      move.from === index || (move.type === 'removePair' && move.to === index))) byId.add(card.id);
    context.render(view);
  };
  const deal = moves.find((move) => move.type === 'draw' || move.type === 'compact');
  const hint = moves.find((move) => typeof move.from === 'number');
  const board = h('div', { class: 'arena-board patience-board' }, [
    h('div', { class: 'arena-strip' }, [
      h('span', { class: 'arena-pill', text: tr('Stock', 'کارت ذخیره') + ' ' + n(view.stockCount) }),
      view.waste ? h('div', { attrs: { 'data-patience-waste': '' } }, [
        renderCardFace(view.waste, { compact: true }),
      ]) : null,
      view.gameId === 'aces-up' ? h('div', {
        class: 'arena-empty-slot', attrs: { 'data-patience-waste': '', 'aria-label': tr('Discard', 'حذف کارت') },
        text: tr('Discard', 'حذف کارت'),
      }) : null,
      deal ? h('button', {
        class: 'btn btn--primary', attrs: { type: 'button', 'data-testid': 'action-draw' },
        text: deal.type === 'compact' ? tr('Compact grid', 'فشرده‌سازی جدول') : tr('Deal', 'پخش کارت'),
        on: { click: () => { byId.clear(); context.callbacks.onAction(deal); } },
      }) : null,
      hint ? h('button', {
        class: 'btn btn--primary btn--sm', attrs: { type: 'button', 'data-testid': 'patience-help-move' },
        text: tr('Play a legal move', 'انجام یک حرکت مجاز'),
        on: { click: () => { byId.clear(); context.callbacks.onAction(hint); } },
      }) : null,
    ]),
    h('div', {
      class: 'patience-grid',
      style: { '--patience-columns': String(view.columns) },
    }, view.piles.map((pile, index) => {
      const destination = from >= 0 && moves.some((move) => (move.from === from && move.to === index) ||
        (move.type === 'removePair' && move.to === from && move.from === index));
      const legal = moves.some((move) => move.from === index ||
        (move.from === from && move.to === index) || (move.type === 'removePair' && move.to === index));
      return h('button', {
        class: destination ? 'btn btn--ghost btn--sm card-destination' : 'btn btn--ghost btn--sm', style: { minWidth: '0', padding: '2px', flexDirection: 'column' },
        attrs: { type: 'button', 'aria-disabled': !legal, 'aria-pressed': index === from, 'data-card-id': pile.top?.id, 'data-testid': 'patience-pile-' + index,
          'aria-label': (pile.top ? pile.top.rank + ' ' + pile.top.suit : tr('Empty slot', 'خانهٔ خالی')) + ' ' + n(index + 1) },
        on: { click: () => { if (legal) select(index); } },
      }, [
        pile.top ? h('span', { text: pile.top.rank + ({ spades: '♠', hearts: '♥', diamonds: '♦', clubs: '♣' }[pile.top.suit]) }) : '–',
        pile.count > 1 ? h('small', { text: n(pile.count) }) : null,
        pile.below.length ? h('small', { text: pile.below.map((card) => card.rank).join(' · ') }) : null,
      ]);
    })),
  ]);
  const piles = Array.from(board.querySelectorAll<HTMLElement>('[data-testid^="patience-pile-"]'));
  bindBoardCardMoves(board, context, piles.filter((pile) => pile.dataset.cardId), function* (card) {
    const index = piles.indexOf(card);
    for (const move of moves) {
      const targetIndex = move.from === index ? move.to
        : move.type === 'removePair' && move.to === index ? move.from : undefined;
      const target = typeof targetIndex === 'number' ? piles[targetIndex] : undefined;
      if (target && target !== card) yield [target, move] as const;
    }
    const take = moves.find((move) => move.type === 'takeCard' && move.from === index);
    const waste = board.querySelector<HTMLElement>('[data-patience-waste]');
    if (take && waste) yield [waste, take] as const;
  }, () => byId.clear());
  return board;
}
