/**
 * Pasur (چهاربرگ — "Four-Card") — standard Iranian rules.
 *
 * Rules summary (documented in docs/game-rules.md):
 *  - 2 players (head-to-head) or 4 players in two fixed teams (0+2 vs 1+3).
 *  - Four cards are placed face-up on the table at the start of the round. If a
 *    Jack appears among the initial four, it is buried to the bottom of the
 *    stock and replaced until four non-Jacks lie on the table.
 *  - Cards are dealt in sub-deals of four per player until the stock is empty
 *    (six sub-deals for 2 players, three for 4 players).
 *  - On your turn you play ONE card from your hand:
 *      • Numeric card (A=1, 2..10): may capture any single table card or set of
 *        numeric table cards whose values sum to `11 - value(handCard)`. If
 *        several disjoint combinations exist the player chooses which one; if
 *        none exists the played card simply joins the table.
 *      • King / Queen: captures one King / Queen from the table, otherwise stays
 *        on the table.
 *      • Jack (سرباز): sweeps EVERY card on the table EXCEPT Kings and Queens.
 *        If the table holds no capturable cards, the Jack stays on the table.
 *  - Suri (سور): clearing the entire table with a non-Jack card before the
 *    very last sub-deal scores a Suri worth 5 points (the opponent's existing
 *    suri count decreases by 1 if they had any, otherwise yours increases by 1;
 *    this traditional "cancelling" convention is equivalent to +5 net).
 *  - When the last card of the last sub-deal has been played, any cards still on
 *    the table go to the player (team) that made the most recent capture.
 *  - Round scoring (20 points in the deck, plus Suris):
 *      • Most clubs (7 or more): 7 pts
 *      • 10 of Diamonds:         3 pts
 *      • 2 of Clubs:             2 pts
 *      • Each Ace:               1 pt  (4 pts total)
 *      • Each Jack:              1 pt  (4 pts total)
 *      • Each Suri:              5 pts
 *  - First side to `targetScore` (default 62) at the end of a round wins.
 */
import type { Card } from '@cardarena/rules-engine';
import { buildDeck, clone, deriveRoundSeed, hasCard, removeCard, sortHand } from '../../shared/cards.js';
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

export const PASUR_META: GameMeta = {
  id: 'pasur',
  name: { en: 'Pasur (Four-Card)', fa: 'پاسور (چهاربرگ)' },
  tagline: { en: 'Make 11. Hunt the clubs. Sweep a Suri.', fa: '۱۱ بساز، خاج‌ها را جمع کن، سور بزن.' },
  description: {
    en: 'The beloved Iranian fishing game. Combine table cards to eleven, sweep the board with Jacks, chase the seven of clubs, and score five-point Suris for clearing the felt.',
    fa: 'بازی محبوب چهاربرگ ایرانی. با ترکیب کارت‌های زمین عدد ۱۱ بساز، با سرباز زمین را جمع کن، هفت خاج را ببر و با خالی‌کردن زمین سور پنج‌امتیازی بگیر.',
  },
  rules: {
    en: [
      'Four cards start face-up on the table (initial Jacks are replaced from the stock).',
      'Cards are dealt four at a time until the 52-card stock is exhausted.',
      'Number cards (A=1 … 10) capture table cards that add up to 11 with your card.',
      'Kings capture a King; Queens capture a Queen; Jacks sweep everything except Kings and Queens.',
      'Clearing the table with a non-Jack before the last deal earns a Suri only if your side began the hand below 50.',
      '7+ clubs = 7 pts, 10♦ = 3, 2♣ = 2, each Ace = 1, each Jack = 1. First to 62 wins.',
    ],
    fa: [
      'چهار کارت رو به بالا روی زمین قرار می‌گیرد (سرباز اول به زیر دسته برمی‌گردد).',
      'کارت‌ها در هر نوبت چهار تا چهار تا پخش می‌شوند تا دسته تمام شود.',
      'کارت‌های عددی (آس=۱ تا ۱۰) کارت‌هایی از زمین را می‌گیرند که مجموعشان با کارت شما ۱۱ شود.',
      'شاه فقط شاه و بی‌بی فقط بی‌بی را می‌گیرد؛ سرباز همه کارت‌ها به‌جز شاه و بی‌بی را جمع می‌کند.',
      'خالی کردن کامل زمین بدون سرباز و پیش از دست آخر، یک «سور» ۵ امتیازی دارد.',
      '۷ خاج یا بیشتر = ۷ امتیاز، ۱۰ خشت = ۳، ۲ خاج = ۲، هر آس = ۱، هر سرباز = ۱. هدف ۶۲ امتیاز است.',
      'تیمی که در شروع دست ۵۰ امتیاز یا بیشتر دارد، سور نمی‌گیرد و سور حریف را هم باطل نمی‌کند.',
    ],
  },
  minPlayers: 2,
  maxPlayers: 4,
  teamPlay: false,
  offline: true,
  online: true,
  difficulty: 2,
  accent: '#c96f3b',
  minutes: 10,
  order: 2,
};

export interface PasurScoreBreakdown {
  readonly clubs: number;
  readonly clubPoints: number;
  readonly tenOfDiamonds: boolean;
  readonly twoOfClubs: boolean;
  readonly aces: number;
  readonly jacks: number;
  readonly suris: number;
  readonly total: number;
}

export interface PasurState {
  readonly version: number;
  readonly players: readonly PlayerSpec[];
  readonly teamPlay: boolean;
  readonly targetScore: number;
  readonly round: number;
  readonly subDeal: number;
  readonly totalSubDeals: number;
  readonly phase: 'playing' | 'roundOver' | 'matchOver';
  readonly turn: number;
  readonly dealer: number;
  readonly stock: readonly Card[];
  readonly table: readonly Card[];
  readonly hands: readonly (readonly Card[])[];
  /** Captured piles indexed by side (2 sides: 2 players or 2 teams). */
  readonly captured: readonly [readonly Card[], readonly Card[]];
  readonly suris: readonly [number, number];
  readonly scores: readonly [number, number];
  readonly lastCapturer: number | null;
  readonly lastCapture: { readonly seat: number; readonly played: Card; readonly taken: readonly Card[]; readonly suri: boolean } | null;
  readonly lastRoundSummary: readonly [PasurScoreBreakdown, PasurScoreBreakdown] | null;
  readonly seed: number | null;
}

export interface PasurAction extends GameAction {
  readonly type: 'play' | 'nextRound';
  readonly cardId?: string;
  /** Ids of the table cards to capture. Empty when trailing a card onto the table. */
  readonly captureIds?: readonly string[];
}

export interface PasurView extends BaseView {
  readonly table: readonly Card[];
  readonly stockCount: number;
  readonly subDeal: number;
  readonly totalSubDeals: number;
  readonly capturedCounts: readonly [number, number];
  readonly clubCounts: readonly [number, number];
  readonly suris: readonly [number, number];
  readonly lastCapture: PasurState['lastCapture'];
  readonly lastRoundSummary: PasurState['lastRoundSummary'];
  readonly targetScore: number;
  /** Legal captures keyed by hand card id -> list of valid table-card-id subsets. */
  readonly optionsByCard: Readonly<Record<string, readonly (readonly string[])[]>>;
}

function numericValue(card: Card): number | null {
  if (card.rank === 'A') return 1;
  if (card.rank === 'J' || card.rank === 'Q' || card.rank === 'K') return null;
  return card.value;
}

/**
 * Every valid set of table cards that `played` may capture.
 * Returns `[]` when no capture is possible (meaning the card must be trailed).
 */
export function validCaptures(played: Card, table: readonly Card[]): Card[][] {
  if (played.rank === 'J') {
    const sweepable = table.filter((c) => c.rank !== 'K' && c.rank !== 'Q');
    return sweepable.length > 0 ? [sweepable] : [];
  }
  if (played.rank === 'K' || played.rank === 'Q') {
    return table.filter((c) => c.rank === played.rank).map((c) => [c]);
  }
  const value = numericValue(played);
  if (value === null) return [];
  const needed = 11 - value;
  const numeric = table.filter((c) => numericValue(c) !== null);
  const results: Card[][] = [];
  const current: Card[] = [];

  function search(index: number, remaining: number): void {
    if (remaining === 0) {
      results.push(current.slice());
      return;
    }
    if (remaining < 0 || index >= numeric.length) return;
    for (let i = index; i < numeric.length; i += 1) {
      const v = numericValue(numeric[i])!;
      if (v <= remaining) {
        current.push(numeric[i]);
        search(i + 1, remaining - v);
        current.pop();
      }
    }
  }

  search(0, needed);
  return results;
}

function sideOf(state: PasurState, seat: number): 0 | 1 {
  return (seat % 2) as 0 | 1;
}

/** Pull four non-Jack table cards and deal the first 4-card sub-deal. */
function dealNewRound(
  players: readonly PlayerSpec[],
  dealer: number,
  scores: readonly [number, number],
  round: number,
  targetScore: number,
  seed: number | null,
  explicitDeck?: readonly Card[],
): PasurState {
  const deck = buildDeck(deriveRoundSeed(seed, round * 97), explicitDeck);
  const table: Card[] = [];
  let safety = 0;
  while (table.length < 4 && deck.length > 0 && safety < 60) {
    safety += 1;
    const card = deck.shift()!;
    if (card.rank === 'J' && !explicitDeck) {
      deck.push(card);
    } else {
      table.push(card);
    }
  }
  const count = players.length;
  const hands: Card[][] = Array.from({ length: count }, () => []);
  for (let i = 0; i < 4; i += 1) {
    for (let s = 0; s < count; s += 1) {
      const card = deck.shift();
      if (card) hands[s].push(card);
    }
  }
  const totalSubDeals = Math.floor(48 / (count * 4));
  return {
    version: 1,
    players,
    teamPlay: count === 4,
    targetScore,
    round,
    subDeal: 1,
    totalSubDeals,
    phase: 'playing',
    turn: (dealer + 1) % count,
    dealer,
    stock: deck,
    table,
    hands: hands.map((h) => sortHand(h)),
    captured: [[], []],
    suris: [0, 0],
    scores,
    lastCapturer: null,
    lastCapture: null,
    lastRoundSummary: null,
    seed,
  };
}

export function scorePasurPile(pile: readonly Card[], suris: number): PasurScoreBreakdown {
  const clubs = pile.filter((c) => c.suit === 'clubs').length;
  const clubPoints = clubs >= 7 ? 7 : 0;
  const tenOfDiamonds = pile.some((c) => c.id === 'd_10');
  const twoOfClubs = pile.some((c) => c.id === 'c_2');
  const aces = pile.filter((c) => c.rank === 'A').length;
  const jacks = pile.filter((c) => c.rank === 'J').length;
  const total =
    clubPoints +
    (tenOfDiamonds ? 3 : 0) +
    (twoOfClubs ? 2 : 0) +
    aces +
    jacks +
    suris * 5;
  return { clubs, clubPoints, tenOfDiamonds, twoOfClubs, aces, jacks, suris, total };
}

function sameIdSet(a: readonly string[], b: readonly Card[]): boolean {
  if (a.length !== b.length) return false;
  const set = new Set(a);
  return set.size === b.length && b.every((c) => set.has(c.id));
}

function cardValueScore(cards: readonly Card[]): number {
  let score = 0;
  for (const c of cards) {
    if (c.id === 'd_10') score += 30;
    else if (c.id === 'c_2') score += 22;
    else if (c.rank === 'A' || c.rank === 'J') score += 12;
    if (c.suit === 'clubs') score += 8;
    score += 1;
  }
  return score;
}

export const pasurGame: GameDefinition<PasurState, PasurView> = {
  meta: PASUR_META,

  create(options: CreateOptions): PasurState {
    const count = options.players.length;
    if (count !== 2 && count !== 4) {
      throw new Error('Pasur supports 2 players or 4 players (two teams)');
    }
    const seed = options.seed ?? null;
    const targetScore = options.targetScore ?? 62;
    return dealNewRound(options.players, 0, [0, 0], 1, targetScore, seed, options.deck);
  },

  legalActions(state: PasurState, seat: number): readonly GameAction[] {
    if (state.phase === 'matchOver') return [];
    if (state.phase === 'roundOver') return [{ type: 'nextRound' }];
    if (state.turn !== seat) return [];
    const hand = state.hands[seat] ?? [];
    const actions: PasurAction[] = [];
    for (const card of hand) {
      const captures = validCaptures(card, state.table);
      if (captures.length === 0) {
        actions.push({ type: 'play', cardId: card.id, captureIds: [] });
      } else {
        for (const group of captures) {
          actions.push({ type: 'play', cardId: card.id, captureIds: group.map((c) => c.id) });
        }
      }
    }
    return actions;
  },

  act(state: PasurState, seat: number, action: GameAction): ApplyResult<PasurState> {
    if (!Number.isInteger(seat) || seat < 0 || seat >= state.players.length) {
      return fail('INVALID_SEAT', 'Invalid player seat');
    }
    if (state.phase === 'matchOver') return fail('GAME_OVER', 'Match is already finished');

    if (action.type === 'nextRound') {
      if (state.phase !== 'roundOver') return fail('WRONG_PHASE', 'Round is still in progress');
      const nextDealer = (state.dealer + 1) % state.players.length;
      const next = dealNewRound(
        state.players,
        nextDealer,
        state.scores,
        state.round + 1,
        state.targetScore,
        state.seed,
      );
      return ok({ ...next, version: state.version + 1 }, [{ type: 'roundStarted', round: next.round }]);
    }

    if (action.type !== 'play') return fail('INVALID_ACTION', `Unknown Pasur action "${action.type}"`);
    if (state.phase !== 'playing') return fail('WRONG_PHASE', 'Not currently playing a hand');
    if (state.turn !== seat) return fail('NOT_YOUR_TURN', 'Wait for your turn');

    const cardId = String(action.cardId ?? '');
    const hand = state.hands[seat] ?? [];
    if (!hasCard(hand, cardId)) return fail('CARD_NOT_IN_HAND', 'Card is not in your hand');
    const card = hand.find((c) => c.id === cardId)!;

    const possible = validCaptures(card, state.table);
    const requested = Array.isArray(action.captureIds) ? (action.captureIds as string[]) : undefined;

    let chosen: Card[] = [];
    if (possible.length === 0) {
      if (requested && requested.length > 0) {
        return fail('INVALID_CAPTURE', 'That card cannot capture those table cards');
      }
    } else if (!requested || requested.length === 0) {
      // Convenience for single-choice captures: when only one capture exists, pick it automatically.
      if (possible.length === 1) chosen = possible[0];
      else return fail('CAPTURE_REQUIRED', 'Choose which table combination to capture');
    } else {
      const match = possible.find((group) => sameIdSet(requested, group));
      if (!match) return fail('INVALID_CAPTURE', 'Selected table cards do not form a legal capture');
      chosen = match;
    }

    const nextHands = state.hands.map((h, idx) => (idx === seat ? removeCard(h, card.id) : h));
    const side = sideOf(state, seat);
    let nextTable: Card[];
    const nextCaptured: [Card[], Card[]] = [state.captured[0].slice(), state.captured[1].slice()];
    const nextSuris: [number, number] = [state.suris[0], state.suris[1]];
    let lastCapturer = state.lastCapturer;
    let suriScored = false;

    if (chosen.length === 0) {
      nextTable = [...state.table, card];
    } else {
      const takenIds = new Set(chosen.map((c) => c.id));
      nextTable = state.table.filter((c) => !takenIds.has(c.id));
      nextCaptured[side].push(card, ...chosen);
      lastCapturer = seat;
      const isLastSubDeal = state.stock.length === 0;
      if (nextTable.length === 0 && card.rank !== 'J' && !isLastSubDeal && state.scores[side] < 50) {
        suriScored = true;
        const other: 0 | 1 = side === 0 ? 1 : 0;
        if (nextSuris[other] > 0) nextSuris[other] -= 1;
        else nextSuris[side] += 1;
      }
    }

    const count = state.players.length;
    const nextTurn = (seat + 1) % count;
    const nextStock = state.stock.slice();
    let nextSubDeal = state.subDeal;
    let phase: PasurState['phase'] = 'playing';
    let scores = state.scores;
    let lastRoundSummary = state.lastRoundSummary;

    const allHandsEmpty = nextHands.every((h) => h.length === 0);
    if (allHandsEmpty) {
      if (nextStock.length > 0) {
        const dealt: Card[][] = Array.from({ length: count }, () => []);
        for (let i = 0; i < 4; i += 1) {
          for (let s = 0; s < count; s += 1) {
            const c = nextStock.shift();
            if (c) dealt[s].push(c);
          }
        }
        for (let s = 0; s < count; s += 1) nextHands[s] = sortHand(dealt[s]);
        nextSubDeal += 1;
      } else {
        // End of the round: remaining table cards go to the last capturer.
        if (nextTable.length > 0 && lastCapturer !== null) {
          nextCaptured[sideOf(state, lastCapturer)].push(...nextTable);
          nextTable = [];
        }
        const b0 = scorePasurPile(nextCaptured[0], nextSuris[0]);
        const b1 = scorePasurPile(nextCaptured[1], nextSuris[1]);
        lastRoundSummary = [b0, b1];
        scores = [state.scores[0] + b0.total, state.scores[1] + b1.total];
        const reached = scores[0] >= state.targetScore || scores[1] >= state.targetScore;
        phase = reached && scores[0] !== scores[1] ? 'matchOver' : 'roundOver';
      }
    }

    const updated: PasurState = {
      ...state,
      version: state.version + 1,
      phase,
      turn: nextTurn,
      subDeal: nextSubDeal,
      stock: nextStock,
      table: nextTable,
      hands: nextHands,
      captured: nextCaptured,
      suris: nextSuris,
      scores,
      lastCapturer,
      lastCapture: chosen.length > 0 ? { seat, played: card, taken: chosen, suri: suriScored } : null,
      lastRoundSummary,
    };

    return ok(updated, [
      { type: 'cardPlayed', seat, card, captured: chosen, suri: suriScored },
    ]);
  },

  view(state: PasurState, seat: number): PasurView {
    const hand = seat >= 0 && seat < state.hands.length ? state.hands[seat] : [];
    const optionsByCard: Record<string, (readonly string[])[]> = {};
    for (const card of hand) {
      optionsByCard[card.id] = validCaptures(card, state.table).map((g) => g.map((c) => c.id));
    }
    const clubCounts: [number, number] = [
      state.captured[0].filter((c) => c.suit === 'clubs').length,
      state.captured[1].filter((c) => c.suit === 'clubs').length,
    ];
    const seats = state.players.map((p, idx) => ({
      seat: idx,
      name: p.name,
      isBot: p.isBot,
      handCount: state.hands[idx].length,
      team: idx % 2,
      active: state.turn === idx && state.phase === 'playing',
      label: {
        en: `${state.captured[idx % 2].length} cards · ${clubCounts[idx % 2]}♣`,
        fa: `${state.captured[idx % 2].length} کارت · ${clubCounts[idx % 2]}♣`,
      },
    }));
    const legal = seat >= 0 ? this.legalActions(state, seat) : [];
    const turnName = state.players[state.turn]?.name ?? '';
    const status =
      state.phase === 'matchOver'
        ? this.outcome(state)!.summary
        : state.phase === 'roundOver'
          ? { en: 'Round complete — review the breakdown', fa: 'پایان دور — جدول امتیازات را ببینید' }
          : state.turn === seat
            ? { en: 'Your turn — capture to 11 or trail a card', fa: 'نوبت شما — جمع ۱۱ بساز یا کارت بینداز' }
            : { en: `${turnName}'s turn`, fa: `نوبت ${turnName}` };

    return {
      gameId: 'pasur',
      version: state.version,
      you: seat,
      turn: state.phase === 'playing' ? state.turn : null,
      phase: state.phase,
      seats,
      hand,
      legal,
      status,
      outcome: this.outcome(state),
      scores: state.scores,
      canAct: legal.length > 0,
      table: state.table,
      stockCount: state.stock.length,
      subDeal: state.subDeal,
      totalSubDeals: state.totalSubDeals,
      capturedCounts: [state.captured[0].length, state.captured[1].length],
      clubCounts,
      suris: state.suris,
      lastCapture: state.lastCapture,
      lastRoundSummary: state.lastRoundSummary,
      targetScore: state.targetScore,
      optionsByCard,
    };
  },

  outcome(state: PasurState): Outcome | null {
    if (state.phase !== 'matchOver') return null;
    const winner = state.scores[0] > state.scores[1] ? 0 : 1;
    const label0 = state.teamPlay ? 'Team A' : state.players[0].name;
    const label1 = state.teamPlay ? 'Team B' : state.players[1].name;
    const winnerName = winner === 0 ? label0 : label1;
    return {
      winners: [winner],
      byTeam: state.teamPlay,
      scores: state.scores,
      summary: {
        en: `${winnerName} wins ${state.scores[0]}–${state.scores[1]}`,
        fa: `${winnerName} با نتیجه ${state.scores[0]}–${state.scores[1]} برنده شد`,
      },
    };
  },

  ai(state: PasurState, seat: number, difficulty: Difficulty, rng: () => number): GameAction | null {
    const v = this.view(state, seat);
    if (v.phase === 'roundOver') return { type: 'nextRound' };
    if (v.phase !== 'playing' || v.turn !== seat) return null;
    const legal = v.legal as PasurAction[];
    if (legal.length === 0) return null;
    if (difficulty === 'easy') {
      return legal[Math.floor(rng() * legal.length)];
    }

    const hand = v.hand;
    const tableById = new Map(v.table.map((c) => [c.id, c]));
    let best = legal[0];
    let bestScore = -Infinity;

    for (const candidate of legal) {
      const card = hand.find((c) => c.id === candidate.cardId)!;
      const taken = (candidate.captureIds ?? []).map((id) => tableById.get(id)!).filter(Boolean);
      let score = 0;
      if (taken.length > 0) {
        score += 20 + cardValueScore([card, ...taken]);
        if (taken.length === v.table.length && card.rank !== 'J' && v.stockCount > 0 && v.scores[seat % 2]! < 50) {
          score += 65; // Suri!
        }
        // Hold onto a Jack if the table has low value and we have other plays.
        if (card.rank === 'J' && difficulty === 'hard' && cardValueScore(taken) < 15 && hand.length > 1) {
          score -= 18;
        }
      } else {
        // Trailing: avoid leaving 10♦, 2♣, Aces, Jacks or easy 11-complements on the table.
        if (card.id === 'd_10' || card.id === 'c_2') score -= 40;
        if (card.rank === 'A' || card.rank === 'J') score -= 35;
        if (card.suit === 'clubs') score -= 6;
        if (difficulty === 'hard') {
          const val = numericValue(card);
          if (val !== null && v.table.length === 1) {
            const tv = numericValue(v.table[0]);
            if (tv !== null && val + tv < 11) score -= 12; // could give opponent a Suri
          }
        }
      }
      score += rng() * 0.25;
      if (score > bestScore) {
        bestScore = score;
        best = candidate;
      }
    }
    return best;
  },

  serialize: (state) => clone(state),
  deserialize: (data) => data as PasurState,
};
