import { bindBoardCardMoves } from '../shared/board-card-moves.js';
import { h } from '../../../core/dom.js';
import { n } from '../../../core/format.js';
import { renderCardBack, renderCardFace } from '../shared/card-renderer.js';
import { loc, tr } from '../shared/i18n.js';
import type { GameRendererContext } from '../shared/renderer-context.js';
import type { OldMaidView } from '@cardarena/games';

export function renderOldMaid(view: OldMaidView, context: GameRendererContext): HTMLElement {
  const targetName =
    view.targetSeat !== null ? (view.seats[view.targetSeat]?.name ?? `P${view.targetSeat + 1}`) : '';

  const strip = h('div', { class: 'arena-strip', attrs: { 'data-testid': 'old-maid-strip' } }, [
    h('span', {
      class: 'arena-pill',
      text:
        view.targetSeat !== null
          ? tr(
              `Pick a blind card from ${targetName} (${view.targetHandCount} cards) — avoid the ♠Q Old Maid!`,
              `یک کارت پنهان از دست ${targetName} (${n(view.targetHandCount)} کارت) بکشید — مراقب بی‌بی پیک باشید!`,
            )
          : loc(view.status),
    }),
  ]);

  const targetFan = h(
    'div',
    { class: 'arena-pool', attrs: { 'data-testid': 'old-maid-target-fan', 'data-drop-zone': 'table-center' } },
    [
      h('div', {
        class: 'arena-pool__label',
        text:
          view.targetSeat !== null
            ? `${targetName} — ${tr('Click any face-down card to draw it', 'روی هر کارت پنهان کلیک کنید تا کشیده شود')}`
            : tr('All pairs matched!', 'تمام جفت‌ها کامل شد!'),
      }),
      h(
        'div',
        { class: 'arena-pool__cards' },
        Array.from({ length: view.targetHandCount }, (_, idx) => {
          const back = renderCardBack(
            `#${idx + 1}`,
            view.canAct ? () => context.callbacks.onAction({ type: 'swap', slotIndex: idx }) : undefined,
          );
          back.setAttribute('data-testid', `old-maid-slot-${idx}`);
          return back;
        }),
      ),
    ],
  );

  const handBar = h(
    'div',
    { class: 'arena-hand', attrs: { 'data-testid': 'player-hand' } },
    view.hand.map((card) =>
      renderCardFace(card, {
        badge: card.id === 's_Q' ? tr('Old Maid', 'بی‌بی‌پیک') : undefined,
        testId: `hand-card-${card.id}`,
      }),
    ),
  );

  const board = h('div', { class: 'arena-board' }, [strip, targetFan, handBar]);
  const sourceCards = Array.from(targetFan.querySelectorAll<HTMLElement>('[data-testid^="old-maid-slot-"]'));
  bindBoardCardMoves(board, context, sourceCards, function* (card) {
    const action = view.legal.find((move) => move.type === 'swap' && move.slotIndex === sourceCards.indexOf(card));
    if (action) yield [handBar, action] as const;
  }, () => {});
  return board;
}
