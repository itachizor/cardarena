/**
 * Concentration (Memory Pairs / Pelmanism) — 2–4 player spatial memory & pair
 * matching game.
 *
 * Rules:
 *  - 16-card subset (8 matching rank pairs from `A, K, Q, J, 10, 9, 8, 7` in
 *    Spades & Hearts) shuffled face-down into a 16-slot grid (`slots[0..15]`).
 *  - On your turn:
 *      1. First flip (`swap` with `slotIndex: i`): reveals slot `i` to all players
 *         (`firstFlip = i`) and records `(i, card.rank)` in the public `revealedHistory`
 *         (representing cards that have been turned face-up so far!).
 *      2. Second flip (`swap` with `slotIndex: j`, `j !== i`):
 *          • If `slots[i].rank === slots[j].rank`, it's a MATCH! Both slots are
 *            collected, the active player scores `+1` pair, and keeps their turn!
 *          • If the ranks differ, `(j, card.rank)` is recorded in `revealedHistory`,
 *            `firstFlip` resets to `null`, and the turn passes to the next seat.
 *  - Unrevealed slots are NEVER exposed in `view(state, seat)`!
 *  - When all 8 pairs are collected, the player with the most pairs wins!
 */
import type { Card, Rank } from '@cardarena/rules-engine';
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

const MEMORY_RANKS: readonly Rank[] = ['A', 'K', 'Q', 'J', '10', '9', '8', '7'];

export function buildMemoryDeck16(seed?: number | null, explicit?: readonly Card[]): Card[] {
  const full = buildDeck(seed, explicit);
  const rankSet = new Set<Rank>(MEMORY_RANKS);
  return full.filter((c) => rankSet.has(c.rank) && (c.suit === 'spades' || c.suit === 'hearts'));
}

export const MEMORY_META: GameMeta = {
  id: 'memory',
  name: { en: 'Concentration (Memory Pairs)', fa: 'حافظه (جفت‌یابی کارت‌ها)' },
  tagline: {
    en: 'Flip two cards, remember every position, and chain matching pairs!',
    fa: 'دو کارت را برگردان، جای هر کارت را به خاطر بسپار و جفت‌ها را شکار کن!',
  },
  description: {
    en: 'The classic game of visual memory and deduction, also known as Pelmanism or Pairs. Sixteen cards (8 rank pairs) lie face-down on the table; flip two per turn, earn bonus turns on matches, and outscore the table!',
    fa: 'بازی کلاسیک تقویت حافظه و تمرکز. ۱۶ کارت (۸ جفت هم‌رتبه) به پشت روی میز چیده می‌شوند؛ در هر نوبت دو خانه را برگردانید، با هر جفت موفق یک نوبت جایزه بگیرید و بیشترین جفت را جمع کنید!',
  },
  rules: {
    en: [
      '2 to 4 players; 16 cards (8 rank pairs from 7 through Ace) are dealt face-down in a grid.',
      'On your turn, flip 1 face-down card to reveal it to all players, then flip a 2nd card.',
      'If both cards have the same rank, you capture the pair (+1 point) and take another turn!',
      'If they do not match, both cards turn back face-down and the turn passes clockwise.',
      'When all 8 pairs are captured, the player with the most pairs wins!',
    ],
    fa: [
      '۲ تا ۴ بازیکن؛ ۱۶ کارت (۸ جفت هم‌رتبه از ۷ تا آس) به پشت روی میز چیده می‌شوند.',
      'در نوبت خود ابتدا یک خانه و سپس خانه دوم را برگردانید تا برای همه آشکار شود.',
      'اگر دو کارت هم‌رتبه باشند، جفت را برمی‌دارید (+۱ امتیاز) و یک نوبت جایزه می‌گیرید!',
      'اگر هم‌رتبه نباشند، هر دو کارت دوباره به پشت برمی‌گردند و نوبت به نفر بعدی می‌رسد.',
      'پس از جمع شدن هر ۸ جفت، بازیکنی که بیشترین جفت را دارد برنده است!',
    ],
  },
  minPlayers: 2,
  maxPlayers: 4,
  teamPlay: false,
  offline: true,
  online: true,
  difficulty: 1,
  accent: '#48cae4',
  minutes: 5,
  order: 38,
};

export interface MemoryLastAttempt {
  readonly seat: number;
  readonly indices: readonly [number, number];
  readonly cards: readonly [Card, Card];
  readonly matched: boolean;
}

export interface MemoryState {
  readonly version: number;
  readonly players: readonly PlayerSpec[];
  readonly phase: 'playing' | 'matchOver';
  readonly turn: number;
  readonly slots: readonly (Card | null)[];
  readonly firstFlip: number | null;
  /** Public history of slots that have been flipped face-up at least once (`slotIndex -> rank`). */
  readonly revealedRanks: Readonly<Record<number, Rank>>;
  readonly lastAttempt: MemoryLastAttempt | null;
  readonly hands: readonly (readonly Card[])[];
  readonly scores: readonly number[];
  readonly seed: number | null;
}

export interface MemoryView extends BaseView {
  readonly slotCount: number;
  readonly activeSlots: readonly number[];
  readonly firstFlipCard: Card | null;
  readonly firstFlipIndex: number | null;
  readonly revealedRanks: Readonly<Record<number, Rank>>;
  readonly lastAttempt: MemoryLastAttempt | null;
}

export const memoryGame: GameDefinition<MemoryState, MemoryView> = {
  meta: MEMORY_META,

  create(options: CreateOptions): MemoryState {
    const count = options.players.length;
    if (count < 2 || count > 4) throw new Error('Concentration requires 2 to 4 players');
    const deck16 = buildMemoryDeck16(options.seed ?? null, options.deck);
    return {
      version: 1,
      players: options.players,
      phase: 'playing',
      turn: 0,
      slots: deck16,
      firstFlip: null,
      revealedRanks: {},
      lastAttempt: null,
      hands: options.players.map(() => []),
      scores: options.players.map(() => 0),
      seed: options.seed ?? null,
    };
  },

  legalActions(state: MemoryState, seat: number): readonly GameAction[] {
    if (seat < 0 || seat >= state.players.length || state.phase !== 'playing' || state.turn !== seat) return [];
    const actions: GameAction[] = [];
    for (let i = 0; i < state.slots.length; i += 1) {
      if (state.slots[i] !== null && i !== state.firstFlip) {
        actions.push({ type: 'swap', slotIndex: i });
      }
    }
    return actions;
  },

  act(state: MemoryState, seat: number, action: GameAction): ApplyResult<MemoryState> {
    if (seat < 0 || seat >= state.players.length) return fail('INVALID_SEAT', 'Invalid seat index');
    if (state.phase === 'matchOver') return fail('GAME_OVER', 'The match has already finished');
    if (state.turn !== seat) return fail('NOT_YOUR_TURN', 'It is not your turn');
    if (action.type !== 'swap') {
      return fail('UNKNOWN_ACTION', `Unknown Concentration action "${action.type}"`);
    }

    const idx = Number(action.slotIndex ?? -1);
    if (!Number.isInteger(idx) || idx < 0 || idx >= state.slots.length) {
      return fail('INVALID_SLOT', 'Slot index must be between 0 and 15');
    }
    const card = state.slots[idx];
    if (!card || idx === state.firstFlip) {
      return fail('SLOT_UNAVAILABLE', 'Selected slot is already collected or currently flipped');
    }

    const revealedRanks: Record<number, Rank> = {
      ...state.revealedRanks,
      [idx]: card.rank,
    };

    // First flip of the turn
    if (state.firstFlip === null) {
      return ok(
        {
          ...state,
          version: state.version + 1,
          firstFlip: idx,
          revealedRanks,
        },
        [{ type: 'memory.flippedFirst', seat, slotIndex: idx, rank: card.rank }],
      );
    }

    // Second flip of the turn
    const firstCard = state.slots[state.firstFlip]!;
    const isMatch = firstCard.rank === card.rank;
    const lastAttempt: MemoryLastAttempt = {
      seat,
      indices: [state.firstFlip, idx],
      cards: [firstCard, card],
      matched: isMatch,
    };

    if (isMatch) {
      const slots = state.slots.map((c, i) => (i === state.firstFlip || i === idx ? null : c));
      delete revealedRanks[state.firstFlip];
      delete revealedRanks[idx];
      const scores = state.scores.map((s, i) => (i === seat ? s + 1 : s));
      const allCleared = slots.every((c) => c === null);

      return ok(
        {
          ...state,
          version: state.version + 1,
          phase: allCleared ? 'matchOver' : 'playing',
          slots,
          firstFlip: null,
          revealedRanks,
          lastAttempt,
          scores,
          // Player keeps turn on a match!
          turn: seat,
        },
        [{ type: 'memory.matched', seat, rank: card.rank, scores }],
      );
    }

    // Mismatch -> pass turn to next seat
    return ok(
      {
        ...state,
        version: state.version + 1,
        firstFlip: null,
        revealedRanks,
        lastAttempt,
        turn: (seat + 1) % state.players.length,
      },
      [{ type: 'memory.mismatched', seat, slotIndex: idx }],
    );
  },

  outcome(state: MemoryState): Outcome | null {
    if (state.phase !== 'matchOver') return null;
    const maxScore = Math.max(...state.scores);
    const winners = state.scores
      .map((s, idx) => (s === maxScore ? idx : -1))
      .filter((idx) => idx >= 0);
    const names = winners.map((w) => state.players[w]?.name ?? `#${w + 1}`).join(', ');
    return {
      winners,
      byTeam: false,
      scores: state.scores,
      summary: {
        en: `${names} wins Concentration with ${maxScore} matched pairs!`,
        fa: `${names} با ${maxScore} جفت برنده بازی حافظه شد!`,
      },
    };
  },

  view(state: MemoryState, seat: number): MemoryView {
    const legal = this.legalActions(state, seat);
    const firstFlipCard = state.firstFlip !== null ? state.slots[state.firstFlip] ?? null : null;
    const activeSlots = state.slots
      .map((c, i) => (c !== null ? i : -1))
      .filter((i) => i >= 0);

    const status =
      state.phase === 'matchOver'
        ? this.outcome(state)!.summary
        : state.firstFlip !== null
          ? {
              en: `${state.players[state.turn]?.name ?? ''} revealed slot #${state.firstFlip + 1} (${firstFlipCard?.rank}) — pick a 2nd slot!`,
              fa: `${state.players[state.turn]?.name ?? ''} خانه #${state.firstFlip + 1} (${firstFlipCard?.rank}) را رو کرد — خانه دوم را انتخاب کنید!`,
            }
          : {
              en: `${activeSlots.length / 2} pairs left · ${state.players[state.turn]?.name ?? ''} to flip a card`,
              fa: `${activeSlots.length / 2} جفت باقی‌مانده · نوبت ${state.players[state.turn]?.name ?? ''}`,
            };

    return {
      gameId: 'memory',
      version: state.version,
      you: seat,
      turn: state.phase === 'playing' ? state.turn : null,
      phase: state.phase,
      seats: state.players.map((p, idx) => ({
        seat: idx,
        name: p.name,
        isBot: p.isBot,
        handCount: state.scores[idx],
        active: state.phase === 'playing' && state.turn === idx,
        label: {
          en: `${state.scores[idx]} pairs`,
          fa: `${state.scores[idx]} جفت`,
        },
      })),
      hand: firstFlipCard ? [firstFlipCard] : [],
      legal,
      status,
      outcome: this.outcome(state),
      scores: state.scores,
      canAct: legal.length > 0,
      slotCount: state.slots.length,
      activeSlots,
      firstFlipCard,
      firstFlipIndex: state.firstFlip,
      revealedRanks: state.revealedRanks,
      lastAttempt: state.lastAttempt,
    };
  },

  ai(state: MemoryState, seat: number, difficulty: Difficulty, rng: () => number): GameAction | null {
    const view = this.view(state, seat);
    if (view.legal.length === 0) return null;
    if (difficulty === 'easy') {
      return view.legal[Math.floor(rng() * view.legal.length)]!;
    }

    // Second flip: if we know the matching rank's location in revealedRanks, pick it!
    if (view.firstFlipCard && view.firstFlipIndex !== null) {
      for (const [slotStr, r] of Object.entries(view.revealedRanks)) {
        const idx = Number(slotStr);
        if (idx !== view.firstFlipIndex && r === view.firstFlipCard.rank) {
          const matchAct = view.legal.find((a) => a.slotIndex === idx);
          if (matchAct) return matchAct;
        }
      }
    } else {
      // First flip: if two known slots in revealedRanks share a rank, flip the first one!
      const byRank = new Map<Rank, number[]>();
      for (const [slotStr, r] of Object.entries(view.revealedRanks)) {
        const idx = Number(slotStr);
        const list = byRank.get(r) ?? [];
        list.push(idx);
        byRank.set(r, list);
      }
      for (const list of byRank.values()) {
        if (list.length >= 2) {
          const act = view.legal.find((a) => a.slotIndex === list[0]);
          if (act) return act;
        }
      }
    }

    // Otherwise prefer flipping an unknown slot not yet in revealedRanks
    const unknownAct = view.legal.find((a) => !(Number(a.slotIndex) in view.revealedRanks));
    return unknownAct ?? view.legal[0]!;
  },

  serialize(state: MemoryState): unknown {
    return clone(state);
  },

  deserialize(data: unknown): MemoryState {
    return clone(data as MemoryState);
  },
};
