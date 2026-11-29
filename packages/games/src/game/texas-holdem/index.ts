/**
 * Texas Hold'em Poker — authentic No-Limit Texas Hold'em for 2–4 players.
 *
 * Rules & Gameplay:
 *  - Each active player receives 2 private hole cards.
 *  - Pre-flop, Flop (3 community cards), Turn (4th card), and River (5th card)
 *    betting rounds.
 *  - Supports fold, check, call, bet, raise, and all-in actions subject to
 *    legal betting state.
 *  - Tracks dealer button, small blind, big blind, current bet, per-player
 *    contributions, and multi-way side pots.
 *  - Evaluates the best 5-card poker hand out of 7 cards (all C(7,5) = 21
 *    combinations) with full hand rankings, kickers, ties, split pots, and
 *    clockwise-from-dealer odd-chip distribution.
 *  - Never reveals opponents' hole cards before showdown or after they fold.
 */
import type { Card } from '@cardarena/rules-engine';
import { buildDeck, clone, deriveRoundSeed, sortHand } from '../../shared/cards.js';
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
  SeatView,
} from '../../shared/types.js';
import { fail, ok } from '../../shared/types.js';

export type HoldemPhase = 'preflop' | 'flop' | 'turn' | 'river' | 'roundOver' | 'matchOver';

export type HandCategory =
  | 0 // High Card
  | 1 // One Pair
  | 2 // Two Pair
  | 3 // Three of a Kind
  | 4 // Straight
  | 5 // Flush
  | 6 // Full House
  | 7 // Four of a Kind
  | 8; // Straight Flush / Royal Flush

export interface EvaluatedPokerHand {
  readonly category: HandCategory;
  readonly categoryName: LocalizedText;
  /** Lexicographical tie-break vector: [category, ...kickers]. */
  readonly rankVector: readonly number[];
  readonly bestFive: readonly Card[];
}

export interface SidePot {
  readonly amount: number;
  readonly eligibleSeats: readonly number[];
}

export interface ShowdownPotAward {
  readonly potIndex: number;
  readonly amount: number;
  readonly winners: readonly number[];
}

export interface HoldemState {
  readonly version: number;
  readonly phase: HoldemPhase;
  readonly players: readonly PlayerSpec[];
  readonly handNumber: number;
  readonly totalHands: number;
  readonly smallBlind: number;
  readonly bigBlind: number;
  readonly dealer: number;
  readonly smallBlindSeat: number;
  readonly bigBlindSeat: number;
  readonly turn: number | null;
  readonly deck: readonly Card[];
  readonly hands: readonly (readonly Card[])[];
  readonly community: readonly Card[];
  readonly chips: readonly number[];
  readonly streetBets: readonly number[];
  readonly totalBets: readonly number[];
  readonly folded: readonly boolean[];
  readonly allIn: readonly boolean[];
  readonly busted: readonly boolean[];
  readonly actedInStreet: readonly boolean[];
  readonly currentBet: number;
  readonly minRaise: number;
  readonly pot: number;
  readonly sidePots: readonly SidePot[];
  readonly reachedShowdown: boolean;
  readonly lastAwards: readonly ShowdownPotAward[];
  readonly lastSummary: LocalizedText | null;
  readonly seed: number | null;
  readonly baseSeed: number | null;
}

export interface HoldemView extends BaseView {
  readonly handNumber: number;
  readonly totalHands: number;
  readonly smallBlind: number;
  readonly bigBlind: number;
  readonly dealer: number;
  readonly smallBlindSeat: number;
  readonly bigBlindSeat: number;
  readonly community: readonly Card[];
  readonly chips: readonly number[];
  readonly streetBets: readonly number[];
  readonly totalBets: readonly number[];
  readonly folded: readonly boolean[];
  readonly allIn: readonly boolean[];
  readonly currentBet: number;
  readonly minRaise: number;
  readonly toCall: number;
  readonly pot: number;
  readonly sidePots: readonly SidePot[];
  readonly reachedShowdown: boolean;
  /** Non-null only for non-folded players after a hand reaches showdown, plus the viewer's own hand. */
  readonly showdownHands: readonly (readonly Card[] | null)[];
  readonly showdownEvaluations: readonly (EvaluatedPokerHand | null)[];
  readonly lastAwards: readonly ShowdownPotAward[];
  readonly lastSummary: LocalizedText | null;
}

const CATEGORY_NAMES: Record<HandCategory, LocalizedText> = {
  0: { en: 'High Card', fa: 'کارت بالا' },
  1: { en: 'One Pair', fa: 'یک جفت' },
  2: { en: 'Two Pair', fa: 'دو جفت' },
  3: { en: 'Three of a Kind', fa: 'سه کارت هم‌رتبه' },
  4: { en: 'Straight', fa: 'ردیف (استریت)' },
  5: { en: 'Flush', fa: 'هم‌خال (فلاش)' },
  6: { en: 'Full House', fa: 'فول هاوس' },
  7: { en: 'Four of a Kind', fa: 'چهار کارت (کاره)' },
  8: { en: 'Straight Flush', fa: 'ردیف هم‌خال (استریت فلاش)' },
};

/**
 * Evaluate exactly 5 cards into a canonical poker hand ranking.
 */
export function evaluateHoldemFive(cards: readonly Card[]): EvaluatedPokerHand {
  if (cards.length !== 5) {
    throw new Error(`evaluateHoldemFive requires 5 cards, got ${cards.length}`);
  }
  const sorted = [...cards].sort((a, b) => b.value - a.value);
  const values = sorted.map((c) => c.value);
  const isFlush = sorted.every((c) => c.suit === sorted[0]!.suit);

  // Check Straight (including A-2-3-4-5 wheel where values are [14, 5, 4, 3, 2])
  let isStraight = false;
  let straightHigh = 0;
  const uniqueValues = new Set(values);
  if (uniqueValues.size === 5) {
    if (values[0]! - values[4]! === 4) {
      isStraight = true;
      straightHigh = values[0]!;
    } else if (
      values[0] === 14 &&
      values[1] === 5 &&
      values[2] === 4 &&
      values[3] === 3 &&
      values[4] === 2
    ) {
      isStraight = true;
      straightHigh = 5;
    }
  }

  if (isFlush && isStraight) {
    const isRoyal = straightHigh === 14;
    return {
      category: 8,
      categoryName: isRoyal
        ? { en: 'Royal Flush', fa: 'رویال فلاش' }
        : CATEGORY_NAMES[8],
      rankVector: [8, straightHigh],
      bestFive: sorted,
    };
  }

  // Group counts by rank value
  const counts = new Map<number, number>();
  for (const v of values) {
    counts.set(v, (counts.get(v) ?? 0) + 1);
  }
  // Sort groups by (count desc, value desc)
  const groups = [...counts.entries()].sort((a, b) => (b[1] !== a[1] ? b[1] - a[1] : b[0] - a[0]));

  if (groups[0]![1] === 4) {
    return {
      category: 7,
      categoryName: CATEGORY_NAMES[7],
      rankVector: [7, groups[0]![0], groups[1]![0]],
      bestFive: sorted,
    };
  }

  if (groups[0]![1] === 3 && groups[1]![1] === 2) {
    return {
      category: 6,
      categoryName: CATEGORY_NAMES[6],
      rankVector: [6, groups[0]![0], groups[1]![0]],
      bestFive: sorted,
    };
  }

  if (isFlush) {
    return {
      category: 5,
      categoryName: CATEGORY_NAMES[5],
      rankVector: [5, ...values],
      bestFive: sorted,
    };
  }

  if (isStraight) {
    return {
      category: 4,
      categoryName: CATEGORY_NAMES[4],
      rankVector: [4, straightHigh],
      bestFive: sorted,
    };
  }

  if (groups[0]![1] === 3) {
    return {
      category: 3,
      categoryName: CATEGORY_NAMES[3],
      rankVector: [3, groups[0]![0], groups[1]![0], groups[2]![0]],
      bestFive: sorted,
    };
  }

  if (groups[0]![1] === 2 && groups[1]![1] === 2) {
    return {
      category: 2,
      categoryName: CATEGORY_NAMES[2],
      rankVector: [2, groups[0]![0], groups[1]![0], groups[2]![0]],
      bestFive: sorted,
    };
  }

  if (groups[0]![1] === 2) {
    return {
      category: 1,
      categoryName: CATEGORY_NAMES[1],
      rankVector: [1, groups[0]![0], groups[1]![0], groups[2]![0], groups[3]![0]],
      bestFive: sorted,
    };
  }

  return {
    category: 0,
    categoryName: CATEGORY_NAMES[0],
    rankVector: [0, ...values],
    bestFive: sorted,
  };
}

/**
 * Compare two evaluated poker hands: returns > 0 if `a > b`, < 0 if `a < b`, 0 if tied.
 */
export function compareHoldemHands(a: EvaluatedPokerHand, b: EvaluatedPokerHand): number {
  const len = Math.max(a.rankVector.length, b.rankVector.length);
  for (let i = 0; i < len; i += 1) {
    const va = a.rankVector[i] ?? 0;
    const vb = b.rankVector[i] ?? 0;
    if (va !== vb) return va - vb;
  }
  return 0;
}

/**
 * Evaluate the best 5-card poker hand from 5 to 7 cards (e.g. 2 hole + 5 community).
 */
export function evaluateHoldemSeven(cards: readonly Card[]): EvaluatedPokerHand {
  if (cards.length < 5) {
    throw new Error(`evaluateHoldemSeven requires at least 5 cards, got ${cards.length}`);
  }
  if (cards.length === 5) return evaluateHoldemFive(cards);

  let best: EvaluatedPokerHand | null = null;
  const n = cards.length;
  for (let a = 0; a < n - 4; a += 1) {
    for (let b = a + 1; b < n - 3; b += 1) {
      for (let c = b + 1; c < n - 2; c += 1) {
        for (let d = c + 1; d < n - 1; d += 1) {
          for (let e = d + 1; e < n; e += 1) {
            const candidate = evaluateHoldemFive([
              cards[a]!,
              cards[b]!,
              cards[c]!,
              cards[d]!,
              cards[e]!,
            ]);
            if (!best || compareHoldemHands(candidate, best) > 0) {
              best = candidate;
            }
          }
        }
      }
    }
  }
  return best!;
}

/**
 * Compute main pot and side pots from total per-seat contributions and folded flags.
 */
export function computeSidePots(
  totalBets: readonly number[],
  folded: readonly boolean[],
): SidePot[] {
  const levels = [...new Set(totalBets.filter((b) => b > 0))].sort((a, b) => a - b);
  const pots: SidePot[] = [];
  let prevLevel = 0;

  for (const level of levels) {
    const delta = level - prevLevel;
    if (delta <= 0) continue;
    let sliceAmount = 0;
    const eligible: number[] = [];
    for (let s = 0; s < totalBets.length; s += 1) {
      const contrib = Math.max(0, Math.min(totalBets[s]!, level) - prevLevel);
      sliceAmount += contrib;
      if (!folded[s] && totalBets[s]! >= level) {
        eligible.push(s);
      }
    }
    if (sliceAmount > 0) {
      // Merge with previous pot if the exact same set of non-folded seats is eligible
      const prevPot = pots[pots.length - 1];
      if (
        prevPot &&
        prevPot.eligibleSeats.length === eligible.length &&
        prevPot.eligibleSeats.every((seat, idx) => seat === eligible[idx])
      ) {
        pots[pots.length - 1] = {
          amount: prevPot.amount + sliceAmount,
          eligibleSeats: prevPot.eligibleSeats,
        };
      } else {
        pots.push({ amount: sliceAmount, eligibleSeats: eligible });
      }
    }
    prevLevel = level;
  }
  return pots;
}

/**
 * Distribute a pot amount among tied `winners`, awarding any odd chips one by one
 * clockwise starting immediately to the left of `dealer`.
 */
export function distributePotWithOddChips(
  amount: number,
  winners: readonly number[],
  dealer: number,
  playerCount: number,
): Map<number, number> {
  const payouts = new Map<number, number>();
  if (winners.length === 0 || amount <= 0) return payouts;
  const share = Math.floor(amount / winners.length);
  let remainder = amount % winners.length;
  for (const w of winners) {
    payouts.set(w, share);
  }
  if (remainder > 0) {
    const winnerSet = new Set(winners);
    for (let offset = 1; offset <= playerCount && remainder > 0; offset += 1) {
      const seat = (dealer + offset) % playerCount;
      if (winnerSet.has(seat)) {
        payouts.set(seat, (payouts.get(seat) ?? 0) + 1);
        remainder -= 1;
      }
    }
  }
  return payouts;
}

function nextActiveWithChips(from: number, chips: readonly number[]): number {
  const n = chips.length;
  for (let offset = 1; offset <= n; offset += 1) {
    const s = (from + offset) % n;
    if (chips[s]! > 0) return s;
  }
  return from;
}

function nextCanBetSeat(
  from: number,
  folded: readonly boolean[],
  allIn: readonly boolean[],
  busted: readonly boolean[],
): number | null {
  const n = folded.length;
  for (let offset = 1; offset <= n; offset += 1) {
    const s = (from + offset) % n;
    if (!folded[s] && !allIn[s] && !busted[s]) return s;
  }
  return null;
}

function isBettingStreetComplete(state: HoldemState): boolean {
  const activeSeats = state.players
    .map((_, s) => s)
    .filter((s) => !state.folded[s] && !state.busted[s]);
  if (activeSeats.length <= 1) return true;

  for (const s of activeSeats) {
    if (state.allIn[s]) continue;
    if (!state.actedInStreet[s]) return false;
    if (state.streetBets[s]! < state.currentBet) return false;
  }
  return true;
}

function startHand(
  players: readonly PlayerSpec[],
  chips: readonly number[],
  dealer: number,
  handNumber: number,
  totalHands: number,
  smallBlind: number,
  bigBlind: number,
  baseSeed: number | null,
  explicitDeck?: readonly Card[],
  version = 1,
): HoldemState {
  const n = players.length;
  const roundSeed = deriveRoundSeed(baseSeed, handNumber * 37);
  const deck = buildDeck(roundSeed, explicitDeck);

  const busted = chips.map((c) => c <= 0);
  const activeSeatIndices = chips.map((c, idx) => (c > 0 ? idx : -1)).filter((idx) => idx >= 0);

  const hands: Card[][] = players.map((_, s) => (busted[s] ? [] : sortHand([deck.shift()!, deck.shift()!])));

  const sbSeat =
    activeSeatIndices.length === 2
      ? dealer
      : nextActiveWithChips(dealer, chips);
  const bbSeat = nextActiveWithChips(sbSeat, chips);

  const nextChips = [...chips];
  const streetBets = new Array<number>(n).fill(0);
  const totalBets = new Array<number>(n).fill(0);
  const folded = busted.slice();
  const allIn = new Array<boolean>(n).fill(false);
  const actedInStreet = new Array<boolean>(n).fill(false);

  const sbAmount = Math.min(smallBlind, nextChips[sbSeat]!);
  nextChips[sbSeat]! -= sbAmount;
  streetBets[sbSeat] = sbAmount;
  totalBets[sbSeat] = sbAmount;
  if (nextChips[sbSeat] === 0) allIn[sbSeat] = true;

  const bbAmount = Math.min(bigBlind, nextChips[bbSeat]!);
  nextChips[bbSeat]! -= bbAmount;
  streetBets[bbSeat] = bbAmount;
  totalBets[bbSeat] = bbAmount;
  if (nextChips[bbSeat] === 0) allIn[bbSeat] = true;

  const currentBet = Math.max(sbAmount, bbAmount);
  const pot = sbAmount + bbAmount;
  const sidePots = computeSidePots(totalBets, folded);

  const firstTurn =
    activeSeatIndices.length === 2
      ? (!allIn[sbSeat] ? sbSeat : !allIn[bbSeat] ? bbSeat : null)
      : nextCanBetSeat(bbSeat, folded, allIn, busted);

  const initial: HoldemState = {
    version,
    phase: 'preflop',
    players,
    handNumber,
    totalHands,
    smallBlind,
    bigBlind,
    dealer,
    smallBlindSeat: sbSeat,
    bigBlindSeat: bbSeat,
    turn: firstTurn,
    deck,
    hands,
    community: [],
    chips: nextChips,
    streetBets,
    totalBets,
    folded,
    allIn,
    busted,
    actedInStreet,
    currentBet,
    minRaise: bigBlind,
    pot,
    sidePots,
    reachedShowdown: false,
    lastAwards: [],
    lastSummary: null,
    seed: baseSeed,
    baseSeed,
  };

  if (firstTurn === null || isBettingStreetComplete(initial)) {
    return advanceStreetOrShowdown(initial);
  }
  return initial;
}

function finishHandByFold(state: HoldemState, winnerSeat: number): HoldemState {
  const nextChips = [...state.chips];
  nextChips[winnerSeat]! += state.pot;
  const nextBusted = nextChips.map((c) => c <= 0);
  const playersWithChips = nextChips.filter((c) => c > 0).length;
  const isMatchOver = playersWithChips <= 1 || state.handNumber >= state.totalHands;
  const winnerName = state.players[winnerSeat]?.name ?? `P${winnerSeat + 1}`;

  return {
    ...state,
    phase: isMatchOver ? 'matchOver' : 'roundOver',
    turn: null,
    chips: nextChips,
    busted: nextBusted,
    sidePots: [{ amount: state.pot, eligibleSeats: [winnerSeat] }],
    reachedShowdown: false,
    lastAwards: [{ potIndex: 0, amount: state.pot, winners: [winnerSeat] }],
    lastSummary: {
      en: `${winnerName} wins ${state.pot} chips (all opponents folded).`,
      fa: `${winnerName} با فولد حریفان ${state.pot} ژتون برد.`,
    },
  };
}

function settleShowdown(state: HoldemState): HoldemState {
  const deck = [...state.deck];
  const community = [...state.community];
  while (community.length < 5 && deck.length > 0) {
    community.push(deck.shift()!);
  }

  const evaluations = state.players.map((_, s) => {
    if (state.folded[s] || state.busted[s]) return null;
    const seven = [...state.hands[s]!, ...community];
    return seven.length >= 5 ? evaluateHoldemSeven(seven) : null;
  });

  const sidePots = computeSidePots(state.totalBets, state.folded);
  const nextChips = [...state.chips];
  const awards: ShowdownPotAward[] = [];

  for (let idx = 0; idx < sidePots.length; idx += 1) {
    const sp = sidePots[idx]!;
    const candidates = sp.eligibleSeats.filter((s) => evaluations[s] !== null);
    if (candidates.length === 0) continue;
    let bestEval = evaluations[candidates[0]!]!;
    let winners = [candidates[0]!];
    for (let i = 1; i < candidates.length; i += 1) {
      const seat = candidates[i]!;
      const ev = evaluations[seat]!;
      const cmp = compareHoldemHands(ev, bestEval);
      if (cmp > 0) {
        bestEval = ev;
        winners = [seat];
      } else if (cmp === 0) {
        winners.push(seat);
      }
    }
    const dist = distributePotWithOddChips(sp.amount, winners, state.dealer, state.players.length);
    for (const [seat, amount] of dist.entries()) {
      nextChips[seat]! += amount;
    }
    awards.push({ potIndex: idx, amount: sp.amount, winners });
  }

  const nextBusted = nextChips.map((c) => c <= 0);
  const playersWithChips = nextChips.filter((c) => c > 0).length;
  const isMatchOver = playersWithChips <= 1 || state.handNumber >= state.totalHands;

  const mainAward = awards[0];
  const mainWinners = mainAward?.winners ?? [0];
  const winnerNames = mainWinners.map((w) => state.players[w]?.name ?? `P${w + 1}`).join(', ');
  const winningHand = evaluations[mainWinners[0]!]?.categoryName ?? { en: 'Best Hand', fa: 'بهترین دست' };

  return {
    ...state,
    phase: isMatchOver ? 'matchOver' : 'roundOver',
    turn: null,
    deck,
    community,
    chips: nextChips,
    busted: nextBusted,
    sidePots,
    reachedShowdown: true,
    lastAwards: awards,
    lastSummary: {
      en: `Showdown: ${winnerNames} won with ${winningHand.en} (${state.pot} chips).`,
      fa: `شوداون: ${winnerNames} با ${winningHand.fa} برنده ${state.pot} ژتون شد.`,
    },
  };
}

function advanceStreetOrShowdown(state: HoldemState): HoldemState {
  const nonFolded = state.players
    .map((_, s) => s)
    .filter((s) => !state.folded[s] && !state.busted[s]);
  if (nonFolded.length === 1) {
    return finishHandByFold(state, nonFolded[0]!);
  }

  const canStillBet = nonFolded.filter((s) => !state.allIn[s]);
  // If fewer than 2 players can still make betting decisions, run out community cards to showdown
  if (canStillBet.length < 2 || state.phase === 'river') {
    return settleShowdown(state);
  }

  const deck = [...state.deck];
  const community = [...state.community];
  let nextPhase: HoldemPhase = 'flop';
  if (state.phase === 'preflop') {
    nextPhase = 'flop';
    for (let i = 0; i < 3 && deck.length > 0; i += 1) community.push(deck.shift()!);
  } else if (state.phase === 'flop') {
    nextPhase = 'turn';
    if (deck.length > 0) community.push(deck.shift()!);
  } else {
    nextPhase = 'river';
    if (deck.length > 0) community.push(deck.shift()!);
  }

  const n = state.players.length;
  const firstTurn = nextCanBetSeat(state.dealer, state.folded, state.allIn, state.busted);
  const nextState: HoldemState = {
    ...state,
    phase: nextPhase,
    turn: firstTurn,
    deck,
    community,
    streetBets: new Array<number>(n).fill(0),
    actedInStreet: new Array<boolean>(n).fill(false),
    currentBet: 0,
    minRaise: state.bigBlind,
  };

  if (firstTurn === null) {
    return settleShowdown(nextState);
  }
  return nextState;
}

const meta: GameMeta = {
  id: 'texas-holdem',
  name: { en: "Texas Hold'em Poker", fa: 'پوکر تگزاس هولدم' },
  tagline: {
    en: 'Two hole cards, five community cards, side pots & full 7-card hand evaluation.',
    fa: 'دو کارت خصوصی، پنج کارت زمین، پات‌های فرعی و ارزیابی کامل دست ۷ کارتی.',
  },
  description: {
    en: "No-Limit Texas Hold'em tournament table played with non-redeemable skill chips. Navigate pre-flop, flop, turn, and river streets with authentic side-pot math and five-of-seven hand rankings.",
    fa: 'میز تورنمنت تگزاس هولدم با ژتون‌های مهارتی غیرنقدی. مراحل پری‌فلاپ، فلاپ، ترن و ریور را با محاسبه دقیق پات فرعی و رتبه‌بندی استاندارد ۵ از ۷ تجربه کنید.',
  },
  rules: {
    en: [
      'Each player receives 2 private hole cards; Small Blind and Big Blind are posted automatically.',
      'Four betting rounds: Pre-Flop, Flop (3 community cards), Turn (4th card), and River (5th card).',
      'On your turn you may Fold, Check (when no bet faces you), Call, Bet/Raise, or go All-In.',
      'At showdown, the best 5-card poker hand out of each player’s 7 available cards wins the main and side pots.',
      'Folded hands and uncalled winners keep their hole cards private.',
    ],
    fa: [
      'هر بازیکن ۲ کارت خصوصی می‌گیرد و اسمال‌بلایند و بیگ‌بلایند به صورت خودکار گذاشته می‌شوند.',
      'چهار دور شرط‌بندی: پری‌فلاپ، فلاپ (۳ کارت زمین)، ترن (کارت چهارم) و ریور (کارت پنجم).',
      'در نوبت خود می‌توانید فولد، چک، کال، بت/ریز یا آل‌این انجام دهید.',
      'در شوداون، بهترین ترکیب ۵ کارتی از میان ۷ کارت هر بازیکن برنده پات اصلی و پات‌های فرعی می‌شود.',
      'کارت‌های خصوصی بازیکنان فولدشده هرگز فاش نمی‌شوند.',
    ],
  },
  minPlayers: 2,
  maxPlayers: 4,
  teamPlay: false,
  offline: true,
  online: true,
  difficulty: 2,
  accent: '#d4a94f',
  minutes: 10,
  order: 41,
};

export const texasHoldemGame: GameDefinition<HoldemState, HoldemView> = {
  meta,

  create(options: CreateOptions): HoldemState {
    const { players } = options;
    if (players.length < 2 || players.length > 4) {
      throw new Error('Texas Holdem requires 2 to 4 players');
    }
    const startingChips = Number(options.options?.startingChips ?? 1000);
    const smallBlind = Number(options.options?.smallBlind ?? 10);
    const bigBlind = Number(options.options?.bigBlind ?? 20);
    const totalHands = Number(options.targetScore ?? options.options?.totalHands ?? 5);
    const baseSeed = typeof options.seed === 'number' ? options.seed : null;
    const chips = players.map(() => startingChips);

    return startHand(
      players,
      chips,
      0,
      1,
      totalHands,
      smallBlind,
      bigBlind,
      baseSeed,
      options.deck,
      1,
    );
  },

  legalActions(state: HoldemState, seat: number): readonly GameAction[] {
    if (seat < 0 || seat >= state.players.length) return [];
    if (state.phase === 'matchOver') return [];
    if (state.phase === 'roundOver') {
      return [{ type: 'nextRound' }];
    }
    if (state.turn !== seat || state.folded[seat] || state.allIn[seat] || state.busted[seat]) {
      return [];
    }

    const myChips = state.chips[seat]!;
    const myStreetBet = state.streetBets[seat]!;
    const toCall = Math.max(0, state.currentBet - myStreetBet);
    const actions: GameAction[] = [];

    if (toCall === 0) {
      actions.push({ type: 'check' });
      if (myChips > 0) {
        const minBet = Math.min(myChips, state.bigBlind);
        if (state.currentBet === 0) {
          actions.push({ type: 'bet', amount: minBet });
          const halfPot = Math.min(myChips, Math.max(minBet, Math.floor(state.pot / 2)));
          if (halfPot > minBet && halfPot < myChips) {
            actions.push({ type: 'bet', amount: halfPot });
          }
        } else {
          const raiseAdd = Math.min(myChips, state.minRaise);
          actions.push({ type: 'raise', amount: myStreetBet + raiseAdd });
        }
        actions.push({ type: 'allIn' });
      }
    } else {
      actions.push({ type: 'fold' });
      actions.push({ type: 'call' });
      const othersCanAct = state.players.some(
        (_, s) => s !== seat && !state.folded[s] && !state.busted[s] && !state.allIn[s],
      );
      if (myChips > toCall && othersCanAct) {
        const minRaiseTotal = state.currentBet + state.minRaise;
        const maxTotal = myStreetBet + myChips;
        if (maxTotal >= minRaiseTotal) {
          actions.push({ type: 'raise', amount: minRaiseTotal });
          const potRaise = Math.min(maxTotal, minRaiseTotal + state.pot);
          if (potRaise > minRaiseTotal && potRaise < maxTotal) {
            actions.push({ type: 'raise', amount: potRaise });
          }
        }
        actions.push({ type: 'allIn' });
      }
    }

    return actions;
  },

  act(state: HoldemState, seat: number, action: GameAction): ApplyResult<HoldemState> {
    if (seat < 0 || seat >= state.players.length) {
      return fail('INVALID_SEAT', 'Invalid seat index');
    }
    if (state.phase === 'matchOver') {
      return fail('GAME_OVER', 'Match is already over');
    }

    if (action.type === 'nextRound') {
      if (state.phase !== 'roundOver') {
        return fail('WRONG_PHASE', 'Hand is still in progress');
      }
      const nextDealer = nextActiveWithChips(state.dealer, state.chips);
      return ok(
        startHand(
          state.players,
          state.chips,
          nextDealer,
          state.handNumber + 1,
          state.totalHands,
          state.smallBlind,
          state.bigBlind,
          state.baseSeed,
          undefined,
          state.version + 1,
        ),
        [{ type: 'handStarted', handNumber: state.handNumber + 1 }],
      );
    }

    if (
      state.phase !== 'preflop' &&
      state.phase !== 'flop' &&
      state.phase !== 'turn' &&
      state.phase !== 'river'
    ) {
      return fail('WRONG_PHASE', `Cannot perform ${action.type} during ${state.phase}`);
    }

    if (state.turn !== seat) {
      return fail('NOT_YOUR_TURN', 'It is not your turn to act');
    }

    const myChips = state.chips[seat]!;
    const myStreetBet = state.streetBets[seat]!;
    const toCall = Math.max(0, state.currentBet - myStreetBet);

    const nextChips = [...state.chips];
    const nextStreetBets = [...state.streetBets];
    const nextTotalBets = [...state.totalBets];
    const nextFolded = [...state.folded];
    const nextAllIn = [...state.allIn];
    let nextActed = [...state.actedInStreet];
    let nextCurrentBet = state.currentBet;
    let nextMinRaise = state.minRaise;
    let nextPot = state.pot;

    if (action.type === 'fold') {
      nextFolded[seat] = true;
      nextActed[seat] = true;
    } else if (action.type === 'check') {
      if (toCall > 0) {
        return fail('ILLEGAL_MOVE', 'Cannot check when facing a bet');
      }
      nextActed[seat] = true;
    } else if (action.type === 'call') {
      if (toCall === 0) {
        return fail('ILLEGAL_MOVE', 'Nothing to call; use check instead');
      }
      const paid = Math.min(myChips, toCall);
      nextChips[seat]! -= paid;
      nextStreetBets[seat]! += paid;
      nextTotalBets[seat]! += paid;
      nextPot += paid;
      if (nextChips[seat] === 0) nextAllIn[seat] = true;
      nextActed[seat] = true;
    } else if (action.type === 'bet') {
      if (state.currentBet > 0) {
        return fail('ILLEGAL_MOVE', 'A bet is already open; use raise instead');
      }
      const rawAmount = Number(action.amount);
      if (!Number.isInteger(rawAmount) || rawAmount <= 0 || rawAmount > myChips) {
        return fail('ILLEGAL_MOVE', 'Invalid bet amount');
      }
      const minBet = Math.min(myChips, state.bigBlind);
      if (rawAmount < minBet) {
        return fail('ILLEGAL_MOVE', `Minimum bet is ${minBet}`);
      }
      nextChips[seat]! -= rawAmount;
      nextStreetBets[seat]! += rawAmount;
      nextTotalBets[seat]! += rawAmount;
      nextPot += rawAmount;
      nextCurrentBet = nextStreetBets[seat]!;
      nextMinRaise = Math.max(state.bigBlind, rawAmount);
      if (nextChips[seat] === 0) nextAllIn[seat] = true;
      nextActed = state.players.map((_, s) => s === seat);
    } else if (action.type === 'raise') {
      const targetTotal = Number(action.amount);
      const maxTotal = myStreetBet + myChips;
      const minRaiseTotal = Math.min(maxTotal, state.currentBet + state.minRaise);
      if (
        !Number.isInteger(targetTotal) ||
        targetTotal <= state.currentBet ||
        targetTotal < minRaiseTotal ||
        targetTotal > maxTotal
      ) {
        return fail('ILLEGAL_MOVE', 'Invalid raise total');
      }
      const added = targetTotal - myStreetBet;
      const raiseSize = targetTotal - state.currentBet;
      nextChips[seat]! -= added;
      nextStreetBets[seat] = targetTotal;
      nextTotalBets[seat]! += added;
      nextPot += added;
      if (raiseSize >= state.minRaise) {
        nextMinRaise = raiseSize;
      }
      nextCurrentBet = targetTotal;
      if (nextChips[seat] === 0) nextAllIn[seat] = true;
      nextActed = state.players.map((_, s) => s === seat);
    } else if (action.type === 'allIn') {
      if (myChips <= 0) {
        return fail('ILLEGAL_MOVE', 'No chips remaining to go all-in');
      }
      const added = myChips;
      const newStreetTotal = myStreetBet + added;
      nextChips[seat] = 0;
      nextStreetBets[seat] = newStreetTotal;
      nextTotalBets[seat]! += added;
      nextPot += added;
      nextAllIn[seat] = true;
      if (newStreetTotal > state.currentBet) {
        const raiseSize = newStreetTotal - state.currentBet;
        if (raiseSize >= state.minRaise) {
          nextMinRaise = raiseSize;
        }
        nextCurrentBet = newStreetTotal;
        nextActed = state.players.map((_, s) => s === seat);
      } else {
        nextActed[seat] = true;
      }
    } else {
      return fail('UNKNOWN_ACTION', `Unsupported action ${action.type}`);
    }

    const updated: HoldemState = {
      ...state,
      version: state.version + 1,
      chips: nextChips,
      streetBets: nextStreetBets,
      totalBets: nextTotalBets,
      folded: nextFolded,
      allIn: nextAllIn,
      actedInStreet: nextActed,
      currentBet: nextCurrentBet,
      minRaise: nextMinRaise,
      pot: nextPot,
      sidePots: computeSidePots(nextTotalBets, nextFolded),
      turn: nextCanBetSeat(seat, nextFolded, nextAllIn, state.busted),
    };

    const nonFolded = updated.players
      .map((_, s) => s)
      .filter((s) => !updated.folded[s] && !updated.busted[s]);
    if (nonFolded.length <= 1 || isBettingStreetComplete(updated)) {
      return ok(advanceStreetOrShowdown(updated), [{ type: action.type, seat }]);
    }

    return ok(updated, [{ type: action.type, seat }]);
  },

  view(state: HoldemState, seat: number): HoldemView {
    const legal = this.legalActions(state, seat);
    const myStreetBet = seat >= 0 && seat < state.players.length ? state.streetBets[seat]! : 0;
    const toCall = Math.max(0, state.currentBet - myStreetBet);

    const seats: SeatView[] = state.players.map((p, s) => {
      const badgeParts: string[] = [`${state.chips[s]} chips`];
      const badgePartsFa: string[] = [`${state.chips[s]} ژتون`];
      if (s === state.dealer) {
        badgeParts.push('D');
        badgePartsFa.push('دیلر');
      }
      if (state.folded[s]) {
        badgeParts.push('Folded');
        badgePartsFa.push('فولد');
      } else if (state.allIn[s]) {
        badgeParts.push('All-In');
        badgePartsFa.push('آل‌این');
      } else if (state.streetBets[s]! > 0) {
        badgeParts.push(`Bet ${state.streetBets[s]}`);
        badgePartsFa.push(`شرط ${state.streetBets[s]}`);
      }
      return {
        seat: s,
        name: p.name,
        isBot: p.isBot,
        handCount: state.folded[s] || state.busted[s] ? 0 : state.hands[s]!.length,
        active: state.turn === s && state.phase !== 'roundOver' && state.phase !== 'matchOver',
        label: {
          en: badgeParts.join(' · '),
          fa: badgePartsFa.join(' · '),
        },
      };
    });

    const showdownHands: (readonly Card[] | null)[] = state.players.map((_, s) => {
      if (s === seat && !state.busted[s]) return state.hands[s]!;
      if (
        (state.phase === 'roundOver' || state.phase === 'matchOver') &&
        state.reachedShowdown &&
        !state.folded[s] &&
        !state.busted[s]
      ) {
        return state.hands[s]!;
      }
      return null;
    });

    const showdownEvaluations: (EvaluatedPokerHand | null)[] = state.players.map((_, s) => {
      const visibleHole = showdownHands[s];
      if (!visibleHole || visibleHole.length === 0) return null;
      const available = [...visibleHole, ...state.community];
      return available.length >= 5 ? evaluateHoldemSeven(available) : null;
    });

    let status: LocalizedText;
    if (state.phase === 'roundOver' || state.phase === 'matchOver') {
      status = state.lastSummary ?? {
        en: 'Hand complete.',
        fa: 'دست به پایان رسید.',
      };
    } else {
      const activeName = state.turn !== null ? state.players[state.turn]?.name ?? '' : '';
      status = {
        en: `Hand ${state.handNumber}/${state.totalHands} · ${state.phase.toUpperCase()} · Pot ${state.pot} · ${activeName}'s turn`,
        fa: `دست ${state.handNumber}/${state.totalHands} · مرحله ${state.phase.toUpperCase()} · پات ${state.pot} · نوبت ${activeName}`,
      };
    }

    return {
      gameId: 'texas-holdem',
      version: state.version,
      you: seat,
      turn: state.turn,
      phase: state.phase,
      seats,
      hand: seat >= 0 && seat < state.players.length ? state.hands[seat]! : [],
      legal,
      status,
      outcome: this.outcome(state),
      scores: state.chips,
      scoresBySeat: state.chips,
      canAct: legal.length > 0 && (state.phase === 'roundOver' || state.turn === seat),
      handNumber: state.handNumber,
      totalHands: state.totalHands,
      smallBlind: state.smallBlind,
      bigBlind: state.bigBlind,
      dealer: state.dealer,
      smallBlindSeat: state.smallBlindSeat,
      bigBlindSeat: state.bigBlindSeat,
      community: state.community,
      chips: state.chips,
      streetBets: state.streetBets,
      totalBets: state.totalBets,
      folded: state.folded,
      allIn: state.allIn,
      currentBet: state.currentBet,
      minRaise: state.minRaise,
      toCall,
      pot: state.pot,
      sidePots: state.sidePots,
      reachedShowdown: state.reachedShowdown,
      showdownHands,
      showdownEvaluations,
      lastAwards: state.lastAwards,
      lastSummary: state.lastSummary,
    };
  },

  outcome(state: HoldemState): Outcome | null {
    if (state.phase !== 'matchOver') return null;
    const maxChips = Math.max(...state.chips);
    const winners = state.chips
      .map((c, idx) => (c === maxChips ? idx : -1))
      .filter((idx) => idx >= 0);
    const names = winners.map((w) => state.players[w]?.name ?? `P${w + 1}`).join(', ');
    return {
      winners,
      byTeam: false,
      scores: state.chips,
      summary: {
        en: `${names} won the Texas Hold'em table with ${maxChips} chips!`,
        fa: `${names} با ${maxChips} ژتون قهرمان میز تگزاس هولدم شد!`,
      },
    };
  },

  ai(state: HoldemState, seat: number, difficulty: Difficulty, rng: () => number): GameAction | null {
    const view = this.view(state, seat);
    if (view.legal.length === 0) return null;
    if (view.phase === 'roundOver') return { type: 'nextRound' };

    const checkAct = view.legal.find((a) => a.type === 'check');
    const callAct = view.legal.find((a) => a.type === 'call');
    const foldAct = view.legal.find((a) => a.type === 'fold');
    const raiseActs = view.legal.filter((a) => a.type === 'bet' || a.type === 'raise');
    const allInAct = view.legal.find((a) => a.type === 'allIn');

    // Compute hand strength strictly from view.hand and view.community
    const hole = view.hand;
    let strength = 0.4;
    if (hole.length === 2) {
      const high = Math.max(hole[0]!.value, hole[1]!.value);
      const low = Math.min(hole[0]!.value, hole[1]!.value);
      const isPair = hole[0]!.value === hole[1]!.value;
      const isSuited = hole[0]!.suit === hole[1]!.suit;
      strength = (high + low) / 28;
      if (isPair) strength = Math.min(1, 0.65 + high / 40);
      else if (isSuited) strength = Math.min(1, strength + 0.08);
    }

    const available = [...hole, ...view.community];
    if (available.length >= 5) {
      const evalHand = evaluateHoldemSeven(available);
      strength = Math.min(1, 0.35 + evalHand.category * 0.12 + (evalHand.rankVector[1] ?? 7) / 100);
    }

    if (difficulty === 'easy') {
      if (checkAct) return checkAct;
      if (callAct && rng() < 0.75) return callAct;
      return callAct ?? foldAct ?? view.legal[0]!;
    }

    if (strength >= 0.72 && raiseActs.length > 0 && rng() < (difficulty === 'hard' ? 0.7 : 0.5)) {
      return raiseActs[0]!;
    }
    if (strength >= 0.88 && allInAct && rng() < 0.25) {
      return allInAct;
    }
    if (checkAct) return checkAct;

    // Facing a bet: compare call cost to pot odds
    const potOdds = view.toCall / Math.max(1, view.pot + view.toCall);
    if (callAct && (strength >= potOdds || view.toCall <= view.bigBlind * 2)) {
      return callAct;
    }
    return foldAct ?? callAct ?? view.legal[0]!;
  },

  serialize(state: HoldemState): unknown {
    return clone(state);
  },

  deserialize(data: unknown): HoldemState {
    return clone(data as HoldemState);
  },
};
