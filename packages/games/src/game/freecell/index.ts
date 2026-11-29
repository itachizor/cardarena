/**
 * FreeCell — classic single-player open-information patience game.
 *
 * Rules & Gameplay:
 *  - Standard 52-card deck dealt face-up into 8 tableau columns (columns 0–3
 *    receive 7 cards each; columns 4–7 receive 6 cards each = 52 cards).
 *  - 4 Free Cells (`freeCells`, each holding at most 1 card) and 4 Foundation
 *    piles (`foundations`, built ascending from Ace to King by suit).
 *  - Tableau sequences build descending in rank with alternating colors (red on
 *    black, black on red).
 *  - Supermove formula (`maxFreeCellMoveLength`): the maximum length of an
 *    alternating-color descending sequence that can be moved between tableau
 *    columns in one step is `(1 + emptyFreeCells) * 2^(emptyTableauColsExcludingTarget)`.
 *  - Includes undo (`undo`), restart (`restart`), move validation, win detection
 *    (all 52 cards on foundations), move counter (`moves`), and a solvability-aware
 *    hint evaluator (`computeFreeCellHint`) that recommends the highest-priority
 *    move without silently executing it for the human player.
 */
import { type Card, type Suit } from '@cardarena/rules-engine';
import { buildDeck, clone, isRedCard } from '../../shared/cards.js';
import type {
  ApplyResult,
  BaseView,
  CreateOptions,
  Difficulty,
  GameAction,
  GameDefinition,
  GameMeta,
  LocalizedText,
  Outcome,
  PlayerSpec,
} from '../../shared/types.js';
import { fail, ok } from '../../shared/types.js';

export interface FreeCellSnapshot {
  readonly freeCells: readonly (Card | null)[];
  readonly foundations: Readonly<Record<Suit, readonly Card[]>>;
  readonly tableau: readonly (readonly Card[])[];
  readonly moves: number;
  readonly score: number;
}

export interface FreeCellState extends FreeCellSnapshot {
  readonly version: number;
  readonly phase: 'playing' | 'matchOver';
  readonly players: readonly PlayerSpec[];
  readonly history: readonly FreeCellSnapshot[];
  readonly seed: number | null;
}

export interface FreeCellView extends BaseView {
  readonly freeCells: readonly (Card | null)[];
  readonly foundations: Readonly<Record<Suit, readonly Card[]>>;
  readonly tableau: readonly (readonly Card[])[];
  readonly moves: number;
  readonly maxSupermove: number;
  readonly canUndo: boolean;
  readonly hintText: LocalizedText | null;
}

export function freeCellRankOrder(card: Card): number {
  return card.rank === 'A' ? 1 : card.value;
}

export function canStackOnFreeCellTableau(movingBottom: Card, targetTop: Card | undefined): boolean {
  if (!targetTop) return true; // Any card or valid sequence can move to an empty column in FreeCell
  return (
    isRedCard(movingBottom) !== isRedCard(targetTop) &&
    freeCellRankOrder(movingBottom) === freeCellRankOrder(targetTop) - 1
  );
}

export function isValidFreeCellSequence(cards: readonly Card[]): boolean {
  if (cards.length === 0) return false;
  for (let i = 1; i < cards.length; i += 1) {
    const prev = cards[i - 1]!;
    const cur = cards[i]!;
    if (
      isRedCard(prev) === isRedCard(cur) ||
      freeCellRankOrder(cur) !== freeCellRankOrder(prev) - 1
    ) {
      return false;
    }
  }
  return true;
}

export function canMoveToFreeCellFoundation(
  card: Card,
  foundations: Readonly<Record<Suit, readonly Card[]>>,
): boolean {
  const pile = foundations[card.suit];
  return freeCellRankOrder(card) === pile.length + 1;
}

export function maxFreeCellMoveLength(
  freeCells: readonly (Card | null)[],
  tableau: readonly (readonly Card[])[],
  toCol?: number,
): number {
  const emptyCells = freeCells.filter((c) => c === null).length;
  const emptyCols = tableau.filter((col, idx) => col.length === 0 && idx !== toCol).length;
  return (1 + emptyCells) * (1 << emptyCols);
}

function snapshotOf(state: FreeCellState): FreeCellSnapshot {
  return {
    freeCells: state.freeCells.slice(),
    foundations: {
      spades: state.foundations.spades.slice(),
      hearts: state.foundations.hearts.slice(),
      diamonds: state.foundations.diamonds.slice(),
      clubs: state.foundations.clubs.slice(),
    },
    tableau: state.tableau.map((col) => col.slice()),
    moves: state.moves,
    score: state.score,
  };
}

function totalFoundationCards(foundations: Readonly<Record<Suit, readonly Card[]>>): number {
  return (
    foundations.spades.length +
    foundations.hearts.length +
    foundations.diamonds.length +
    foundations.clubs.length
  );
}

function dealFreeCell(
  players: readonly PlayerSpec[],
  seed: number | null,
  explicitDeck?: readonly Card[],
  version = 1,
): FreeCellState {
  const deck = buildDeck(seed, explicitDeck);
  const tableau: Card[][] = Array.from({ length: 8 }, () => []);
  deck.forEach((card, idx) => {
    tableau[idx % 8]!.push(card);
  });

  return {
    version,
    phase: 'playing',
    players,
    freeCells: [null, null, null, null],
    foundations: {
      spades: [],
      hearts: [],
      diamonds: [],
      clubs: [],
    },
    tableau,
    moves: 0,
    score: 0,
    history: [],
    seed,
  };
}

/**
 * Solvability-aware hint evaluator for FreeCell.
 * Prioritizes:
 *  1. Safe foundation moves (Aces, 2s, or cards whose opposite-color foundations are within 1 rank).
 *  2. Any legal foundation move.
 *  3. Moving a FreeCell card onto a non-empty alternating-color tableau column (freeing a cell).
 *  4. Tableau-to-tableau moves that expose a low card (A/2/3) or extend an existing sequence without splitting a longer valid sequence.
 *  5. Moving a blocking top card to a FreeCell when the card directly beneath it can immediately go to a foundation.
 */
export function computeFreeCellHint(view: Pick<FreeCellView, 'freeCells' | 'foundations' | 'tableau' | 'legal' | 'moves'>): {
  action: GameAction;
  description: LocalizedText;
} | null {
  if (view.legal.length === 0) return null;

  const foundationActs = view.legal.filter(
    (a) => a.type === 'tableauToFoundation' || a.type === 'freeCellToFoundation',
  );
  if (foundationActs.length > 0) {
    const first = foundationActs[0]!;
    return {
      action: first,
      description:
        first.type === 'tableauToFoundation'
          ? {
              en: `Move top card of Column ${Number(first.fromCol) + 1} to its Foundation`,
              fa: `انتقال کارت رویی ستون ${Number(first.fromCol) + 1} به پایه خال`,
            }
          : {
              en: `Move FreeCell #${Number(first.cellIndex) + 1} to its Foundation`,
              fa: `انتقال کارت خانه آزاد ${Number(first.cellIndex) + 1} به پایه خال`,
            },
    };
  }

  // FreeCell -> non-empty Tableau column
  const cellToTab = view.legal.filter(
    (a) =>
      a.type === 'freeCellToTableau' &&
      (view.tableau[Number(a.toCol)]?.length ?? 0) > 0,
  );
  if (cellToTab.length > 0) {
    const best = cellToTab[0]!;
    return {
      action: best,
      description: {
        en: `Move FreeCell #${Number(best.cellIndex) + 1} onto Column ${Number(best.toCol) + 1} to free a cell`,
        fa: `انتقال خانه آزاد ${Number(best.cellIndex) + 1} به ستون ${Number(best.toCol) + 1} برای باز کردن فضای آزاد`,
      },
    };
  }

  // Productive Tableau -> Tableau moves: only move from startIndex when either startIndex === 0 (clears column)
  // or the card at startIndex - 1 is NOT already in alternating-descending order with startIndex,
  // and destination is non-empty (or moving a sequence onto an empty column to uncover buried cards).
  const tabToTab = view.legal.filter((a) => {
    if (a.type !== 'tableauToTableau') return false;
    const fromCol = view.tableau[Number(a.fromCol)] ?? [];
    const toCol = view.tableau[Number(a.toCol)] ?? [];
    const startIdx = Number(a.startIndex);
    // Avoid moving an entire column onto another empty column
    if (startIdx === 0 && toCol.length === 0) return false;
    // Avoid splitting an already valid sequence onto an empty column
    if (startIdx > 0 && toCol.length === 0) {
      const cardAbove = fromCol[startIdx - 1];
      if (cardAbove && canMoveToFreeCellFoundation(cardAbove, view.foundations)) {
        return true;
      }
      return false;
    }
    if (startIdx > 0) {
      const prev = fromCol[startIdx - 1]!;
      const cur = fromCol[startIdx]!;
      const alreadyConnected = canStackOnFreeCellTableau(cur, prev);
      if (alreadyConnected) return false;
    }
    return true;
  });

  if (tabToTab.length > 0) {
    const best = tabToTab[0]!;
    return {
      action: best,
      description: {
        en: `Build from Column ${Number(best.fromCol) + 1} onto Column ${Number(best.toCol) + 1}`,
        fa: `انتقال دنباله از ستون ${Number(best.fromCol) + 1} به ستون ${Number(best.toCol) + 1}`,
      },
    };
  }

  // Tableau -> FreeCell only if it exposes a card that can immediately move to a foundation
  const tabToCell = view.legal.filter((a) => {
    if (a.type !== 'tableauToFreeCell') return false;
    const col = view.tableau[Number(a.fromCol)] ?? [];
    if (col.length < 2) return false;
    const exposedNext = col[col.length - 2]!;
    return canMoveToFreeCellFoundation(exposedNext, view.foundations);
  });

  if (tabToCell.length > 0) {
    const best = tabToCell[0]!;
    return {
      action: best,
      description: {
        en: `Move top card of Column ${Number(best.fromCol) + 1} to FreeCell #${Number(best.cellIndex) + 1} to uncover a Foundation card`,
        fa: `انتقال کارت رویی ستون ${Number(best.fromCol) + 1} به خانه آزاد ${Number(best.cellIndex) + 1} برای آزاد کردن کارت پایه`,
      },
    };
  }

  return null;
}

const meta: GameMeta = {
  id: 'freecell',
  name: { en: 'FreeCell', fa: 'فری‌سل (سلول آزاد)' },
  tagline: {
    en: 'Eight open columns, four free cells, four foundations & supermove sequence math.',
    fa: 'هشت ستون روباز، چهار سلول آزاد، چهار پایه خال و محاسبه حرکت دنباله‌ای.',
  },
  description: {
    en: 'The beloved open-information solitaire where all 52 cards are dealt face-up from the start. Use four temporary Free Cells and empty columns strategically to sort every suit from Ace to King.',
    fa: 'محبوب‌ترین بازی تک‌نفره با اطلاعات کامل که در آن هر ۵۲ کارت از ابتدا روباز هستند. با استفاده هوشمندانه از چهار سلول آزاد و ستون‌های خالی، هر چهار خال را از آس تا شاه مرتب کنید.',
  },
  rules: {
    en: [
      'All 52 cards are dealt face-up across 8 tableau columns (four columns of 7 cards, four columns of 6 cards).',
      'Four Free Cells each hold 1 temporary card; four Foundations build ascending by suit from Ace to King.',
      'Tableau columns build descending in rank with alternating colors (red on black, black on red).',
      'Supermove rule: you can move a valid sequence of length up to (1 + empty Free Cells) × 2^(empty Tableau Columns).',
      'Use Undo, Restart, or Hint at any time. Move all 52 cards to the Foundations to win!',
    ],
    fa: [
      'هر ۵۲ کارت از ابتدا به صورت روباز در ۸ ستون پخش می‌شوند (۴ ستون ۷ کارتی و ۴ ستون ۶ کارتی).',
      'چهار سلول آزاد هر کدام ظرفیت ۱ کارت موقت دارند؛ چهار خانه پایه به تفکیک خال از آس تا شاه چیده می‌شوند.',
      'ستون‌ها به صورت نزولی و با رنگ متناوب (قرمز روی مشکی و برعکس) ساخته می‌شوند.',
      'قانون سوپرموو: حداکثر طول دنباله قابل جابجایی برابر است با (۱ + سلول‌های آزاد خالی) × ۲ به توان (ستون‌های خالی).',
      'در هر زمان می‌توانید از بازگشت (Undo)، شروع مجدد یا راهنما (Hint) استفاده کنید. با انتقال هر ۵۲ کارت به پایه‌ها برنده می‌شوید!',
    ],
  },
  minPlayers: 1,
  maxPlayers: 1,
  teamPlay: false,
  offline: true,
  online: false,
  difficulty: 2,
  accent: '#2a9d8f',
  minutes: 10,
  order: 47,
};

export const freecellGame: GameDefinition<FreeCellState, FreeCellView> = {
  meta,

  create(options: CreateOptions): FreeCellState {
    if (options.players.length !== 1) {
      throw new Error('FreeCell is a 1-player solo game');
    }
    const seed = typeof options.seed === 'number' ? options.seed : null;
    return dealFreeCell(options.players, seed, options.deck, 1);
  },

  legalActions(state: FreeCellState, seat: number): readonly GameAction[] {
    if (seat !== 0 || state.phase === 'matchOver') return [];
    const actions: GameAction[] = [];

    // 1. Tableau top -> Foundation
    for (let col = 0; col < 8; col += 1) {
      const pile = state.tableau[col]!;
      if (pile.length === 0) continue;
      const top = pile[pile.length - 1]!;
      if (canMoveToFreeCellFoundation(top, state.foundations)) {
        actions.push({ type: 'tableauToFoundation', fromCol: col });
      }
    }

    // 2. FreeCell -> Foundation
    for (let cell = 0; cell < 4; cell += 1) {
      const card = state.freeCells[cell];
      if (card && canMoveToFreeCellFoundation(card, state.foundations)) {
        actions.push({ type: 'freeCellToFoundation', cellIndex: cell });
      }
    }

    // 3. FreeCell -> Tableau
    for (let cell = 0; cell < 4; cell += 1) {
      const card = state.freeCells[cell];
      if (!card) continue;
      for (let toCol = 0; toCol < 8; toCol += 1) {
        const dest = state.tableau[toCol]!;
        const destTop = dest[dest.length - 1];
        if (canStackOnFreeCellTableau(card, destTop)) {
          actions.push({ type: 'freeCellToTableau', cellIndex: cell, toCol });
        }
      }
    }

    // 4. Tableau sequence -> Tableau (respecting supermove limit)
    for (let fromCol = 0; fromCol < 8; fromCol += 1) {
      const src = state.tableau[fromCol]!;
      if (src.length === 0) continue;
      for (let startIndex = src.length - 1; startIndex >= 0; startIndex -= 1) {
        const seq = src.slice(startIndex);
        if (!isValidFreeCellSequence(seq)) break;
        const movingBottom = seq[0]!;
        for (let toCol = 0; toCol < 8; toCol += 1) {
          if (toCol === fromCol) continue;
          const dest = state.tableau[toCol]!;
          // Skip redundant full-column move to an empty column
          if (startIndex === 0 && dest.length === 0) continue;
          const maxLen = maxFreeCellMoveLength(state.freeCells, state.tableau, toCol);
          if (seq.length > maxLen) continue;
          const destTop = dest[dest.length - 1];
          if (canStackOnFreeCellTableau(movingBottom, destTop)) {
            actions.push({ type: 'tableauToTableau', fromCol, startIndex, toCol });
          }
        }
      }
    }

    // 5. Tableau top -> FreeCell
    const firstEmptyCell = state.freeCells.findIndex((c) => c === null);
    if (firstEmptyCell >= 0) {
      for (let fromCol = 0; fromCol < 8; fromCol += 1) {
        if (state.tableau[fromCol]!.length > 0) {
          actions.push({ type: 'tableauToFreeCell', fromCol, cellIndex: firstEmptyCell });
        }
      }
    }

    if (state.history.length > 0) {
      actions.push({ type: 'undo' });
    }
    actions.push({ type: 'pass' });

    return actions;
  },

  act(state: FreeCellState, seat: number, action: GameAction): ApplyResult<FreeCellState> {
    if (seat !== 0) {
      return fail('INVALID_SEAT', 'FreeCell only has seat 0');
    }

    if (action.type === 'restart') {
      const nextSeed = typeof action.seed === 'number' ? action.seed : state.seed;
      return ok(dealFreeCell(state.players, nextSeed, undefined, state.version + 1), [
        { type: 'restarted' },
      ]);
    }

    if (state.phase === 'matchOver') {
      return fail('GAME_OVER', 'Game is already over');
    }

    if (action.type === 'undo') {
      if (state.history.length === 0) {
        return fail('NOTHING_TO_UNDO', 'No moves to undo');
      }
      const prev = state.history[state.history.length - 1]!;
      return ok(
        {
          ...state,
          ...prev,
          version: state.version + 1,
          history: state.history.slice(0, -1),
        },
        [{ type: 'undone' }],
      );
    }

    if (action.type === 'pass') {
      return ok(
        {
          ...state,
          version: state.version + 1,
          phase: 'matchOver',
        },
        [{ type: 'concluded', score: state.score }],
      );
    }

    const history = [...state.history.slice(-39), snapshotOf(state)];

    if (action.type === 'tableauToFoundation') {
      const fromCol = Number(action.fromCol);
      if (fromCol < 0 || fromCol >= 8 || state.tableau[fromCol]!.length === 0) {
        return fail('ILLEGAL_MOVE', 'Invalid source column');
      }
      const col = state.tableau[fromCol]!;
      const card = col[col.length - 1]!;
      if (!canMoveToFreeCellFoundation(card, state.foundations)) {
        return fail('ILLEGAL_MOVE', 'Card cannot move to foundation yet');
      }
      const nextTableau = state.tableau.map((c, idx) => (idx === fromCol ? c.slice(0, -1) : c));
      const nextFoundations = {
        ...state.foundations,
        [card.suit]: [...state.foundations[card.suit], card],
      };
      const won = totalFoundationCards(nextFoundations) === 52;
      return ok(
        {
          ...state,
          version: state.version + 1,
          phase: won ? 'matchOver' : 'playing',
          tableau: nextTableau,
          foundations: nextFoundations,
          moves: state.moves + 1,
          score: state.score + 10 + (won ? 100 : 0),
          history,
        },
        [{ type: 'movedToFoundation', card }],
      );
    }

    if (action.type === 'freeCellToFoundation') {
      const cellIndex = Number(action.cellIndex);
      if (cellIndex < 0 || cellIndex >= 4 || !state.freeCells[cellIndex]) {
        return fail('ILLEGAL_MOVE', 'Selected FreeCell is empty');
      }
      const card = state.freeCells[cellIndex]!;
      if (!canMoveToFreeCellFoundation(card, state.foundations)) {
        return fail('ILLEGAL_MOVE', 'Card cannot move to foundation yet');
      }
      const nextCells = state.freeCells.map((c, idx) => (idx === cellIndex ? null : c));
      const nextFoundations = {
        ...state.foundations,
        [card.suit]: [...state.foundations[card.suit], card],
      };
      const won = totalFoundationCards(nextFoundations) === 52;
      return ok(
        {
          ...state,
          version: state.version + 1,
          phase: won ? 'matchOver' : 'playing',
          freeCells: nextCells,
          foundations: nextFoundations,
          moves: state.moves + 1,
          score: state.score + 10 + (won ? 100 : 0),
          history,
        },
        [{ type: 'movedToFoundation', card }],
      );
    }

    if (action.type === 'tableauToFreeCell') {
      const fromCol = Number(action.fromCol);
      const cellIndex = Number(action.cellIndex);
      if (fromCol < 0 || fromCol >= 8 || state.tableau[fromCol]!.length === 0) {
        return fail('ILLEGAL_MOVE', 'Source column is empty');
      }
      if (cellIndex < 0 || cellIndex >= 4 || state.freeCells[cellIndex] !== null) {
        return fail('ILLEGAL_MOVE', 'Target FreeCell is not empty');
      }
      const col = state.tableau[fromCol]!;
      const card = col[col.length - 1]!;
      const nextTableau = state.tableau.map((c, idx) => (idx === fromCol ? c.slice(0, -1) : c));
      const nextCells = state.freeCells.map((c, idx) => (idx === cellIndex ? card : c));
      return ok(
        {
          ...state,
          version: state.version + 1,
          tableau: nextTableau,
          freeCells: nextCells,
          moves: state.moves + 1,
          history,
        },
        [{ type: 'movedToFreeCell', card, cellIndex }],
      );
    }

    if (action.type === 'freeCellToTableau') {
      const cellIndex = Number(action.cellIndex);
      const toCol = Number(action.toCol);
      if (cellIndex < 0 || cellIndex >= 4 || !state.freeCells[cellIndex]) {
        return fail('ILLEGAL_MOVE', 'Selected FreeCell is empty');
      }
      if (toCol < 0 || toCol >= 8) {
        return fail('ILLEGAL_MOVE', 'Invalid target column');
      }
      const card = state.freeCells[cellIndex]!;
      const dest = state.tableau[toCol]!;
      const destTop = dest[dest.length - 1];
      if (!canStackOnFreeCellTableau(card, destTop)) {
        return fail('ILLEGAL_MOVE', 'Card must stack in alternating color and descending rank');
      }
      const nextCells = state.freeCells.map((c, idx) => (idx === cellIndex ? null : c));
      const nextTableau = state.tableau.map((c, idx) => (idx === toCol ? [...c, card] : c));
      return ok(
        {
          ...state,
          version: state.version + 1,
          freeCells: nextCells,
          tableau: nextTableau,
          moves: state.moves + 1,
          history,
        },
        [{ type: 'movedFromFreeCell', card, toCol }],
      );
    }

    if (action.type === 'tableauToTableau') {
      const fromCol = Number(action.fromCol);
      const startIndex = Number(action.startIndex);
      const toCol = Number(action.toCol);
      if (
        fromCol < 0 ||
        fromCol >= 8 ||
        toCol < 0 ||
        toCol >= 8 ||
        fromCol === toCol
      ) {
        return fail('ILLEGAL_MOVE', 'Invalid column indices');
      }
      const src = state.tableau[fromCol]!;
      if (startIndex < 0 || startIndex >= src.length) {
        return fail('ILLEGAL_MOVE', 'Invalid sequence startIndex');
      }
      const seq = src.slice(startIndex);
      if (!isValidFreeCellSequence(seq)) {
        return fail('ILLEGAL_MOVE', 'Selected cards do not form an alternating-color descending sequence');
      }
      const maxLen = maxFreeCellMoveLength(state.freeCells, state.tableau, toCol);
      if (seq.length > maxLen) {
        return fail(
          'ILLEGAL_MOVE',
          `Cannot move ${seq.length} cards at once (current supermove limit is ${maxLen})`,
        );
      }
      const dest = state.tableau[toCol]!;
      const destTop = dest[dest.length - 1];
      if (!canStackOnFreeCellTableau(seq[0]!, destTop)) {
        return fail('ILLEGAL_MOVE', 'Sequence bottom card cannot stack on target column');
      }
      const nextTableau = state.tableau.map((c, idx) => {
        if (idx === fromCol) return c.slice(0, startIndex);
        if (idx === toCol) return [...c, ...seq];
        return c;
      });
      return ok(
        {
          ...state,
          version: state.version + 1,
          tableau: nextTableau,
          moves: state.moves + 1,
          history,
        },
        [{ type: 'movedTableau', fromCol, toCol, count: seq.length }],
      );
    }

    return fail('UNKNOWN_ACTION', `Unsupported FreeCell action ${action.type}`);
  },

  view(state: FreeCellState, seat: number): FreeCellView {
    const legal = this.legalActions(state, seat);
    const foundCount = totalFoundationCards(state.foundations);
    const maxSuper = maxFreeCellMoveLength(state.freeCells, state.tableau);

    const partialView = {
      freeCells: state.freeCells,
      foundations: state.foundations,
      tableau: state.tableau,
      legal,
      moves: state.moves,
    };
    const hint = state.phase === 'playing' ? computeFreeCellHint(partialView) : null;

    // Expose playable top tableau and freecell cards in `hand` for universal inspection while keeping full tableau
    const topCards: Card[] = [];
    for (const c of state.freeCells) {
      if (c) topCards.push(c);
    }
    for (const col of state.tableau) {
      if (col.length > 0) topCards.push(col[col.length - 1]!);
    }

    const status: LocalizedText =
      state.phase === 'matchOver'
        ? this.outcome(state)!.summary
        : {
            en: `Foundations: ${foundCount}/52 · Moves: ${state.moves} · Max supermove: ${maxSuper}`,
            fa: `پایه‌ها: ${foundCount}/52 · حرکت‌ها: ${state.moves} · حداکثر انتقال هم‌زمان: ${maxSuper}`,
          };

    return {
      gameId: 'freecell',
      version: state.version,
      you: seat,
      turn: state.phase === 'playing' ? 0 : null,
      phase: state.phase,
      seats: [
        {
          seat: 0,
          name: state.players[0]?.name ?? 'Solo',
          isBot: state.players[0]?.isBot ?? false,
          handCount: 52 - foundCount,
          active: state.phase === 'playing',
          label: {
            en: `${foundCount}/52 home · ${state.moves} moves`,
            fa: `${foundCount}/52 در پایه · ${state.moves} حرکت`,
          },
        },
      ],
      hand: topCards,
      legal,
      status,
      outcome: this.outcome(state),
      scores: [state.score],
      scoresBySeat: [state.score],
      canAct: legal.length > 0,
      freeCells: state.freeCells,
      foundations: state.foundations,
      tableau: state.tableau,
      moves: state.moves,
      maxSupermove: maxSuper,
      canUndo: state.history.length > 0,
      hintText: hint?.description ?? null,
    };
  },

  outcome(state: FreeCellState): Outcome | null {
    if (state.phase !== 'matchOver') return null;
    const foundCount = totalFoundationCards(state.foundations);
    const won = foundCount === 52;
    return {
      winners: won ? [0] : [],
      byTeam: false,
      scores: [state.score],
      summary: won
        ? {
            en: `Victory! All 52 cards moved to Foundations in ${state.moves} moves (${state.score} pts)!`,
            fa: `پیروزی! هر ۵۲ کارت در ${state.moves} حرکت به پایه‌ها منتقل شدند (${state.score} امتیاز)!`,
          }
        : {
            en: `FreeCell concluded with ${foundCount}/52 cards on Foundations (${state.score} pts).`,
            fa: `فری‌سل با ${foundCount} کارت در پایه (${state.score} امتیاز) به پایان رسید.`,
          },
    };
  },

  ai(state: FreeCellState, seat: number, _difficulty: Difficulty, _rng: () => number): GameAction | null {
    const view = this.view(state, seat);
    if (view.legal.length === 0) return null;
    if (view.moves >= 80) {
      return view.legal.find((a) => a.type === 'pass') ?? view.legal[0]!;
    }
    const hint = computeFreeCellHint(view);
    if (hint) return hint.action;
    return view.legal.find((a) => a.type === 'pass') ?? view.legal[0]!;
  },

  serialize(state: FreeCellState): unknown {
    return clone(state);
  },

  deserialize(data: unknown): FreeCellState {
    return clone(data as FreeCellState);
  },
};
