/** TriPeaks solitaire with a 28-card tableau and an Ace–King wrap. */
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
  // Saved deals retain their original three-row layout.
  if (idx >= (peaks.length === 18 ? 9 : 18)) return true;
  let firstChild: number;
  if (idx >= 9) firstChild = 18 + idx - 9;
  else if (idx >= 3) {
    const middle = idx - 3;
    firstChild = 9 + Math.floor(middle / 2) * 3 + middle % 2;
  } else firstChild = 3 + idx * 2;
  return peaks[firstChild] === null && peaks[firstChild + 1] === null;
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
      '1 player; 28 cards form three connected peaks, 23 form the stock, and one starts the waste pile.',
      'Play any uncovered card that is 1 rank higher or lower than the waste top (suits do not matter).',
      'Ranks wrap around the corner: King ↔ Ace ↔ 2!',
      'Consecutive tableau plays without drawing build a streak multiplier (+10 × streak points).',
      'Clear all 28 cards across the three peaks to earn a +100 Peak Sweep bonus!',
    ],
    fa: [
      'بازی تک‌نفره است. ۲۸ کارت سه قلهٔ به‌هم‌پیوسته را می‌سازند، ۲۳ کارت در دسته می‌مانند و یک کارت روی میز گذاشته می‌شود.',
      'از کارت‌های آزاد، کارتی را بازی کن که یک رتبه از کارت روی میز بالاتر یا پایین‌تر باشد. خال مهم نیست.',
      'آس هم کنار شاه و هم کنار دو قرار می‌گیرد.',
      'بازی پیاپی کارت‌ها بدون برداشتن از دسته، امتیاز زنجیره را بالا می‌برد.',
      'با خالی کردن هر سه قله برنده می‌شوی.',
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
      peaks: deck.slice(0, 28),
      waste: [deck[28]!],
      stock: deck.slice(29),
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
