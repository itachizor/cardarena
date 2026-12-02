import type { GameAction } from '@cardarena/games';
import type { GameRendererContext } from './renderer-context.js';
import { bindTableCardDrag } from './table-card-drag.js';

export function bindBoardCardMoves(
  board: HTMLElement,
  context: GameRendererContext,
  sources: Iterable<HTMLElement>,
  movesFrom: (card: HTMLElement) => Iterable<readonly [HTMLElement, GameAction]>,
  clearSelection: () => void,
  groupForCard?: (card: HTMLElement) => readonly HTMLElement[],
): void {
  if (context.callbacks.isPending?.()) return;
  for (const card of sources) {
    const moves = new Map<HTMLElement, () => void>();
    for (const [target, action] of movesFrom(card)) {
      moves.set(target, () => {
        if (context.callbacks.isPending?.()) return;
        clearSelection();
        context.callbacks.onAction(action);
      });
    }
    const stack = card.parentElement?.classList.contains('sol-col__stack')
      ? Array.from(card.parentElement.querySelectorAll<HTMLElement>('.ca-card'))
      : [card];
    bindTableCardDrag(
      card, groupForCard?.(card) ?? stack.slice(stack.indexOf(card)), moves,
      (id, rect) => context.flight.recordSourceRect(id, rect),
      (cleanup) => context.cardCleanups.push(cleanup),
    );
  }
  board.classList.add('card-move-board');
}
