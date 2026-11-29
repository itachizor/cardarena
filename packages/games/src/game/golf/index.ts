/**
 * Four-Card Golf — 2–4 player low-score grid card game (`K=0, 2=-2, A=1`, column pairs = 0).
 *
 * Rules:
 *  - Each player has a 4-card grid (2 columns × 2 rows: indices `[0, 1]` = column 0,
 *    `[2, 3]` = column 1).
 *  - Card Golf values (`golfCardPoints`):
 *      • `K = 0` pts
 *      • `2 = -2` pts
 *      • `A = 1` pt
 *      • `3..10 = face value`
 *      • `J, Q = 10` pts
 *  - Column Pair Cancellation: if the two cards in a vertical column (`[0, 1]` or `[2, 3]`)
 *    have the SAME rank (e.g. two Queens), that entire column scores `0` points!
 *  - On your turn, either:
 *      • Swap one of your 4 grid slots (`slotIndex: 0..3`) with the top of the
 *        stock or discard pile (`swap`), OR
 *      • `knock` to trigger the final round of turns!
 *  - Lowest Golf score wins!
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

export function golfCardPoints(card: Card): number {
  if (card.rank === 'K') return 0;
  if (card.rank === '2') return -2;
  if (card.rank === 'A') return 1;
  if (card.rank === 'Q' || card.rank === 'J' || card.rank === '10') return 10;
  return card.value;
}

export function scoreGolfGrid(grid: readonly Card[]): number {
  if (grid.length < 4) return 0;
  const col0 =
    grid[0]!.rank === grid[1]!.rank ? 0 : golfCardPoints(grid[0]!) + golfCardPoints(grid[1]!);
  const col1 =
    grid[2]!.rank === grid[3]!.rank ? 0 : golfCardPoints(grid[2]!) + golfCardPoints(grid[3]!);
  return col0 + col1;
}

export const GOLF_META: GameMeta = {
  id: 'golf',
  name: { en: 'Four-Card Golf', fa: 'گلف چهارکارتی' },
  tagline: {
    en: 'Pair columns for zero, hunt Kings (0) & Twos (−2), and shoot the lowest score!',
    fa: 'ستون‌ها را جفت کن تا صفر شوند، شاه (۰) و دو (۲−) بگیر و کمترین امتیاز را ثبت کن!',
  },
  description: {
    en: 'The addictive 2×2 grid card game where lowest score wins. Kings are 0, Twos are −2, Aces are 1, and matching two cards in the same vertical column cancels both to 0 points!',
    fa: 'بازی جذاب چیدمان ۲×۲ که در آن کمترین امتیاز برنده است! شاه صفر، کارت ۲ منفی دو، آس ۱ امتیاز دارد و جفت شدن دو کارت هم‌رتبه در یک ستون، امتیاز کل آن ستون را صفر می‌کند!',
  },
  rules: {
    en: [
      '2 to 4 players; each player manages a 4-card grid (2 columns of 2 cards).',
      'Card values: King = 0, Two = −2, Ace = 1, 3–10 = face value, Jack/Queen = 10.',
      'Column Pair Rule: two cards of the same rank in the same column (slots 0 & 1 or 2 & 3) score 0 total!',
      'On your turn, swap one of your 4 slots with the discard top or stock top, or Knock for the final turn.',
      'Lowest total score at the end of the round wins!',
    ],
    fa: [
      '۲ تا ۴ بازیکن؛ هر بازیکن ۴ کارت در دو ستون ۲ تایی دارد.',
      'ارزش کارت‌ها: شاه = ۰، دو = ۲−، آس = ۱، ۳ تا ۱۰ = عدد کارت، سرباز و بی‌بی = ۱۰.',
      'قانون جفت ستونی: اگر دو کارت یک ستون (خانه‌های ۱و۲ یا ۳و۴) هم‌رتبه باشند، امتیاز آن ستون صفر می‌شود!',
      'در نوبت خود یکی از ۴ خانه را با کارت رو یا کارت دسته تعویض کنید، یا ناک (Knock) بزنید.',
      'بازیکنی که کمترین مجموع امتیاز را داشته باشد برنده است!',
    ],
  },
  minPlayers: 2,
  maxPlayers: 4,
  teamPlay: false,
  offline: true,
  online: true,
  difficulty: 1,
  accent: '#52b788',
  minutes: 6,
  order: 30,
};

export interface GolfState {
  readonly version: number;
  readonly players: readonly PlayerSpec[];
  readonly phase: 'playing' | 'matchOver';
  readonly turn: number;
  readonly knocker: number | null;
  readonly turnsPlayed: number;
  readonly stock: readonly Card[];
  readonly discardTop: Card;
  readonly hands: readonly (readonly Card[])[];
  readonly scores: readonly number[];
  readonly seed: number | null;
}

export interface GolfView extends BaseView {
  readonly stockCount: number;
  readonly discardTop: Card;
  readonly knocker: number | null;
}

export const golfGame: GameDefinition<GolfState, GolfView> = {
  meta: GOLF_META,

  create(options: CreateOptions): GolfState {
    const count = options.players.length;
    if (count < 2 || count > 4) throw new Error('Golf requires 2 to 4 players');
    const deck = buildDeck(options.seed ?? null, options.deck);
    let cursor = 0;
    const hands: Card[][] = options.players.map(() => [
      deck[cursor++]!,
      deck[cursor++]!,
      deck[cursor++]!,
      deck[cursor++]!,
    ]);
    const discardTop = deck[cursor++]!;
    const stock = deck.slice(cursor);
    return {
      version: 1,
      players: options.players,
      phase: 'playing',
      turn: 0,
      knocker: null,
      turnsPlayed: 0,
      stock,
      discardTop,
      hands,
      scores: hands.map((h) => scoreGolfGrid(h)),
      seed: options.seed ?? null,
    };
  },

  legalActions(state: GolfState, seat: number): readonly GameAction[] {
    if (seat < 0 || seat >= state.players.length || state.phase !== 'playing' || state.turn !== seat) return [];
    const actions: GameAction[] = [];
    for (let slot = 0; slot < 4; slot += 1) {
      actions.push({ type: 'swap', slotIndex: slot, source: 'discard' });
      if (state.stock.length > 0) {
        actions.push({ type: 'swap', slotIndex: slot, source: 'stock' });
      }
    }
    if (state.knocker === null) {
      actions.push({ type: 'knock' });
    }
    return actions;
  },

  act(state: GolfState, seat: number, action: GameAction): ApplyResult<GolfState> {
    if (seat < 0 || seat >= state.players.length) return fail('INVALID_SEAT', 'Invalid seat index');
    if (state.phase === 'matchOver') return fail('GAME_OVER', 'The match has already finished');
    if (state.turn !== seat) return fail('NOT_YOUR_TURN', 'It is not your turn');

    const count = state.players.length;
    const nextTurn = (seat + 1) % count;

    if (action.type === 'knock') {
      if (state.knocker !== null) return fail('ALREADY_KNOCKED', 'Someone has already knocked');
      return ok(
        {
          ...state,
          version: state.version + 1,
          knocker: seat,
          turnsPlayed: state.turnsPlayed + 1,
          turn: nextTurn,
        },
        [{ type: 'golf.knocked', seat }],
      );
    }

    if (action.type !== 'swap') {
      return fail('UNKNOWN_ACTION', `Unknown Golf action "${action.type}"`);
    }

    const slot = Number(action.slotIndex);
    if (!Number.isInteger(slot) || slot < 0 || slot >= 4) {
      return fail('INVALID_SLOT', 'Slot index must be 0..3');
    }
    const source = action.source === 'stock' ? 'stock' : 'discard';
    if (source === 'stock' && state.stock.length === 0) {
      return fail('EMPTY_STOCK', 'Stock is empty');
    }

    const incoming = source === 'stock' ? state.stock[0]! : state.discardTop;
    const stock = source === 'stock' ? state.stock.slice(1) : state.stock;
    const outgoing = state.hands[seat]![slot]!;
    const hands = state.hands.map((h, idx) =>
      idx === seat ? h.map((c, i) => (i === slot ? incoming : c)) : h.slice(),
    );
    const scores = hands.map((h) => scoreGolfGrid(h));
    const turnsPlayed = state.turnsPlayed + 1;
    const matchOver = nextTurn === state.knocker || stock.length === 0 || turnsPlayed >= count * 6;

    return ok(
      {
        ...state,
        version: state.version + 1,
        phase: matchOver ? 'matchOver' : 'playing',
        knocker: state.knocker,
        turnsPlayed,
        stock,
        discardTop: outgoing,
        hands,
        scores,
        turn: nextTurn,
      },
      [{ type: 'golf.swapped', seat, slotIndex: slot, source }],
    );
  },

  outcome(state: GolfState): Outcome | null {
    if (state.phase !== 'matchOver') return null;
    const minScore = Math.min(...state.scores);
    const winners = state.scores
      .map((s, idx) => (s === minScore ? idx : -1))
      .filter((idx) => idx >= 0);
    const names = winners.map((w) => state.players[w]?.name ?? `#${w + 1}`).join(', ');
    return {
      winners,
      byTeam: false,
      scores: state.scores,
      summary: {
        en: `${names} wins Four-Card Golf with ${minScore} points (lowest wins)!`,
        fa: `${names} با کمترین امتیاز (${minScore}) برنده گلف چهارکارتی شد!`,
      },
    };
  },

  view(state: GolfState, seat: number): GolfView {
    const hand = seat >= 0 && seat < state.players.length ? state.hands[seat] : [];
    const legal = this.legalActions(state, seat);
    const status =
      state.phase === 'matchOver'
        ? this.outcome(state)!.summary
        : {
            en: `Your grid: ${state.scores[seat] ?? 0} pts · Discard: ${state.discardTop.rank} · ${state.players[state.turn]?.name ?? ''}'s turn`,
            fa: `امتیاز جدول شما: ${state.scores[seat] ?? 0} · کارت رو: ${state.discardTop.rank} · نوبت ${state.players[state.turn]?.name ?? ''}`,
          };

    return {
      gameId: 'golf',
      version: state.version,
      you: seat,
      turn: state.phase === 'playing' ? state.turn : null,
      phase: state.phase,
      seats: state.players.map((p, idx) => ({
        seat: idx,
        name: p.name,
        isBot: p.isBot,
        handCount: state.hands[idx].length,
        active: state.phase === 'playing' && state.turn === idx,
        label: {
          en: `${state.scores[idx]} pts`,
          fa: `${state.scores[idx]} امتیاز`,
        },
      })),
      hand,
      legal,
      status,
      outcome: this.outcome(state),
      scores: state.scores,
      canAct: legal.length > 0,
      stockCount: state.stock.length,
      discardTop: state.discardTop,
      knocker: state.knocker,
    };
  },

  ai(state: GolfState, seat: number, difficulty: Difficulty, rng: () => number): GameAction | null {
    const view = this.view(state, seat);
    if (view.legal.length === 0) return null;
    if (difficulty === 'easy') {
      return view.legal[Math.floor(rng() * view.legal.length)]!;
    }
    const currentScore = scoreGolfGrid(view.hand);
    if (currentScore <= 4 && view.legal.some((a) => a.type === 'knock')) {
      return { type: 'knock' };
    }
    let bestSwap: GameAction | null = null;
    let bestDelta = 0;
    for (let slot = 0; slot < 4; slot += 1) {
      const candidateGrid = view.hand.map((c, i) => (i === slot ? view.discardTop : c));
      const delta = currentScore - scoreGolfGrid(candidateGrid);
      if (delta > bestDelta) {
        bestDelta = delta;
        bestSwap = { type: 'swap', slotIndex: slot, source: 'discard' };
      }
    }
    if (bestSwap) return bestSwap;
    // Otherwise swap highest point slot with stock
    let worstSlot = 0;
    let worstPts = -99;
    for (let s = 0; s < 4; s += 1) {
      const pts = golfCardPoints(view.hand[s]!);
      if (pts > worstPts) {
        worstPts = pts;
        worstSlot = s;
      }
    }
    return (
      view.legal.find((a) => a.type === 'swap' && a.slotIndex === worstSlot && a.source === 'stock') ??
      view.legal[0]!
    );
  },

  serialize(state: GolfState): unknown {
    return clone(state);
  },

  deserialize(data: unknown): GolfState {
    return clone(data as GolfState);
  },
};
