/**
 * Pyramid Solitaire — 1-player 28-card pyramid solitaire (`sum = 13` pairing).
 *
 * Rules:
 *  - 28 cards are dealt face-up into a 7-row pyramid (`row 0` has 1 card, `row 6`
 *    has 7 cards; index `idx(r, c) = r * (r + 1) / 2 + c`).
 *  - The remaining 24 cards form the Stock (`stock`), with a Waste pile (`waste`).
 *  - A pyramid card at `(r, c)` is EXPOSED (`isPyramidCardExposed`) if `r === 6`
 *    OR both of its children `(r + 1, c)` and `(r + 1, c + 1)` have been cleared.
 *  - Card values (`pyramidCardValue`):
 *      `A = 1`, `2..10 = face value`, `J = 11`, `Q = 12`, `K = 13`.
 *  - Legal moves:
 *      • Remove any exposed King (`value === 13`, in pyramid or top of waste):
 *        `{ type: 'pair', cardIds: [kingId] }` (`+10` points).
 *      • Pair any two exposed cards (two exposed pyramid cards, or one exposed
 *        pyramid card + the top waste card) whose values sum to `13`:
 *        `{ type: 'pair', cardIds: [id1, id2] }` (`+10` points).
 *      • Draw from stock to waste: `{ type: 'drawStock' }`.
 *      • Recycle waste back to stock (up to 2 recycles): `{ type: 'recycle' }`.
 *      • Conclude the deal when no further moves are desired: `{ type: 'pass' }`.
 */
import type { Card } from '@cardarena/rules-engine';
import { buildDeck, clone } from '../../shared/cards.js';
import type {
  ApplyResult,
  BaseView,
  CreateOptions,
  Difficulty,
  GameAction,
  GameDefinition,
  GameMeta,
  Outcome,
  PlayerSpec,
} from '../../shared/types.js';
import { fail, ok } from '../../shared/types.js';

export function pyramidCardValue(card: Card): number {
  if (card.rank === 'A') return 1;
  if (card.rank === 'J') return 11;
  if (card.rank === 'Q') return 12;
  if (card.rank === 'K') return 13;
  return card.value;
}

export function pyramidIndex(row: number, col: number): number {
  return (row * (row + 1)) / 2 + col;
}

export function isPyramidCardExposed(
  pyramid: readonly (Card | null)[],
  row: number,
  col: number,
): boolean {
  const idx = pyramidIndex(row, col);
  if (!pyramid[idx]) return false;
  if (row >= 6) return true;
  const leftChild = pyramid[pyramidIndex(row + 1, col)];
  const rightChild = pyramid[pyramidIndex(row + 1, col + 1)];
  return leftChild === null && rightChild === null;
}

export function listExposedPyramidCards(pyramid: readonly (Card | null)[]): Card[] {
  const exposed: Card[] = [];
  for (let r = 0; r < 7; r += 1) {
    for (let c = 0; c <= r; c += 1) {
      if (isPyramidCardExposed(pyramid, r, c)) {
        exposed.push(pyramid[pyramidIndex(r, c)]!);
      }
    }
  }
  return exposed;
}

export const PYRAMID_META: GameMeta = {
  id: 'pyramid',
  name: { en: 'Pyramid Solitaire', fa: 'پاسور هرمی (جمع ۱۳)' },
  tagline: {
    en: 'Pair exposed pyramid cards that sum to 13 and clear the apex!',
    fa: 'کارت‌های آزاد هرم را که مجموعشان ۱۳ می‌شود جفت کن و تا قله هرم بالا برو!',
  },
  description: {
    en: 'The classic 28-card Egyptian pyramid solitaire. Kings equal 13 and clear on their own; Queens pair with Aces, Jacks with 2s, and 10s with 3s. Uncover every layer from the base to the apex!',
    fa: 'پاسور تک‌نفره و فکری هرم ۲۸ کارتی. شاه به تنهایی ۱۳ است و حذف می‌شود؛ بی‌بی با آس (۱۲+۱)، سرباز با ۲ (۱۱+۲) و ۱۰ با ۳ جفت می‌شوند. از قاعده هرم تا راس آن را پاکسازی کنید!',
  },
  rules: {
    en: [
      '1 player; 28 cards form a 7-row pyramid and 24 cards form the draw stock.',
      'A pyramid card is exposed when neither card directly beneath it remains.',
      'Card values: A = 1, 2–10 = face value, J = 11, Q = 12, K = 13.',
      'Kings (13) clear alone; any two exposed cards (or waste top) summing to 13 clear together.',
      'Clear all 28 pyramid cards to win a Perfect Pyramid, or score 10 points per removal!',
    ],
    fa: [
      'بازی تک‌نفره؛ ۲۸ کارت در یک هرم ۷ ردیفه چیده می‌شوند و ۲۴ کارت در دسته ذخیره قرار می‌گیرند.',
      'یک کارت در هرم زمانی آزاد است که دو کارت زیرین آن قبلاً حذف شده باشند.',
      'ارزش کارت‌ها: آس=۱، ۲ تا ۱۰=عدد کارت، سرباز=۱۱، بی‌بی=۱۲، شاه=۱۳.',
      'شاه (۱۳) به تنهایی حذف می‌شود؛ هر دو کارت آزاد که مجموعشان ۱۳ باشد با هم حذف می‌شوند.',
      'با حذف تمام ۲۸ کارت هرم برنده کامل می‌شوید و به ازای هر حذف ۱۰ امتیاز می‌گیرید!',
    ],
  },
  minPlayers: 1,
  maxPlayers: 1,
  teamPlay: false,
  offline: true,
  online: false,
  difficulty: 2,
  accent: '#e9c46a',
  minutes: 6,
  order: 36,
};

export interface PyramidState {
  readonly version: number;
  readonly players: readonly PlayerSpec[];
  readonly phase: 'playing' | 'matchOver';
  readonly turn: number;
  readonly pyramid: readonly (Card | null)[];
  readonly stock: readonly Card[];
  readonly waste: readonly Card[];
  readonly recyclesLeft: number;
  readonly hands: readonly (readonly Card[])[];
  readonly scores: readonly number[];
  readonly seed: number | null;
}

export interface PyramidView extends BaseView {
  readonly pyramid: readonly (Card | null)[];
  readonly exposedCards: readonly Card[];
  readonly stockCount: number;
  readonly discardTop: Card | null;
  readonly pyramidRemaining: number;
  readonly recyclesLeft: number;
}

export const pyramidGame: GameDefinition<PyramidState, PyramidView> = {
  meta: PYRAMID_META,

  create(options: CreateOptions): PyramidState {
    if (options.players.length !== 1) throw new Error('Pyramid Solitaire is a 1-player game');
    const deck = buildDeck(options.seed ?? null, options.deck);
    return {
      version: 1,
      players: options.players,
      phase: 'playing',
      turn: 0,
      pyramid: deck.slice(0, 28),
      stock: deck.slice(29),
      waste: [deck[28]!],
      recyclesLeft: 1,
      hands: [[]],
      scores: [0],
      seed: options.seed ?? null,
    };
  },

  legalActions(state: PyramidState, seat: number): readonly GameAction[] {
    if (seat !== 0 || state.phase !== 'playing') return [];
    const actions: GameAction[] = [];
    const exposed = listExposedPyramidCards(state.pyramid);
    const wasteTop = state.waste[state.waste.length - 1] ?? null;
    const candidates = wasteTop ? [...exposed, wasteTop] : exposed;

    // 1. Single Kings (13)
    for (const c of candidates) {
      if (pyramidCardValue(c) === 13) {
        actions.push({ type: 'pair', cardIds: [c.id] });
      }
    }

    // 2. Pairs summing to 13
    for (let i = 0; i < candidates.length; i += 1) {
      for (let j = i + 1; j < candidates.length; j += 1) {
        const a = candidates[i]!;
        const b = candidates[j]!;
        if (pyramidCardValue(a) + pyramidCardValue(b) === 13) {
          actions.push({ type: 'pair', cardIds: [a.id, b.id] });
        }
      }
    }

    // 3. Draw from stock or recycle
    if (state.stock.length > 0) {
      actions.push({ type: 'drawStock' });
    } else if (state.recyclesLeft > 0 && state.waste.length > 1) {
      actions.push({ type: 'recycle' });
    }

    // Always allow finishing the deal if stuck or out of stock
    if (actions.length === 0 || (state.stock.length === 0 && state.recyclesLeft === 0)) {
      actions.push({ type: 'pass' });
    }
    return actions;
  },

  act(state: PyramidState, seat: number, action: GameAction): ApplyResult<PyramidState> {
    if (seat !== 0) return fail('INVALID_SEAT', 'Invalid seat index');
    if (state.phase === 'matchOver') return fail('GAME_OVER', 'The match has already finished');

    if (action.type === 'pass') {
      return ok(
        {
          ...state,
          version: state.version + 1,
          phase: 'matchOver',
        },
        [{ type: 'pyramid.ended', score: state.scores[0] }],
      );
    }

    if (action.type === 'drawStock') {
      if (state.stock.length === 0) return fail('EMPTY_STOCK', 'Stock is empty');
      const drawn = state.stock[0]!;
      return ok(
        {
          ...state,
          version: state.version + 1,
          stock: state.stock.slice(1),
          waste: [...state.waste, drawn],
        },
        [{ type: 'pyramid.drew', cardId: drawn.id }],
      );
    }

    if (action.type === 'recycle') {
      if (state.stock.length > 0 || state.recyclesLeft <= 0 || state.waste.length <= 1) {
        return fail('CANNOT_RECYCLE', 'Cannot recycle waste right now');
      }
      const recycled = state.waste.slice().reverse();
      return ok(
        {
          ...state,
          version: state.version + 1,
          stock: recycled.slice(1),
          waste: [recycled[0]!],
          recyclesLeft: state.recyclesLeft - 1,
        },
        [{ type: 'pyramid.recycled' }],
      );
    }

    if (action.type !== 'pair') {
      return fail('UNKNOWN_ACTION', `Unknown Pyramid action "${action.type}"`);
    }

    const ids = (action.cardIds as readonly string[]) ?? [];
    if (ids.length < 1 || ids.length > 2) {
      return fail('INVALID_PAIR', 'Must select 1 King or 2 cards summing to 13');
    }

    const exposed = listExposedPyramidCards(state.pyramid);
    const wasteTop = state.waste[state.waste.length - 1] ?? null;
    const pool = wasteTop ? [...exposed, wasteTop] : exposed;

    const selected = ids.map((id) => pool.find((c) => c.id === id));
    if (selected.some((c) => !c) || (ids.length === 2 && ids[0] === ids[1])) {
      return fail('CARDS_NOT_EXPOSED', 'Selected card(s) are not exposed');
    }

    const sum = selected.reduce((acc, c) => acc + pyramidCardValue(c!), 0);
    if (sum !== 13) {
      return fail('SUM_NOT_13', `Selected cards sum to ${sum}, not 13`);
    }

    const idSet = new Set(ids);
    const pyramid = state.pyramid.map((c) => (c && idSet.has(c.id) ? null : c));
    const waste = wasteTop && idSet.has(wasteTop.id) ? state.waste.slice(0, -1) : state.waste;
    const clearedAll = pyramid.every((c) => c === null);
    const bonus = clearedAll ? 100 : 10;
    const scores = [state.scores[0]! + bonus];

    return ok(
      {
        ...state,
        version: state.version + 1,
        phase: clearedAll ? 'matchOver' : 'playing',
        pyramid,
        waste,
        scores,
      },
      [{ type: 'pyramid.paired', cardIds: ids, scores }],
    );
  },

  outcome(state: PyramidState): Outcome | null {
    if (state.phase !== 'matchOver') return null;
    const rem = state.pyramid.filter((c) => c !== null).length;
    return {
      winners: rem === 0 ? [0] : [],
      byTeam: false,
      scores: state.scores,
      summary: {
        en:
          rem === 0
            ? `Perfect Pyramid! Cleared all 28 cards for ${state.scores[0]} points!`
            : `Pyramid Solitaire finished with ${state.scores[0]} points (${28 - rem}/28 cleared).`,
        fa:
          rem === 0
            ? `هرم کامل! تمام ۲۸ کارت با ${state.scores[0]} امتیاز پاکسازی شد!`
            : `پاسور هرمی با ${state.scores[0]} امتیاز (${28 - rem} از ۲۸ کارت) به پایان رسید.`,
      },
    };
  },

  view(state: PyramidState, seat: number): PyramidView {
    const exposedCards = listExposedPyramidCards(state.pyramid);
    const discardTop = state.waste[state.waste.length - 1] ?? null;
    const legal = this.legalActions(state, seat);
    const rem = state.pyramid.filter((c) => c !== null).length;

    return {
      gameId: 'pyramid',
      version: state.version,
      you: seat,
      turn: state.phase === 'playing' ? 0 : null,
      phase: state.phase,
      seats: [
        {
          seat: 0,
          name: state.players[0]?.name ?? 'Solo',
          isBot: state.players[0]?.isBot ?? false,
          handCount: exposedCards.length,
          active: state.phase === 'playing',
          label: {
            en: `${state.scores[0]} pts · ${rem} in pyramid`,
            fa: `${state.scores[0]} امتیاز · ${rem} کارت در هرم`,
          },
        },
      ],
      hand: discardTop ? [...exposedCards, discardTop] : exposedCards,
      legal,
      status:
        state.phase === 'matchOver'
          ? this.outcome(state)!.summary
          : {
              en: `Pyramid: ${rem} cards left · Stock: ${state.stock.length} · Pair cards summing to 13`,
              fa: `هرم: ${rem} کارت باقی‌مانده · دسته: ${state.stock.length} · کارت‌های با مجموع ۱۳ را جفت کنید`,
            },
      outcome: this.outcome(state),
      scores: state.scores,
      canAct: legal.length > 0,
      pyramid: state.pyramid,
      exposedCards,
      stockCount: state.stock.length,
      discardTop,
      pyramidRemaining: rem,
      recyclesLeft: state.recyclesLeft,
    };
  },

  ai(state: PyramidState, seat: number, _difficulty: Difficulty, _rng: () => number): GameAction | null {
    const view = this.view(state, seat);
    if (view.legal.length === 0) return null;
    // Always prioritize clearing pyramid pairs/Kings before drawing from stock
    const pairAct = view.legal.find((a) => a.type === 'pair');
    if (pairAct) return pairAct;
    return view.legal[0]!;
  },

  serialize(state: PyramidState): unknown {
    return clone(state);
  },

  deserialize(data: unknown): PyramidState {
    return clone(data as PyramidState);
  },
};
