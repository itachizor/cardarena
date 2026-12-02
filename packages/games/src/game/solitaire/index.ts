/**
 * Solitaire Klondike — single-player (offline only, as required by §2 & §7).
 *
 * Rules summary:
 *  - Seven tableau columns: column `i` (0..6) starts with `i` face-down cards
 *    and 1 face-up card on top (28 tableau cards; 24 in the stock).
 *  - Four foundations (one per suit) build up from Ace (`1`) to King (`13`).
 *    Note: in `Card`, Ace has `value = 14`; for Klondike rank order we use
 *    `klondikeOrder(card)` where Ace = 1, 2 = 2, …, K = 13.
 *  - Tableau columns build down in alternating colours (red on black, black on
 *    red). Any face-up run at the bottom of a column may be moved together as a
 *    unit. Only a King (or a stack headed by a King) may fill an empty column.
 *  - Whenever the face-up cards of a column are moved away, the new top
 *    face-down card flips face-up automatically (+5 points).
 *  - Drawing (`draw`): flips `drawCount` (1 or 3, configurable) cards from the
 *    stock to the waste. When the stock is empty, `recycle` turns the waste
 *    back over into the stock in order.
 *  - Undo (`undo`) restores the previous snapshot from a bounded history stack;
 *    `restart` re-deals the current seed (or a new seed if requested).
 *  - You win as soon as all 52 cards rest on the four foundations.
 */
import { SUITS, type Card, type Suit } from '@cardarena/rules-engine';
import { buildDeck, clone, isRedCard } from '../../shared/cards.js';
import type {
  ApplyResult,
  BaseView,
  CreateOptions,
  Difficulty,
  GameAction,
  GameDefinition,
  GameMeta,
  Outcome,
} from '../../shared/types.js';
import { fail, ok } from '../../shared/types.js';

export const SOLITAIRE_META: GameMeta = {
  id: 'solitaire',
  name: { en: 'Solitaire Klondike', fa: 'سولیتیر (کلوندایک)' },
  tagline: { en: 'Clear the seven columns. Stack Ace to King.', fa: 'هفت ستون را باز کن و از آس تا شاه بچین.' },
  description: {
    en: 'The timeless single-player patience game. Build alternating-colour cascades across seven columns, flip hidden cards, and send every suit home from Ace to King.',
    fa: 'بازی کلاسیک و تک‌نفره. ستون‌ها را یک‌درمیان قرمز و مشکی به ترتیب نزولی بچین، کارت‌های پنهان را رو کن و هر چهار خال را از آس تا شاه کامل کن.',
  },
  rules: {
    en: [
      'Seven tableau columns hold 1 to 7 cards, with the top card of each column face-up.',
      'Foundations build up by suit from Ace to King.',
      'Tableau columns build down in alternating colours (red on black, black on red).',
      'Only a King (or a face-up stack led by a King) may move to an empty column.',
      'Flip 1 or 3 cards at a time from the stock to the waste; recycle the waste when empty.',
      'Undo your last move at any time. Move all 52 cards to the foundations to win.',
    ],
    fa: [
      'هفت ستون از ۱ تا ۷ کارت دارند و کارت رویی هر ستون باز است.',
      'خانه‌های پایه به تفکیک خال از آس تا شاه به ترتیب صعودی چیده می‌شوند.',
      'ستون‌ها به صورت نزولی و با رنگ متناوب (قرمز روی مشکی و برعکس) ساخته می‌شوند.',
      'فقط شاه (یا دسته‌ای با سرگروهی شاه) می‌تواند به ستون خالی برود.',
      'هر بار ۱ یا ۳ کارت از دسته ورق بزنید؛ پس از اتمام دسته، کارت‌های ورق‌خورده برمی‌گردند.',
      'در هر لحظه می‌توانید حرکت قبلی را بازگردانید. با انتقال هر ۵۲ کارت به پایه‌ها برنده می‌شوید.',
    ],
  },
  minPlayers: 1,
  maxPlayers: 1,
  teamPlay: false,
  offline: true,
  online: false, // Single-player by design (§2, §7).
  difficulty: 1,
  accent: '#56b36b',
  minutes: 8,
  order: 9,
};

export interface TableauColumn {
  readonly hidden: readonly Card[];
  readonly visible: readonly Card[];
}

export interface SolitaireSnapshot {
  readonly stock: readonly Card[];
  readonly waste: readonly Card[];
  readonly foundations: Readonly<Record<Suit, readonly Card[]>>;
  readonly tableau: readonly TableauColumn[];
  readonly moves: number;
  readonly score: number;
}

export interface SolitaireState extends SolitaireSnapshot {
  readonly version: number;
  readonly drawCount: 1 | 3;
  readonly phase: 'playing' | 'matchOver';
  readonly history: readonly SolitaireSnapshot[];
  readonly seed: number | null;
}

export interface SolitaireView extends BaseView {
  readonly drawCount: 1 | 3;
  readonly stockCount: number;
  readonly waste: readonly Card[];
  readonly foundations: Readonly<Record<Suit, readonly Card[]>>;
  readonly tableau: readonly { readonly hiddenCount: number; readonly visible: readonly Card[] }[];
  readonly moves: number;
  readonly canUndo: boolean;
}

export function klondikeOrder(card: Card): number {
  return card.rank === 'A' ? 1 : card.value;
}

export function canStackOnTableau(movingTop: Card, targetBottom: Card | undefined): boolean {
  if (!targetBottom) return movingTop.rank === 'K';
  return isRedCard(movingTop) !== isRedCard(targetBottom) && klondikeOrder(movingTop) === klondikeOrder(targetBottom) - 1;
}

export function canMoveToFoundation(card: Card, pile: readonly Card[], suit: Suit): boolean {
  if (card.suit !== suit) return false;
  const expected = pile.length + 1;
  return klondikeOrder(card) === expected;
}

function dealSolitaire(seed: number | null, drawCount: 1 | 3, explicitDeck?: readonly Card[]): SolitaireState {
  const deck = buildDeck(seed, explicitDeck);
  const tableau: TableauColumn[] = [];
  for (let col = 0; col < 7; col += 1) {
    const hidden: Card[] = [];
    for (let h = 0; h < col; h += 1) hidden.push(deck.shift()!);
    const visible: Card[] = [deck.shift()!];
    tableau.push({ hidden, visible });
  }
  return {
    version: 1,
    drawCount,
    phase: 'playing',
    stock: deck,
    waste: [],
    foundations: { spades: [], hearts: [], diamonds: [], clubs: [] },
    tableau,
    moves: 0,
    score: 0,
    history: [],
    seed,
  };
}

function snapshotOf(state: SolitaireState): SolitaireSnapshot {
  return {
    stock: state.stock,
    waste: state.waste,
    foundations: state.foundations,
    tableau: state.tableau,
    moves: state.moves,
    score: state.score,
  };
}

function flipExposedTop(col: TableauColumn): { column: TableauColumn; flipped: boolean } {
  if (col.visible.length > 0 || col.hidden.length === 0) return { column: col, flipped: false };
  const hidden = col.hidden.slice();
  const top = hidden.pop()!;
  return { column: { hidden, visible: [top] }, flipped: true };
}

function isWon(foundations: Readonly<Record<Suit, readonly Card[]>>): boolean {
  return SUITS.every((s) => foundations[s].length === 13);
}

export const solitaireGame: GameDefinition<SolitaireState, SolitaireView> = {
  meta: SOLITAIRE_META,

  create(options: CreateOptions): SolitaireState {
    if (options.players.length !== 1) {
      throw new Error('Solitaire is a single-player game');
    }
    const rawDraw = Number(options.options?.drawCount ?? 1);
    const drawCount: 1 | 3 = rawDraw === 3 ? 3 : 1;
    return dealSolitaire(options.seed ?? null, drawCount, options.deck);
  },

  legalActions(state: SolitaireState, seat: number): readonly GameAction[] {
    if (seat !== 0 || state.phase === 'matchOver') return [];
    const actions: GameAction[] = [];

    const wasteMoves = (card: Card): GameAction[] => {
      const moves: GameAction[] = [];
      if (canMoveToFoundation(card, state.foundations[card.suit], card.suit)) {
        moves.push({ type: 'wasteToFoundation' });
      }
      state.tableau.forEach((col, toCol) => {
        if (canStackOnTableau(card, col.visible.at(-1))) moves.push({ type: 'wasteToTableau', toCol });
      });
      return moves;
    };
    const wasteTop = state.waste.at(-1);
    if (wasteTop) actions.push(...wasteMoves(wasteTop));

    state.tableau.forEach((col, fromCol) => {
      const top = col.visible[col.visible.length - 1];
      if (top && canMoveToFoundation(top, state.foundations[top.suit], top.suit)) {
        actions.push({ type: 'tableauToFoundation', fromCol });
      }
      col.visible.forEach((card, startIndex) => {
        state.tableau.forEach((targetCol, toCol) => {
          if (toCol === fromCol) return;
          const dest = targetCol.visible[targetCol.visible.length - 1];
          if (!dest && startIndex === 0 && col.hidden.length === 0) return;
          if (canStackOnTableau(card, dest)) {
            actions.push({ type: 'tableauToTableau', fromCol, startIndex, toCol });
          }
        });
      });
    });

    // Check the current pass and the next complete pass, respecting draw-three groups.
    // Without a board move, further recycles expose the same cards in the same order.
    const exposesMove = (cards: readonly Card[]) => {
      for (let end = Math.min(state.drawCount, cards.length); end > 0; end = Math.min(end + state.drawCount, cards.length)) {
        if (wasteMoves(cards[end - 1]!).length) return true;
        if (end === cards.length) break;
      }
      return false;
    };
    const canAdvance = actions.length > 0 || exposesMove(state.stock) ||
      exposesMove([...state.waste, ...state.stock]);
    if (canAdvance && state.stock.length > 0) actions.push({ type: 'draw' });
    else if (canAdvance && state.waste.length > 0) actions.push({ type: 'recycle' });

    for (const suit of SUITS) {
      const top = state.foundations[suit].at(-1);
      if (!top) continue;
      state.tableau.forEach((col, toCol) => {
        if (canStackOnTableau(top, col.visible.at(-1))) actions.push({ type: 'foundationToTableau', suit, toCol });
      });
    }
    if (state.history.length > 0) actions.push({ type: 'undo' });
    actions.push({ type: 'restart' }, { type: 'pass' });
    return actions;
  },

  act(state: SolitaireState, seat: number, action: GameAction): ApplyResult<SolitaireState> {
    if (seat !== 0) return fail('NOT_YOUR_TURN', 'Solitaire is single-player');

    if (action.type === 'restart') {
      const nextSeed = typeof action.seed === 'number' ? action.seed : state.seed;
      const drawCount: 1 | 3 = action.drawCount === 3 ? 3 : action.drawCount === 1 ? 1 : state.drawCount;
      const fresh = dealSolitaire(nextSeed, drawCount);
      return ok({ ...fresh, version: state.version + 1 });
    }

    if (action.type === 'setDrawCount') {
      const drawCount: 1 | 3 = action.drawCount === 3 ? 3 : 1;
      const fresh = dealSolitaire(state.seed, drawCount);
      return ok({ ...fresh, version: state.version + 1 });
    }

    if (action.type === 'undo') {
      if (state.history.length === 0) return fail('NOTHING_TO_UNDO', 'No move to undo');
      const prev = state.history[state.history.length - 1];
      return ok({
        ...state,
        ...prev,
        version: state.version + 1,
        phase: 'playing',
        history: state.history.slice(0, -1),
      });
    }

    if (state.phase === 'matchOver') return fail('GAME_OVER', 'This deal has ended');
    if (action.type === 'pass') return ok({ ...state, phase: 'matchOver', version: state.version + 1 });
    const history = [...state.history.slice(-39), snapshotOf(state)];

    if (action.type === 'draw') {
      if (state.stock.length === 0) return fail('EMPTY_STOCK', 'Stock is empty — recycle the waste');
      const stock = state.stock.slice();
      const waste = state.waste.slice();
      const n = Math.min(state.drawCount, stock.length);
      for (let i = 0; i < n; i += 1) waste.push(stock.shift()!);
      return ok({
        ...state,
        version: state.version + 1,
        stock,
        waste,
        moves: state.moves + 1,
        history,
      });
    }

    if (action.type === 'recycle') {
      if (state.stock.length > 0) return fail('STOCK_NOT_EMPTY', 'Draw remaining stock cards first');
      if (state.waste.length === 0) return fail('EMPTY_WASTE', 'Waste pile is empty');
      return ok({
        ...state,
        version: state.version + 1,
        stock: state.waste.slice(),
        waste: [],
        moves: state.moves + 1,
        history,
      });
    }

    if (action.type === 'wasteToFoundation') {
      const card = state.waste[state.waste.length - 1];
      if (!card) return fail('EMPTY_WASTE', 'No card on the waste pile');
      const pile = state.foundations[card.suit];
      if (!canMoveToFoundation(card, pile, card.suit)) {
        return fail('ILLEGAL_MOVE', 'Card cannot move to its foundation yet');
      }
      const foundations = { ...state.foundations, [card.suit]: [...pile, card] };
      const won = isWon(foundations);
      return ok({
        ...state,
        version: state.version + 1,
        phase: won ? 'matchOver' : 'playing',
        waste: state.waste.slice(0, -1),
        foundations,
        moves: state.moves + 1,
        score: state.score + 10,
        history,
      });
    }

    if (action.type === 'wasteToTableau') {
      const toCol = Number(action.toCol);
      const card = state.waste[state.waste.length - 1];
      if (!card) return fail('EMPTY_WASTE', 'No card on the waste pile');
      const target = state.tableau[toCol];
      if (!target) return fail('INVALID_COLUMN', 'Invalid destination column');
      const dest = target.visible[target.visible.length - 1];
      if (!canStackOnTableau(card, dest)) {
        return fail('ILLEGAL_MOVE', 'Tableau requires alternating colours in descending order (Kings on empty)');
      }
      const tableau = state.tableau.map((col, idx) =>
        idx === toCol ? { ...col, visible: [...col.visible, card] } : col,
      );
      return ok({
        ...state,
        version: state.version + 1,
        waste: state.waste.slice(0, -1),
        tableau,
        moves: state.moves + 1,
        score: state.score + 5,
        history,
      });
    }

    if (action.type === 'tableauToFoundation') {
      const fromCol = Number(action.fromCol);
      const source = state.tableau[fromCol];
      if (!source || source.visible.length === 0) return fail('EMPTY_COLUMN', 'No face-up card in that column');
      const card = source.visible[source.visible.length - 1];
      const pile = state.foundations[card.suit];
      if (!canMoveToFoundation(card, pile, card.suit)) {
        return fail('ILLEGAL_MOVE', 'Card cannot move to its foundation yet');
      }
      const trimmed: TableauColumn = { ...source, visible: source.visible.slice(0, -1) };
      const { column, flipped } = flipExposedTop(trimmed);
      const tableau = state.tableau.map((col, idx) => (idx === fromCol ? column : col));
      const foundations = { ...state.foundations, [card.suit]: [...pile, card] };
      const won = isWon(foundations);
      return ok({
        ...state,
        version: state.version + 1,
        phase: won ? 'matchOver' : 'playing',
        tableau,
        foundations,
        moves: state.moves + 1,
        score: state.score + 10 + (flipped ? 5 : 0),
        history,
      });
    }

    if (action.type === 'tableauToTableau') {
      const fromCol = Number(action.fromCol);
      const toCol = Number(action.toCol);
      const source = state.tableau[fromCol];
      const target = state.tableau[toCol];
      if (!source || !target || fromCol === toCol) return fail('INVALID_COLUMN', 'Invalid column selection');
      const startIndex =
        typeof action.startIndex === 'number' ? Number(action.startIndex) : source.visible.length - 1;
      if (startIndex < 0 || startIndex >= source.visible.length) {
        return fail('INVALID_STACK', 'Invalid card stack');
      }
      const moving = source.visible.slice(startIndex);
      const dest = target.visible[target.visible.length - 1];
      if (!canStackOnTableau(moving[0], dest)) {
        return fail('ILLEGAL_MOVE', 'Cards must alternate colour and descend in rank (Kings on empty)');
      }
      const trimmed: TableauColumn = { ...source, visible: source.visible.slice(0, startIndex) };
      const { column: nextSource, flipped } = flipExposedTop(trimmed);
      const nextTarget: TableauColumn = { ...target, visible: [...target.visible, ...moving] };
      const tableau = state.tableau.map((col, idx) => {
        if (idx === fromCol) return nextSource;
        if (idx === toCol) return nextTarget;
        return col;
      });
      return ok({
        ...state,
        version: state.version + 1,
        tableau,
        moves: state.moves + 1,
        score: state.score + (flipped ? 5 : 0),
        history,
      });
    }

    if (action.type === 'foundationToTableau') {
      const suit = String(action.suit) as Suit;
      const toCol = Number(action.toCol);
      const pile = state.foundations[suit];
      const target = state.tableau[toCol];
      if (!pile || pile.length === 0 || !target) return fail('ILLEGAL_MOVE', 'Invalid foundation move');
      const card = pile[pile.length - 1];
      const dest = target.visible[target.visible.length - 1];
      if (!canStackOnTableau(card, dest)) return fail('ILLEGAL_MOVE', 'Cannot place that card on the column');
      const foundations = { ...state.foundations, [suit]: pile.slice(0, -1) };
      const tableau = state.tableau.map((col, idx) =>
        idx === toCol ? { ...col, visible: [...col.visible, card] } : col,
      );
      return ok({
        ...state,
        version: state.version + 1,
        foundations,
        tableau,
        moves: state.moves + 1,
        score: Math.max(0, state.score - 10),
        history,
      });
    }

    return fail('INVALID_ACTION', `Unknown Solitaire action "${action.type}"`);
  },

  view(state: SolitaireState, seat: number): SolitaireView {
    const legal = seat === 0 ? this.legalActions(state, 0) : [];
    const foundTotal = SUITS.reduce((acc, s) => acc + state.foundations[s].length, 0);
    const status =
      state.phase === 'matchOver'
        ? this.outcome(state)!.summary
        : {
            en: `${foundTotal}/52 on foundations · ${state.moves} moves`,
            fa: `${foundTotal} از ۵۲ در پایه‌ها · ${state.moves} حرکت`,
          };

    return {
      gameId: 'solitaire',
      version: state.version,
      you: 0,
      turn: state.phase === 'playing' ? 0 : null,
      phase: state.phase,
      seats: [
        {
          seat: 0,
          name: 'You',
          isBot: false,
          handCount: 52 - foundTotal,
          active: state.phase === 'playing',
          label: { en: `${state.score} pts`, fa: `${state.score} امتیاز` },
        },
      ],
      hand: [],
      legal,
      status,
      outcome: this.outcome(state),
      scores: [state.score],
      scoresBySeat: [state.score],
      canAct: legal.length > 0,
      drawCount: state.drawCount,
      stockCount: state.stock.length,
      waste: state.waste,
      foundations: state.foundations,
      tableau: state.tableau.map((col) => ({ hiddenCount: col.hidden.length, visible: col.visible })),
      moves: state.moves,
      canUndo: state.history.length > 0,
    };
  },

  outcome(state: SolitaireState): Outcome | null {
    if (state.phase !== 'matchOver') return null;
    const won = isWon(state.foundations);
    return {
      winners: won ? [0] : [],
      byTeam: false,
      scores: [state.score],
      summary: won ? {
        en: `You cleared all four foundations in ${state.moves} moves (${state.score} pts)`,
        fa: `هر چهار پایه را در ${state.moves} حرکت کامل کردید (${state.score} امتیاز)`,
      } : {
        en: 'The deal ended before all four foundations were filled.',
        fa: 'دست پیش از تکمیل چهار ستون مقصد تمام شد.',
      },
    };
  },

  ai(state: SolitaireState, seat: number, _difficulty: Difficulty): GameAction | null {
    if (seat !== 0) return null;
    const v = this.view(state, 0);
    if (v.phase === 'matchOver') return null;
    const legal = v.legal;
    // Helpful hint priority: foundation moves -> flips from tableau -> waste to tableau -> draw.
    const toFound = legal.find((a) => a.type === 'tableauToFoundation' || a.type === 'wasteToFoundation');
    if (toFound) return toFound;
    const flipMove = legal.find(
      (a) =>
        a.type === 'tableauToTableau' &&
        a.startIndex === 0 &&
        (v.tableau[Number(a.fromCol)]?.hiddenCount ?? 0) > 0,
    );
    if (flipMove) return flipMove;
    const fromWaste = legal.find((a) => a.type === 'wasteToTableau');
    if (fromWaste) return fromWaste;
    const stockAction = legal.find((a) => a.type === 'draw' || a.type === 'recycle');
    const sameCards = (left: readonly Card[], right: readonly Card[]): boolean =>
      left.length === right.length && left.every((card, index) => card.id === right[index]?.id);
    const remaining = [...state.waste, ...state.stock];
    const sameStockAndFoundation = (prior: SolitaireSnapshot) =>
      sameCards([...prior.waste, ...prior.stock], remaining) &&
      SUITS.every((suit) => sameCards(prior.foundations[suit], state.foundations[suit]));
    const columnOrder = (tableau: readonly TableauColumn[]) => tableau
      .map((col) => `${col.hidden.length}:${col.visible.map((card) => card.id).join(',')}`)
      .sort().join('|');
    const knownLayouts = new Set(state.history.filter(sameStockAndFoundation).map((prior) => columnOrder(prior.tableau)));
    knownLayouts.add(columnOrder(state.tableau));
    const opportunities = (tableau: readonly TableauColumn[]): Set<string> => {
      const tops = tableau.map((col) => col.visible.at(-1));
      const moves = new Set(remaining.filter((card) => tops.some((top) => canStackOnTableau(card, top)))
        .map((card) => `waste:${card.id}`));
      tableau.forEach((col, index) => {
        const top = tops[index];
        if (top && canMoveToFoundation(top, state.foundations[top.suit], top.suit)) moves.add(`foundation:${top.id}`);
        const first = col.visible[0];
        if (first && col.hidden.length && tops.some((target, to) => to !== index && canStackOnTableau(first, target))) {
          moves.add(`uncover:${first.id}`);
        }
      });
      return moves;
    };
    const currentOpportunities = opportunities(state.tableau);
    const rearrange = legal.find((action) => {
      if (action.type !== 'tableauToTableau') return false;
      const from = Number(action.fromCol);
      const to = Number(action.toCol);
      const index = Number(action.startIndex);
      const moved = state.tableau[from]!.visible.slice(index);
      const next = state.tableau.map((col, colIndex) => colIndex === from
        ? { ...col, visible: col.visible.slice(0, index) }
        : colIndex === to ? { ...col, visible: [...col.visible, ...moved] } : col);
      if (knownLayouts.has(columnOrder(next))) return false;
      if (!stockAction && !state.history.length) return true;
      return [...opportunities(next)].some((move) => !currentOpportunities.has(move));
    });

    const layout = columnOrder(state.tableau);
    // Compare across the same stock pass, even if a reversible column move intervened.
    const repeated = state.history.some((prior) =>
      sameStockAndFoundation(prior) && columnOrder(prior.tableau) === layout &&
      prior.stock.length === state.stock.length);
    if (repeated) return rearrange ?? null;
    return stockAction ?? rearrange ?? null;
  },

  serialize: (state) => clone(state),
  deserialize: (data) => data as SolitaireState,
};
