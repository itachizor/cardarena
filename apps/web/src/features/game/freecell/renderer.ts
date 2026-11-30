import { bindBoardCardMoves } from '../shared/board-card-moves.js';
import { renderFinishDeal } from '../shared/finish-deal.js';
import { h } from '../../../core/dom.js';
import { n } from '../../../core/format.js';
import { renderCardFace } from '../shared/card-renderer.js';
import { loc, tr } from '../shared/i18n.js';
import type { GameRendererContext } from '../shared/renderer-context.js';
import type { FreeCellView } from '@cardarena/games';
import { SUITS, suitSymbol } from '@cardarena/games';

export function renderFreeCell(view: FreeCellView, context: GameRendererContext): HTMLElement {
  const src = context.ui.freecellSource;
  const selectedMoves = view.legal.filter((a) => src?.kind === 'freeCell'
    ? a.type.startsWith('freeCellTo') && a.cellIndex === src.cellIndex
    : src?.kind === 'tableau' && a.fromCol === src.col && (a.type === 'tableauToTableau'
      ? a.startIndex === src.index : src.index === (view.tableau[src.col]?.length ?? 0) - 1));
  const selectedCard = src?.kind === 'freeCell' ? view.freeCells[src.cellIndex]
    : src?.kind === 'tableau' ? view.tableau[src.col]?.[src.index] : undefined;

  const toolbar = h('div', { class: 'arena-strip', attrs: { 'data-testid': 'freecell-toolbar' } }, [
    renderFinishDeal(view, context),
    h('span', {
      class: 'arena-pill',
      text: `${tr('Score', 'امتیاز')}: ${n(view.scores[0])} · ${tr('Moves', 'حرکت')}: ${n(view.moves)} · ${tr('Max Supermove', 'حداکثر انتقال')}: ${n(view.maxSupermove)}`,
    }),
    h(
      'button',
      {
        class: 'btn btn--ghost btn--sm',
        attrs: {
          type: 'button',
          'data-testid': 'freecell-undo',
          ...(view.canUndo ? {} : { disabled: true }),
        },
        on: {
          click: () => {
            context.ui.freecellSource = null;
            context.ui.freecellHintVisible = false;
            context.callbacks.onAction({ type: 'undo' });
          },
        },
      },
      [tr('Undo', 'بازگشت')],
    ),
    h(
      'button',
      {
        class: 'btn btn--ghost btn--sm',
        attrs: { type: 'button', 'data-testid': 'freecell-hint' },
        on: {
          click: () => {
            context.ui.freecellHintVisible = !context.ui.freecellHintVisible;
            context.render(view);
          },
        },
      },
      [tr('Hint / Analysis', 'راهنما و تحلیل')],
    ),
    h(
      'button',
      {
        class: 'btn btn--ghost btn--sm',
        attrs: { type: 'button', 'data-testid': 'freecell-restart' },
        on: {
          click: () => {
            context.ui.freecellSource = null;
            context.ui.freecellHintVisible = false;
            context.callbacks.onAction({ type: 'restart', seed: Math.floor(Math.random() * 100000) });
          },
        },
      },
      [tr('New deal', 'دست جدید')],
    ),
  ]);

  const hintBanner =
    context.ui.freecellHintVisible && view.hintText
      ? h(
          'div',
          {
            class: 'arena-callout row',
            style: { justifyContent: 'space-between', alignItems: 'center', gap: '8px', flexWrap: 'wrap' },
            attrs: { 'data-testid': 'freecell-hint-banner' },
          },
          [
            h('span', { text: loc(view.hintText) }),
            context.callbacks.onHint
              ? h(
                  'button',
                  {
                    class: 'btn btn--primary btn--sm',
                    attrs: { type: 'button', 'data-testid': 'freecell-apply-hint' },
                    on: {
                      click: () => {
                        const act = context.callbacks.onHint?.();
                        context.ui.freecellHintVisible = false;
                        context.ui.freecellSource = null;
                        if (act && act.type !== 'pass') context.callbacks.onAction(act);
                      },
                    },
                  },
                  [tr('Play suggested move', 'انجام حرکت پیشنهادی')],
                )
              : null,
          ],
        )
      : null;

  const topRow = h('div', { class: 'sol-top' }, [
    h(
      'div',
      { class: 'sol-foundations', attrs: { 'data-testid': 'freecell-cells' } },
      view.freeCells.map((card, cellIdx) =>
        h(
          'div',
          {
            class: selectedMoves.some((a) => a.type === 'tableauToFreeCell' && a.cellIndex === cellIdx) ? 'arena-pile card-destination' : 'arena-pile',
            attrs: { 'data-testid': `freecell-slot-${cellIdx}` },
            on: {
              click: () => {
                if (!card && src?.kind === 'tableau') {
                  const move = selectedMoves.find((a) => a.type === 'tableauToFreeCell' && a.cellIndex === cellIdx);
                  if (move) {
                    context.ui.freecellSource = null;
                    context.callbacks.onAction(move);
                  }
                }
              },
            },
          },
          [
            h('span', { class: 'arena-pile__label', text: `${tr('Cell', 'سلول')} ${n(cellIdx + 1)}` }),
            card
              ? renderCardFace(card, {
                  compact: true,
                  selected: src?.kind === 'freeCell' && src.cellIndex === cellIdx,
                  legal: view.legal.some(
                    (a) =>
                      (a.type === 'freeCellToFoundation' || a.type === 'freeCellToTableau') &&
                      a.cellIndex === cellIdx,
                  ),
                  testId: `freecell-card-${card.id}`,
                  onClick: () => {
                    if (src?.kind === 'freeCell' && src.cellIndex === cellIdx) {
                      const toFound = view.legal.find(
                        (a) => a.type === 'freeCellToFoundation' && a.cellIndex === cellIdx,
                      );
                      if (toFound) {
                        context.ui.freecellSource = null;
                        context.callbacks.onAction(toFound);
                        return;
                      }
                      context.ui.freecellSource = null;
                      context.render(view);
                      return;
                    }
                    context.ui.freecellSource = { kind: 'freeCell', cellIndex: cellIdx };
                    context.render(view);
                  },
                })
              : h('div', { class: 'arena-empty-slot', text: '○' }),
          ],
        ),
      ),
    ),
    h(
      'div',
      { class: 'sol-foundations', attrs: { 'data-testid': 'freecell-foundations' } },
      SUITS.map((suit) => {
        const pile = view.foundations[suit];
        const top = pile[pile.length - 1];
        return h(
          'div',
          {
            class: selectedCard?.suit === suit && selectedMoves.some((a) => a.type.endsWith('ToFoundation')) ? 'arena-pile card-destination' : 'arena-pile',
            attrs: { 'data-testid': `freecell-foundation-${suit}` },
            on: {
              click: () => {
                if (selectedCard?.suit !== suit || !selectedMoves.some((a) => a.type.endsWith('ToFoundation'))) return;
                if (src?.kind === 'freeCell') {
                  const move = view.legal.find(
                    (a) => a.type === 'freeCellToFoundation' && a.cellIndex === src.cellIndex,
                  );
                  if (move) {
                    context.ui.freecellSource = null;
                    context.callbacks.onAction(move);
                  }
                } else if (src?.kind === 'tableau') {
                  const move = view.legal.find(
                    (a) => a.type === 'tableauToFoundation' && a.fromCol === src.col,
                  );
                  if (move) {
                    context.ui.freecellSource = null;
                    context.callbacks.onAction(move);
                  }
                }
              },
            },
          },
          [
            h('span', {
              class: 'arena-pile__label',
              text: `${suitSymbol(suit)} (${n(pile.length)}/${n(13)})`,
            }),
            top
              ? renderCardFace(top, { compact: true })
              : h('div', { class: 'arena-empty-slot', text: suitSymbol(suit) }),
          ],
        );
      }),
    ),
  ]);

  const tableauRow = h(
    'div',
    { class: 'sol-tableau', attrs: { 'data-testid': 'freecell-tableau' } },
    view.tableau.map((col, colIndex) =>
      h('div', { class: selectedMoves.some((a) => a.toCol === colIndex) ? 'sol-col card-destination' : 'sol-col', attrs: { 'data-testid': `freecell-col-${colIndex}` } }, [
        col.length === 0
          ? h(
              'button',
              {
                class: 'arena-empty-slot arena-empty-slot--btn',
                attrs: { type: 'button', 'data-testid': `freecell-empty-col-${colIndex}` },
                on: {
                  click: () => {
                    if (src?.kind === 'freeCell') {
                      const move = view.legal.find(
                        (a) =>
                          a.type === 'freeCellToTableau' &&
                          a.cellIndex === src.cellIndex &&
                          a.toCol === colIndex,
                      );
                      if (move) {
                        context.ui.freecellSource = null;
                        context.callbacks.onAction(move);
                      }
                    } else if (src?.kind === 'tableau') {
                      const move = view.legal.find(
                        (a) =>
                          a.type === 'tableauToTableau' &&
                          a.fromCol === src.col &&
                          a.startIndex === src.index &&
                          a.toCol === colIndex,
                      );
                      if (move) {
                        context.ui.freecellSource = null;
                        context.callbacks.onAction(move);
                      }
                    }
                  },
                },
              },
              ['—'],
            )
          : h(
              'div',
              { class: 'sol-col__stack' },
              col.map((card, idx) => {
                const isTop = idx === col.length - 1;
                const canMove = view.legal.some(
                  (a) =>
                    (isTop &&
                      (a.type === 'tableauToFoundation' || a.type === 'tableauToFreeCell') &&
                      a.fromCol === colIndex) ||
                    (a.type === 'tableauToTableau' &&
                      a.fromCol === colIndex &&
                      a.startIndex === idx),
                );
                return renderCardFace(card, {
                  compact: true,
                  legal: canMove,
                  selected:
                    src?.kind === 'tableau' && src.col === colIndex && src.index === idx,
                  testId: `freecell-card-${card.id}`,
                  onClick: () => {
                    if (src) {
                      if (src.kind === 'freeCell') {
                        const move = view.legal.find(
                          (a) =>
                            a.type === 'freeCellToTableau' &&
                            a.cellIndex === src.cellIndex &&
                            a.toCol === colIndex,
                        );
                        if (move) {
                          context.ui.freecellSource = null;
                          context.callbacks.onAction(move);
                          return;
                        }
                      } else if (src.col !== colIndex) {
                        const move = view.legal.find(
                          (a) =>
                            a.type === 'tableauToTableau' &&
                            a.fromCol === src.col &&
                            a.startIndex === src.index &&
                            a.toCol === colIndex,
                        );
                        if (move) {
                          context.ui.freecellSource = null;
                          context.callbacks.onAction(move);
                          return;
                        }
                      }
                    }
                    if (
                      src?.kind === 'tableau' &&
                      src.col === colIndex &&
                      src.index === idx
                    ) {
                      const autoAct =
                        view.legal.find(
                          (a) => isTop && a.type === 'tableauToFoundation' && a.fromCol === colIndex,
                        ) ??
                        view.legal.find(
                          (a) =>
                            a.type === 'tableauToTableau' &&
                            a.fromCol === colIndex &&
                            a.startIndex === idx,
                        ) ??
                        view.legal.find(
                          (a) => isTop && a.type === 'tableauToFreeCell' && a.fromCol === colIndex,
                        );
                      context.ui.freecellSource = null;
                      if (autoAct) {
                        context.callbacks.onAction(autoAct);
                        return;
                      }
                      context.render(view);
                      return;
                    }
                    context.ui.freecellSource = { kind: 'tableau', col: colIndex, index: idx };
                    context.render(view);
                  },
                });
              }),
            ),
      ]),
    ),
  );

  const board = h('div', { class: 'arena-board arena-board--solitaire' }, [
    toolbar,
    hintBanner,
    topRow,
    tableauRow,
  ]);
  const columns = Array.from(tableauRow.children) as HTMLElement[];
  const cells = Array.from(topRow.querySelectorAll<HTMLElement>('[data-testid^="freecell-slot-"]'));
  const foundations = Array.from(topRow.querySelectorAll<HTMLElement>('[data-testid^="freecell-foundation-"]'));
  const sources = [...cells, ...columns].flatMap((pile) => Array.from(pile.querySelectorAll<HTMLElement>('[data-card-id]')));
  bindBoardCardMoves(board, context, sources, function* (card) {
    const id = card.dataset.cardId;
    const cell = view.freeCells.findIndex((entry) => entry?.id === id);
    const col = view.tableau.findIndex((pile) => pile.some((entry) => entry.id === id));
    const index = view.tableau[col]?.findIndex((entry) => entry.id === id) ?? -1;
    for (const move of view.legal) {
      const matches = cell >= 0
        ? move.type.startsWith('freeCellTo') && move.cellIndex === cell
        : move.fromCol === col && (move.type === 'tableauToTableau'
          ? move.startIndex === index : index === view.tableau[col]!.length - 1);
      if (!matches) continue;
      const target = move.type.endsWith('ToFoundation')
        ? foundations.find((pile) => pile.dataset.testid === `freecell-foundation-${card.dataset.suit}`)
        : move.type === 'tableauToFreeCell' ? cells[Number(move.cellIndex)] : columns[Number(move.toCol)];
      if (target) yield [target, move] as const;
    }
  }, () => { context.ui.freecellSource = null; });

  return board;
}
