/**
 * TriPeaks Solitaire — 1-player three-peak run-chaining solitaire (`±1` rank with
 * wraparound `K ↔ A ↔ 2`).
 *
 * Rules:
 *  - 18 cards are arranged in Three Peaks (`peaks` array of length 18):
 *      • Row 0 (Peaks, indices `0..2`): 3 peak apex cards.
 *        Peak `p` (`0..2`) is uncovered when `peaks[3 + 2 * p]` and `peaks[3 + 2 * p + 1]`
 *        are both cleared!
 *      • Row 1 (Middle, indices `3..8`): 6 middle cards.
 *        Card `3 + m` (`m = 0..5`) is uncovered when `peaks[9 + Math.floor(m / 2) * 3 + (m % 2)]`
 *        and its right neighbor are cleared!
 *      • Row 2 (Base, indices `9..17`): 9 base cards (initially all uncovered!).
 *  - Remaining 34 cards form the Stock (`stock`, 33 cards) and initial Waste top (`waste`, 1 card).
 *  - Rank adjacency (`isTriPeaksAdjacent`):
 *      Two cards are adjacent if their rank difference is `1` OR one is `'A'` and
 *      the other is `'2'` or `'K'` (`K ↔ A ↔ 2` wraparound!).
 *  - Playing an uncovered tableau card onto the waste pile increments the current
 *    `streak` (`+10 * streak` points!). Drawing from stock resets `streak = 0`.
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

function rankNum(card: Card): number {
  if (card.rank === 'A') return 1;
  if (card.rank === 'J') return 11;
  if (card.rank === 'Q') return 12;
  if (card.rank === 'K') return 13;
  return card.value;
}

export function isTriPeaksAdjacent(a: Card, b: Card): boolean {
  const va = rankNum(a);
  const vb = rankNum(b);
  const diff = Math.abs(va - vb);
  return diff === 1 || diff === 12; // 12 handles A(1) <-> K(13) wraparound!
}

export function isTriPeaksSlotExposed(peaks: readonly (Card | null)[], idx: number): boolean {
  if (!peaks[idx]) return false;
  if (idx >= 9) return true; // Base row 9..17
  if (idx >= 3) {
    // Middle row 3..8: peak p = Math.floor((idx - 3) / 2), offset = (idx - 3) % 2
    const p = Math.floor((idx - 3) / 2);
    const offset = (idx - 3) % 2;
    const c1 = 9 + p * 3 + offset;
    const c2 = c1 + 1;
    return peaks[c1] === null && peaks[c2] === null;
  }
  // Top peaks 0..2: covered by middle row (3 + idx*2) and (4 + idx*2)
  return peaks[3 + idx * 2] === null && peaks[4 + idx * 2] === null;
}

export function listExposedTriPeaks(peaks: readonly (Card | null)[]): Card[] {
  const exposed: Card[] = [];
  for (let i = 0; i < peaks.length; i += 1) {
    if (isTriPeaksSlotExposed(peaks, i)) {
      exposed.push(peaks[i]!);
    }
  }
  return exposed;
}

export const TRIPEAKS_META: GameMeta = {
  id: 'tripeaks',
  name: { en: 'TriPeaks Solitaire', fa: 'پاسور سه‌قله (ترای‌پیکس)' },
  tagline: {
    en: 'Chain up-and-down rank streaks across three peaks with K–A–2 wraparound!',
    fa: 'با حرکت پله‌ای بالا و پایین بین رتبه‌ها (با گردش شاه-آس-۲) هر سه قله را فتح کن!',
  },
  description: {
    en: 'Fast-paced combo-chaining solitaire invented by Robert Hogue. Play any uncovered card one rank higher or lower than the waste pile (wrapping around K ↔ A ↔ 2) to build multiplier streaks and conquer all three peaks!',
    fa: 'پاسور زنجیره‌ای و پرسرعت سه‌قله. هر کارت آزاد که یک رتبه بالاتر یا پایین‌تر از کارت رو باشد (با اتصال شاه به آس و ۲) را بازی کنید تا زنجیره امتیاز بسازید و هر سه قله را پاکسازی کنید!',
  },
  rules: {
    en: [
      '1 player; 18 cards form Three Peaks and 34 cards form the stock and waste pile.',
      'Play any uncovered card that is 1 rank higher or lower than the waste top (suits do not matter).',
      'Ranks wrap around the corner: King ↔ Ace ↔ 2!',
      'Consecutive tableau plays without drawing build a streak multiplier (+10 × streak points).',
      'Clear all 18 cards across the three peaks to earn a +100 Peak Sweep bonus!',
    ],
    fa: [
      'بازی تک‌نفره؛ ۱۸ کارت در سه قله و ۳۴ کارت در دسته ذخیره و کارت پایه قرار می‌گیرند.',
      'هر کارت آزاد که دقیقاً ۱ رتبه بالاتر یا پایین‌تر از کارت پایه باشد قابل بازی است (خال مهم نیست).',
      'رتبه‌ها چرخشی هستند: شاه ↔ آس ↔ ۲ به یکدیگر متصل‌اند!',
      'بازی‌های پیاپی بدون کشیدن از دسته، ضریب زنجیره‌ای (+۱۰ × طول زنجیره) ایجاد می‌کنند.',
      'با پاکسازی هر ۱۸ کارت سه‌قله، ۱۰۰ امتیاز پاداش فتح کامل دریافت می‌کنید!',
    ],
  },
  minPlayers: 1,
  maxPlayers: 1,
  teamPlay: false,
  offline: true,
  online: false,
  difficulty: 1,
  accent: '#2a9d8f',
  minutes: 5,
  order: 37,
};

export interface TriPeaksState {
  readonly version: number;
  readonly players: readonly PlayerSpec[];
  readonly phase: 'playing' | 'matchOver';
  readonly turn: number;
  readonly peaks: readonly (Card | null)[];
  readonly stock: readonly Card[];
  readonly waste: readonly Card[];
  readonly streak: number;
  readonly hands: readonly (readonly Card[])[];
  readonly scores: readonly number[];
  readonly seed: number | null;
}

export interface TriPeaksView extends BaseView {
  readonly peaks: readonly (Card | null)[];
  readonly exposedCards: readonly Card[];
  readonly discardTop: Card | null;
  readonly stockCount: number;
  readonly streak: number;
  readonly peaksRemaining: number;
}

export const tripeaksGame: GameDefinition<TriPeaksState, TriPeaksView> = {
  meta: TRIPEAKS_META,

  create(options: CreateOptions): TriPeaksState {
    if (options.players.length !== 1) throw new Error('TriPeaks Solitaire is a 1-player game');
    const deck = buildDeck(options.seed ?? null, options.deck);
    return {
      version: 1,
      players: options.players,
      phase: 'playing',
      turn: 0,
      peaks: deck.slice(0, 18),
      waste: [deck[18]!],
      stock: deck.slice(19),
      streak: 0,
      hands: [[]],
      scores: [0],
      seed: options.seed ?? null,
    };
  },

  legalActions(state: TriPeaksState, seat: number): readonly GameAction[] {
    if (seat !== 0 || state.phase !== 'playing') return [];
    const actions: GameAction[] = [];
    const wasteTop = state.waste[state.waste.length - 1];
    const exposed = listExposedTriPeaks(state.peaks);

    if (wasteTop) {
      for (const c of exposed) {
        if (isTriPeaksAdjacent(c, wasteTop)) {
          actions.push({ type: 'play', cardId: c.id });
        }
      }
    }

    if (state.stock.length > 0) {
      actions.push({ type: 'drawStock' });
    } else if (actions.length === 0) {
      actions.push({ type: 'pass' });
    }
    return actions;
  },

  act(state: TriPeaksState, seat: number, action: GameAction): ApplyResult<TriPeaksState> {
    if (seat !== 0) return fail('INVALID_SEAT', 'Invalid seat index');
    if (state.phase === 'matchOver') return fail('GAME_OVER', 'The match has already finished');

    if (action.type === 'pass') {
      if (!this.legalActions(state, seat).some((move) => move.type === 'pass')) {
        return fail('DEAL_IN_PROGRESS', 'Play an available card or draw from the stock first');
      }
      return ok(
        {
          ...state,
          version: state.version + 1,
          phase: 'matchOver',
        },
        [{ type: 'tripeaks.ended', score: state.scores[0] }],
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
          streak: 0,
        },
        [{ type: 'tripeaks.drew', cardId: drawn.id }],
      );
    }

    if (action.type !== 'play' && action.type !== 'playCard') {
      return fail('UNKNOWN_ACTION', `Unknown TriPeaks action "${action.type}"`);
    }

    const cardId = String(action.cardId ?? '');
    const exposed = listExposedTriPeaks(state.peaks);
    const card = exposed.find((c) => c.id === cardId);
    if (!card) return fail('CARD_NOT_EXPOSED', 'Card is not exposed in the peaks');

    const wasteTop = state.waste[state.waste.length - 1]!;
    if (!isTriPeaksAdjacent(card, wasteTop)) {
      return fail('NOT_ADJACENT', 'Card rank must be adjacent (±1 with K-A-2 wraparound) to the waste top');
    }

    const peaks = state.peaks.map((c) => (c?.id === cardId ? null : c));
    const streak = state.streak + 1;
    const clearedAll = peaks.every((c) => c === null);
    const points = streak * 10 + (clearedAll ? 100 : 0);
    const scores = [state.scores[0]! + points];

    return ok(
      {
        ...state,
        version: state.version + 1,
        phase: clearedAll ? 'matchOver' : 'playing',
        peaks,
        waste: [...state.waste, card],
        streak,
        scores,
      },
      [{ type: 'tripeaks.played', cardId, streak, scores }],
    );
  },

  outcome(state: TriPeaksState): Outcome | null {
    if (state.phase !== 'matchOver') return null;
    const rem = state.peaks.filter((c) => c !== null).length;
    return {
      winners: rem === 0 ? [0] : [],
      byTeam: false,
      scores: state.scores,
      summary: {
        en:
          rem === 0
            ? `All Three Peaks conquered! Final score: ${state.scores[0]} points!`
            : `TriPeaks finished with ${state.scores[0]} points (${18 - rem}/18 cleared).`,
        fa:
          rem === 0
            ? `هر سه قله فتح شد! امتیاز نهایی: ${state.scores[0]}!`
            : `پاسور سه‌قله با ${state.scores[0]} امتیاز (${18 - rem} از ۱۸ کارت) به پایان رسید.`,
      },
    };
  },

  view(state: TriPeaksState, seat: number): TriPeaksView {
    const exposedCards = listExposedTriPeaks(state.peaks);
    const discardTop = state.waste[state.waste.length - 1] ?? null;
    const legal = this.legalActions(state, seat);
    const rem = state.peaks.filter((c) => c !== null).length;

    return {
      gameId: 'tripeaks',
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
            en: `${state.scores[0]} pts · Streak ×${state.streak}`,
            fa: `${state.scores[0]} امتیاز · زنجیره ×${state.streak}`,
          },
        },
      ],
      hand: exposedCards,
      legal,
      status:
        state.phase === 'matchOver'
          ? this.outcome(state)!.summary
          : {
              en: `Base card: ${discardTop?.rank ?? '-'} · Streak ×${state.streak} · Peaks left: ${rem} · Stock: ${state.stock.length}`,
              fa: `کارت پایه: ${discardTop?.rank ?? '-'} · زنجیره ×${state.streak} · کارت‌های قله: ${rem} · دسته: ${state.stock.length}`,
            },
      outcome: this.outcome(state),
      scores: state.scores,
      canAct: legal.length > 0,
      peaks: state.peaks,
      exposedCards,
      discardTop,
      stockCount: state.stock.length,
      streak: state.streak,
      peaksRemaining: rem,
    };
  },

  ai(state: TriPeaksState, seat: number, _difficulty: Difficulty, _rng: () => number): GameAction | null {
    const view = this.view(state, seat);
    if (view.legal.length === 0) return null;
    // Prioritize extending the streak by playing an adjacent peak card
    const playAct = view.legal.find((a) => a.type === 'play');
    if (playAct) return playAct;
    return view.legal[0]!;
  },

  serialize(state: TriPeaksState): unknown {
    return clone(state);
  },

  deserialize(data: unknown): TriPeaksState {
    return clone(data as TriPeaksState);
  },
};
