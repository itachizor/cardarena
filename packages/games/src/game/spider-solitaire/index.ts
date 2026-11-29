/**
 * Spider Solitaire — 104-card two-deck patience game with selectable 1-suit,
 * 2-suit, and 4-suit difficulties.
 *
 * Rules & Gameplay:
 *  - Uses 104 cards (8 complete 13-card suits):
 *    • 1-Suit (Beginner): 8 sets of Spades (`♠`).
 *    • 2-Suit (Intermediate): 4 sets of Spades (`♠`) and 4 sets of Hearts (`♥`).
 *    • 4-Suit (Expert): 2 full 52-card decks (`♠, ♥, ♦, ♣`).
 *  - Deal: 10 tableau columns. First 4 columns have 6 cards (5 face-down, 1
 *    face-up); remaining 6 columns have 5 cards (4 face-down, 1 face-up) = 54
 *    tableau cards + 50 stock cards (5 deals of 10 cards).
 *  - Movement (`tableauToTableau`):
 *    • Any top card or contiguous same-suit descending sequence may be moved as
 *      a unit onto any card 1 rank higher (regardless of suit) or onto an empty
 *      column.
 *    • Exposing a face-down column automatically flips its top card face-up.
 *  - Completed Suit Removal (`extractCompletedSpiderSuits`):
 *    • Whenever a contiguous 13-card King-to-Ace sequence of the SAME suit is
 *      assembled at the bottom of a column, it is automatically removed to the
 *      completed suits area (+100 pts) and any newly uncovered card flips up.
 *  - Stock Deal Restriction (`canDealSpiderRow`):
 *    • Dealing 10 cards from the stock (1 onto each column) is strictly
 *      forbidden while any tableau column is empty (unless fewer than 10 cards
 *      remain on the entire tableau).
 */
import { RANKS, SUITS, cryptoShuffle, makeCard, shuffle, type Card, type Suit } from '@cardarena/rules-engine';
import { clone, rngFromSeed } from '../../shared/cards.js';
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

export type SpiderSuitCount = 1 | 2 | 4;

export interface SpiderColumn {
  readonly hidden: readonly Card[];
  readonly visible: readonly Card[];
}

export interface SpiderSnapshot {
  readonly stock: readonly Card[];
  readonly tableau: readonly SpiderColumn[];
  readonly completedSuits: readonly Suit[];
  readonly moves: number;
  readonly score: number;
}

export interface SpiderState extends SpiderSnapshot {
  readonly version: number;
  readonly phase: 'playing' | 'matchOver';
  readonly players: readonly PlayerSpec[];
  readonly suitCount: SpiderSuitCount;
  readonly history: readonly SpiderSnapshot[];
  readonly seed: number | null;
}

export interface SpiderView extends BaseView {
  readonly suitCount: SpiderSuitCount;
  readonly stockCount: number;
  readonly stockDealsLeft: number;
  readonly canDealRow: boolean;
  readonly tableau: readonly { readonly hiddenCount: number; readonly visible: readonly Card[] }[];
  readonly completedSuits: readonly Suit[];
  readonly moves: number;
  readonly canUndo: boolean;
}

export function spiderRankOrder(card: Card): number {
  return card.rank === 'A' ? 1 : card.value;
}

/**
 * Creates a canonical unshuffled 104-card Spider Solitaire deck for 1, 2, or 4 suits.
 */
export function createSpiderDeck104(suitCount: SpiderSuitCount = 1): Card[] {
  const suitsPattern: Suit[] =
    suitCount === 1
      ? ['spades', 'spades', 'spades', 'spades', 'spades', 'spades', 'spades', 'spades']
      : suitCount === 2
        ? ['spades', 'hearts', 'spades', 'hearts', 'spades', 'hearts', 'spades', 'hearts']
        : [...SUITS, ...SUITS];

  const copyCounter = new Map<string, number>();
  const cards: Card[] = [];

  for (const suit of suitsPattern) {
    for (const rank of RANKS) {
      const base = makeCard(suit, rank);
      const count = (copyCounter.get(base.id) ?? 0) + 1;
      copyCounter.set(base.id, count);
      const id = count === 1 ? base.id : `${base.id}_${count}`;
      cards.push({ ...base, id });
    }
  }
  return cards;
}

export function buildSpiderDeck104(
  seed?: number | null,
  suitCount: SpiderSuitCount = 1,
  explicit?: readonly Card[],
): Card[] {
  if (explicit && explicit.length === 104) {
    return explicit.slice();
  }
  const base = createSpiderDeck104(suitCount);
  if (typeof seed === 'number') {
    return shuffle(base, rngFromSeed(seed));
  }
  return cryptoShuffle(base);
}

/**
 * In Spider Solitaire, a sequence of cards can be moved together if and only if
 * all cards share the same suit and descend by 1 rank at each step.
 */
export function isValidSpiderMoveSequence(cards: readonly Card[]): boolean {
  if (cards.length === 0) return false;
  const suit = cards[0]!.suit;
  for (let i = 1; i < cards.length; i += 1) {
    if (
      cards[i]!.suit !== suit ||
      spiderRankOrder(cards[i]!) !== spiderRankOrder(cards[i - 1]!) - 1
    ) {
      return false;
    }
  }
  return true;
}

/**
 * Checks whether `movingBottom` can be placed onto `targetTop` in Spider Solitaire:
 * any card may go onto an empty column, or onto a card of rank `spiderRankOrder(movingBottom) + 1`
 * (regardless of suit).
 */
export function canStackOnSpiderColumn(movingBottom: Card, targetTop: Card | undefined): boolean {
  if (!targetTop) return true;
  return spiderRankOrder(movingBottom) === spiderRankOrder(targetTop) - 1;
}

/**
 * Checks if dealing a new row of 10 cards from the stock is legal:
 * stock must have at least 10 cards, and no tableau column may be empty (unless
 * total cards across all tableau columns is < 10).
 */
export function canDealSpiderRow(
  stock: readonly Card[],
  tableau: readonly SpiderColumn[],
): boolean {
  if (stock.length < 10) return false;
  const totalTableauCards = tableau.reduce(
    (sum, col) => sum + col.hidden.length + col.visible.length,
    0,
  );
  if (totalTableauCards >= 10 && tableau.some((col) => col.visible.length === 0)) {
    return false;
  }
  return true;
}

/**
 * Inspects all 10 tableau columns and removes any completed 13-card K-to-A
 * same-suit sequences at the bottom of a column, flipping newly uncovered
 * hidden cards as needed.
 */
export function normalizeSpiderTableau(
  tableau: readonly SpiderColumn[],
  completedSuits: readonly Suit[],
): { tableau: SpiderColumn[]; completedSuits: Suit[]; suitsCompletedDelta: number } {
  const nextCompleted = [...completedSuits];
  let delta = 0;

  const nextTableau = tableau.map((col) => {
    const hidden = [...col.hidden];
    let visible = [...col.visible];

    // Flip top hidden card if visible is empty
    if (visible.length === 0 && hidden.length > 0) {
      visible = [hidden.pop()!];
    }

    // Check if the last 13 cards of `visible` form K..A of the same suit
    while (visible.length >= 13) {
      const tail = visible.slice(visible.length - 13);
      if (
        spiderRankOrder(tail[0]!) === 13 &&
        spiderRankOrder(tail[12]!) === 1 &&
        isValidSpiderMoveSequence(tail)
      ) {
        visible = visible.slice(0, visible.length - 13);
        nextCompleted.push(tail[0]!.suit);
        delta += 1;
        if (visible.length === 0 && hidden.length > 0) {
          visible = [hidden.pop()!];
        }
      } else {
        break;
      }
    }

    return { hidden, visible };
  });

  return { tableau: nextTableau, completedSuits: nextCompleted, suitsCompletedDelta: delta };
}

function snapshotOf(state: SpiderState): SpiderSnapshot {
  return {
    stock: state.stock.slice(),
    tableau: state.tableau.map((col) => ({
      hidden: col.hidden.slice(),
      visible: col.visible.slice(),
    })),
    completedSuits: state.completedSuits.slice(),
    moves: state.moves,
    score: state.score,
  };
}

function dealSpider(
  players: readonly PlayerSpec[],
  seed: number | null,
  suitCount: SpiderSuitCount,
  explicitDeck?: readonly Card[],
  version = 1,
): SpiderState {
  const deck = buildSpiderDeck104(seed, suitCount, explicitDeck);
  const tableau: SpiderColumn[] = [];

  for (let col = 0; col < 10; col += 1) {
    const hiddenCount = col < 4 ? 5 : 4;
    const hidden: Card[] = [];
    for (let i = 0; i < hiddenCount; i += 1) {
      hidden.push(deck.shift()!);
    }
    const visible = [deck.shift()!];
    tableau.push({ hidden, visible });
  }

  return {
    version,
    phase: 'playing',
    players,
    suitCount,
    stock: deck, // 50 cards remaining (5 deals of 10)
    tableau,
    completedSuits: [],
    moves: 0,
    score: 500,
    history: [],
    seed,
  };
}

const meta: GameMeta = {
  id: 'spider-solitaire',
  name: { en: 'Spider Solitaire', fa: 'پاسور عنکبوتی (اسپایدر)' },
  tagline: {
    en: 'Ten columns, 104 cards, selectable 1/2/4-suit modes & King-to-Ace suit sweeps.',
    fa: 'ده ستون، ۱۰۴ کارت، انتخاب حالت ۱ یا ۲ یا ۴ خال و تکمیل ردیف‌های شاه تا آس.',
  },
  description: {
    en: 'The grand two-deck solitaire challenge. Build same-suit descending runs from King to Ace across 10 columns, deal five 10-card stock rows, and master 1-Suit, 2-Suit, or 4-Suit modes!',
    fa: 'بزرگ‌ترین چالش پاسور تک‌نفره با دو دسته کارت. در ۱۰ ستون ردیف‌های نزولی هم‌خال از شاه تا آس بسازید، ۵ نوبت کارت از ذخیره پخش کنید و در حالت‌های ۱، ۲ یا ۴ خال مهارت خود را بسنجید!',
  },
  rules: {
    en: [
      'Uses 104 cards across 10 tableau columns (54 dealt to the tableau, 50 in 5 stock deals of 10).',
      'Any top card or same-suit descending sequence may move onto a card 1 rank higher (any suit) or an empty column.',
      'Assembling a complete 13-card King-to-Ace sequence of the same suit removes it from the board (+100 pts).',
      'Dealing from the stock places 1 face-up card on each of the 10 columns; no column may be empty when dealing from the stock.',
      'Complete all 8 King-to-Ace suit sequences to win!',
    ],
    fa: [
      'با ۱۰۴ کارت در ۱۰ ستون بازی می‌شود (۵۴ کارت در ستون‌ها و ۵۰ کارت در ۵ نوبت پخش ۱۰تایی از ذخیره).',
      'هر کارت رویی یا دنباله نزولی هم‌خال می‌تواند روی کارتی با ۱ رتبه بالاتر (از هر خال) یا در ستون خالی قرار گیرد.',
      'تکمیل یک ردیف ۱۳ کارتی از شاه تا آسِ هم‌خال، آن ردیف را از زمین جمع می‌کند (+۱۰۰ امتیاز).',
      'پخش کارت از ذخیره به هر ۱۰ ستون ۱ کارت اضافه می‌کند؛ هنگام پخش از ذخیره هیچ ستونی نباید خالی باشد.',
      'با تکمیل هر ۸ ردیف شاه تا آس برنده می‌شوید!',
    ],
  },
  minPlayers: 1,
  maxPlayers: 1,
  teamPlay: false,
  offline: true,
  online: false,
  difficulty: 2,
  accent: '#3d5a80',
  minutes: 15,
  order: 48,
};

export const spiderSolitaireGame: GameDefinition<SpiderState, SpiderView> = {
  meta,

  create(options: CreateOptions): SpiderState {
    if (options.players.length !== 1) {
      throw new Error('Spider Solitaire is a 1-player solo game');
    }
    const rawSuitCount = Number(options.options?.suitCount ?? 1);
    const suitCount: SpiderSuitCount =
      rawSuitCount === 4 ? 4 : rawSuitCount === 2 ? 2 : 1;
    const seed = typeof options.seed === 'number' ? options.seed : null;
    return dealSpider(options.players, seed, suitCount, options.deck, 1);
  },

  legalActions(state: SpiderState, seat: number): readonly GameAction[] {
    if (seat !== 0 || state.phase === 'matchOver') return [];
    const actions: GameAction[] = [];

    // 1. Tableau sequence -> Tableau
    for (let fromCol = 0; fromCol < 10; fromCol += 1) {
      const src = state.tableau[fromCol]!;
      if (src.visible.length === 0) continue;
      for (let startIndex = src.visible.length - 1; startIndex >= 0; startIndex -= 1) {
        const seq = src.visible.slice(startIndex);
        if (!isValidSpiderMoveSequence(seq)) break;
        const movingBottom = seq[0]!;
        for (let toCol = 0; toCol < 10; toCol += 1) {
          if (toCol === fromCol) continue;
          const dest = state.tableau[toCol]!;
          // Skip redundant move of an entire column (with no hidden cards) to another empty column
          if (startIndex === 0 && src.hidden.length === 0 && dest.visible.length === 0) {
            continue;
          }
          const destTop = dest.visible[dest.visible.length - 1];
          if (canStackOnSpiderColumn(movingBottom, destTop)) {
            actions.push({ type: 'tableauToTableau', fromCol, startIndex, toCol });
          }
        }
      }
    }

    // 2. Deal 10-card row from stock
    if (canDealSpiderRow(state.stock, state.tableau)) {
      actions.push({ type: 'dealRow' });
    }

    // 3. Undo & Pass
    if (state.history.length > 0) {
      actions.push({ type: 'undo' });
    }
    actions.push({ type: 'pass' });

    return actions;
  },

  act(state: SpiderState, seat: number, action: GameAction): ApplyResult<SpiderState> {
    if (seat !== 0) {
      return fail('INVALID_SEAT', 'Spider Solitaire only has seat 0');
    }

    if (action.type === 'restart') {
      const nextSeed = typeof action.seed === 'number' ? action.seed : state.seed;
      const rawSuit = Number(action.suitCount ?? state.suitCount);
      const suitCount: SpiderSuitCount = rawSuit === 4 ? 4 : rawSuit === 2 ? 2 : 1;
      return ok(dealSpider(state.players, nextSeed, suitCount, undefined, state.version + 1), [
        { type: 'restarted', suitCount },
      ]);
    }

    if (action.type === 'setSuitCount') {
      const rawSuit = Number(action.suitCount ?? 1);
      const suitCount: SpiderSuitCount = rawSuit === 4 ? 4 : rawSuit === 2 ? 2 : 1;
      return ok(dealSpider(state.players, state.seed, suitCount, undefined, state.version + 1), [
        { type: 'suitCountChanged', suitCount },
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

    if (action.type === 'dealRow' || action.type === 'draw') {
      if (!canDealSpiderRow(state.stock, state.tableau)) {
        if (state.stock.length < 10) {
          return fail('EMPTY_STOCK', 'No stock deals remaining');
        }
        return fail('EMPTY_COLUMN', 'Fill all empty tableau columns before dealing from the stock');
      }

      const stock = [...state.stock];
      const rawTableau = state.tableau.map((col) => ({
        hidden: col.hidden.slice(),
        visible: [...col.visible, stock.shift()!],
      }));

      const normalized = normalizeSpiderTableau(rawTableau, state.completedSuits);
      const won = normalized.completedSuits.length === 8;

      return ok(
        {
          ...state,
          version: state.version + 1,
          phase: won ? 'matchOver' : 'playing',
          stock,
          tableau: normalized.tableau,
          completedSuits: normalized.completedSuits,
          moves: state.moves + 1,
          score: Math.max(0, state.score - 1 + normalized.suitsCompletedDelta * 100),
          history,
        },
        [{ type: 'dealtRow', suitsCompleted: normalized.suitsCompletedDelta }],
      );
    }

    if (action.type === 'tableauToTableau') {
      const fromCol = Number(action.fromCol);
      const startIndex = Number(action.startIndex);
      const toCol = Number(action.toCol);

      if (
        fromCol < 0 ||
        fromCol >= 10 ||
        toCol < 0 ||
        toCol >= 10 ||
        fromCol === toCol
      ) {
        return fail('ILLEGAL_MOVE', 'Invalid column indices');
      }

      const src = state.tableau[fromCol]!;
      if (startIndex < 0 || startIndex >= src.visible.length) {
        return fail('ILLEGAL_MOVE', 'Invalid sequence startIndex');
      }

      const seq = src.visible.slice(startIndex);
      if (!isValidSpiderMoveSequence(seq)) {
        return fail('ILLEGAL_MOVE', 'Can only move a descending sequence of the same suit');
      }

      const dest = state.tableau[toCol]!;
      const destTop = dest.visible[dest.visible.length - 1];
      if (!canStackOnSpiderColumn(seq[0]!, destTop)) {
        return fail('ILLEGAL_MOVE', 'Target card must be 1 rank higher than the moving sequence');
      }

      const rawTableau = state.tableau.map((col, idx) => {
        if (idx === fromCol) {
          return { hidden: col.hidden.slice(), visible: col.visible.slice(0, startIndex) };
        }
        if (idx === toCol) {
          return { hidden: col.hidden.slice(), visible: [...col.visible, ...seq] };
        }
        return col;
      });

      const normalized = normalizeSpiderTableau(rawTableau, state.completedSuits);
      const won = normalized.completedSuits.length === 8;

      return ok(
        {
          ...state,
          version: state.version + 1,
          phase: won ? 'matchOver' : 'playing',
          tableau: normalized.tableau,
          completedSuits: normalized.completedSuits,
          moves: state.moves + 1,
          score: Math.max(0, state.score - 1 + normalized.suitsCompletedDelta * 100),
          history,
        },
        [{ type: 'movedTableau', fromCol, toCol, suitsCompleted: normalized.suitsCompletedDelta }],
      );
    }

    return fail('UNKNOWN_ACTION', `Unsupported Spider Solitaire action ${action.type}`);
  },

  view(state: SpiderState, seat: number): SpiderView {
    const legal = this.legalActions(state, seat);
    const stockDealsLeft = Math.floor(state.stock.length / 10);
    const canDealRow = canDealSpiderRow(state.stock, state.tableau);

    const topCards: Card[] = [];
    for (const col of state.tableau) {
      if (col.visible.length > 0) {
        topCards.push(col.visible[col.visible.length - 1]!);
      }
    }

    const status: LocalizedText =
      state.phase === 'matchOver'
        ? this.outcome(state)!.summary
        : {
            en: `${state.suitCount}-Suit Spider · Completed: ${state.completedSuits.length}/8 · Stock deals: ${stockDealsLeft} · Moves: ${state.moves}`,
            fa: `عنکبوتی ${state.suitCount} خال · تکمیل‌شده: ${state.completedSuits.length}/8 · نوبت ذخیره: ${stockDealsLeft} · حرکت: ${state.moves}`,
          };

    return {
      gameId: 'spider-solitaire',
      version: state.version,
      you: seat,
      turn: state.phase === 'playing' ? 0 : null,
      phase: state.phase,
      seats: [
        {
          seat: 0,
          name: state.players[0]?.name ?? 'Solo',
          isBot: state.players[0]?.isBot ?? false,
          handCount: 104 - state.completedSuits.length * 13,
          active: state.phase === 'playing',
          label: {
            en: `${state.completedSuits.length}/8 suits · ${state.score} pts`,
            fa: `${state.completedSuits.length}/8 ردیف · ${state.score} امتیاز`,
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
      suitCount: state.suitCount,
      stockCount: state.stock.length,
      stockDealsLeft,
      canDealRow,
      tableau: state.tableau.map((col) => ({
        hiddenCount: col.hidden.length,
        visible: col.visible,
      })),
      completedSuits: state.completedSuits,
      moves: state.moves,
      canUndo: state.history.length > 0,
    };
  },

  outcome(state: SpiderState): Outcome | null {
    if (state.phase !== 'matchOver') return null;
    const won = state.completedSuits.length === 8;
    return {
      winners: won ? [0] : [],
      byTeam: false,
      scores: [state.score],
      summary: won
        ? {
            en: `Spider Solitaire Complete! All 8 suits cleared in ${state.moves} moves (${state.score} pts)!`,
            fa: `پیروزی کامل در پاسور عنکبوتی! هر ۸ ردیف در ${state.moves} حرکت تکمیل شد (${state.score} امتیاز)!`,
          }
        : {
            en: `Spider Solitaire finished with ${state.completedSuits.length}/8 suits completed (${state.score} pts).`,
            fa: `پاسور عنکبوتی با تکمیل ${state.completedSuits.length} از ۸ ردیف (${state.score} امتیاز) پایان یافت.`,
          },
    };
  },

  ai(state: SpiderState, seat: number, _difficulty: Difficulty, _rng: () => number): GameAction | null {
    const view = this.view(state, seat);
    if (view.legal.length === 0) return null;
    if (view.moves >= 60) {
      return view.legal.find((a) => a.type === 'pass') ?? view.legal[0]!;
    }

    // Prioritize tableau moves that build same-suit sequences or uncover hidden cards without breaking existing runs
    const productiveMoves = view.legal.filter((a) => {
      if (a.type !== 'tableauToTableau') return false;
      const fromCol = view.tableau[Number(a.fromCol)];
      const toCol = view.tableau[Number(a.toCol)];
      if (!fromCol || !toCol) return false;
      const startIdx = Number(a.startIndex);
      const movingCard = fromCol.visible[startIdx];
      if (!movingCard) return false;

      // If startIdx > 0 and card above is already connected, don't split it
      if (startIdx > 0) {
        const above = fromCol.visible[startIdx - 1]!;
        if (spiderRankOrder(above) === spiderRankOrder(movingCard) + 1) {
          return false;
        }
      }

      // Moving from startIdx === 0 when hiddenCount > 0 uncovers a hidden card!
      if (startIdx === 0 && fromCol.hiddenCount > 0 && toCol.visible.length > 0) {
        return true;
      }

      // Moving onto a non-empty column of the same suit
      const destTop = toCol.visible[toCol.visible.length - 1];
      if (destTop && destTop.suit === movingCard.suit && startIdx === 0) {
        return true;
      }

      // Filling an empty column so a stock deal becomes possible
      if (toCol.visible.length === 0 && startIdx > 0) {
        return true;
      }
      return false;
    });

    if (productiveMoves.length > 0) {
      return productiveMoves[0]!;
    }

    const dealAct = view.legal.find((a) => a.type === 'dealRow');
    if (dealAct) return dealAct;

    return view.legal.find((a) => a.type === 'pass') ?? view.legal[0]!;
  },

  serialize(state: SpiderState): unknown {
    return clone(state);
  },

  deserialize(data: unknown): SpiderState {
    return clone(data as SpiderState);
  },
};
