/**
 * Pinochle — authentic 48-card Pinochle (`9, 10, J, Q, K, A` × 2 copies per suit)
 * for 2–4 players with Auction Bidding, Trump Declaration, Class A/B/C Melds,
 * Duplicate-Card Trick Resolution, and Multi-Round Contract Scoring.
 *
 * Rules:
 *  1. **48-Card Pinochle Deck (`createUnshuffledPinochleDeck48`, `buildPinochleDeck48`):**
 *     - Two copies of each rank `9, J, Q, K, 10, A` in all four suits (`spades`,
 *       `hearts`, `diamonds`, `clubs`) = `6 × 4 × 2 = 48` cards.
 *     - Copy 1 uses standard ID `<suitCode>_<rank>` (e.g. `s_A`, `d_J`).
 *     - Copy 2 uses distinct physical ID `<suitCode>_<rank>_2` (e.g. `s_A_2`, `d_J_2`).
 *  2. **Dealing & Remaining Cards:**
 *     - 2 players: 12 cards dealt to each player (`24` cards), `24` cards in `stock`
 *       (after each trick while stock remains, trick winner draws first and loser second).
 *     - 3 players: 15 cards dealt to each player (`45` cards), `3` cards in `stock` (widow).
 *     - 4 players: 12 cards dealt to each player (`48` cards), `0` cards in `stock`.
 *  3. **Bidding (`phase: 'bidding'`) & Trump Declaration (`phase: 'declaringTrump'`):**
 *     - Minimum opening bid is `200`, in multiples of `10` up to `500` (`contractBid` or `pass`).
 *     - High bidder (`bidWinner`) declares the trump suit (`declareTrump`), or if the
 *       first `N - 1` players pass, dealer is forced to take the contract at `200`.
 *  4. **Meld Scoring (`scorePinochleMelds`):**
 *     - **Class A (Marriages & Runs):**
 *         • Trump Run (`A-10-K-Q-J` of trump): `150` (`1500` for Double Run; `+40` for
 *           extra Royal Marriage or `+20` for extra K or Q of trump).
 *         • Royal Marriage (`K+Q` of trump): `40` each (`80` for Double Royal Marriage).
 *         • Common Marriage (`K+Q` of non-trump suit): `20` each (`40` for Double).
 *         • Dix (`9` of trump): `10` each (`20` for both copies).
 *     - **Class B (Pinochle — `Q♠ + J♦`):**
 *         • Single Pinochle (`1× Q♠ + 1× J♦`): `40` points.
 *         • Double Pinochle (`2× Q♠ + 2× J♦`): `300` points.
 *     - **Class C (Arounds — 1 or 2 of each suit `♠, ♥, ♦, ♣`):**
 *         • Four Aces = `100` (`1000` for Eight Aces).
 *         • Four Kings = `80` (`800` for Eight Kings).
 *         • Four Queens = `60` (`600` for Eight Queens).
 *         • Four Jacks = `40` (`400` for Eight Jacks).
 *  5. **Trick-Taking & Duplicate-Card Tie-Breaking (`phase: 'playing'`):**
 *     - Rank hierarchy (`pinochleRankPower`): `A (100) > 10 (90) > K (80) > Q (70) > J (60) > 9 (50)`.
 *     - When two identical cards (same suit and rank) are played in the same trick,
 *       the **first card played wins** (`candPower > bestPower` strictly greater).
 *     - Must follow `ledSuit` (and head the trick if `ledSuit === trumpSuit` and able);
 *       if void in `ledSuit` and holding `trumpSuit`, **must play a trump card** (and
 *       overtrump if able).
 *     - Card points (`pinochleCardPoints`): `A = 11, 10 = 10, K = 4, Q = 3, J = 2, 9 = 0`,
 *       plus `+10` for winning the final trick (`250` total trick points in a 48-card deal).
 *  6. **Round Settlement & Match Progression:**
 *     - A player must win at least 1 trick (`tricksWon[i] > 0`) to count their meld.
 *     - If `bidWinner` achieves `effectiveMeld + trickPoints >= highBid`, they score
 *       `+(effectiveMeld + trickPoints)`; otherwise they are **Set** and score `-highBid`!
 *     - Defenders score `+(effectiveMeld + trickPoints)`.
 *     - Match continues across rounds (`roundOver -> nextRound`) until a player reaches
 *       `>= targetScore` (default `300`).
 */
import type { Card, Rank, Suit } from '@cardarena/rules-engine';
import { cryptoShuffle, makeCard, mulberry32, SUITS } from '@cardarena/rules-engine';
import { clone, deriveRoundSeed, hasCard, removeCard } from '../../shared/cards.js';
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

export const PINOCHLE_RANKS: readonly Rank[] = ['9', 'J', 'Q', 'K', '10', 'A'];

export function pinochleRankPower(card: Card): number {
  switch (card.rank) {
    case 'A':
      return 100;
    case '10':
      return 90;
    case 'K':
      return 80;
    case 'Q':
      return 70;
    case 'J':
      return 60;
    case '9':
      return 50;
    default:
      return card.value;
  }
}

export function pinochleCardPoints(card: Card): number {
  switch (card.rank) {
    case 'A':
      return 11;
    case '10':
      return 10;
    case 'K':
      return 4;
    case 'Q':
      return 3;
    case 'J':
      return 2;
    default:
      return 0;
  }
}

/**
 * Creates a canonical unshuffled 48-card Pinochle deck:
 * two copies of `9, J, Q, K, 10, A` in each of the four suits, with unique IDs
 * (`<suit>_<rank>` for copy 1 and `<suit>_<rank>_2` for copy 2).
 */
export function createUnshuffledPinochleDeck48(): Card[] {
  const cards: Card[] = [];
  for (const suit of SUITS) {
    for (const rank of PINOCHLE_RANKS) {
      const base = makeCard(suit, rank);
      cards.push(base);
      cards.push({
        ...base,
        id: `${base.id}_2`,
      });
    }
  }
  return cards;
}

export function isPinochleDeck48(deck: readonly Card[] | undefined): boolean {
  if (!deck || deck.length !== 48) return false;
  const validRanks = new Set<Rank>(PINOCHLE_RANKS);
  const seenIds = new Set<string>();
  for (const c of deck) {
    if (!validRanks.has(c.rank) || seenIds.has(c.id)) return false;
    seenIds.add(c.id);
  }
  return true;
}

export function buildPinochleDeck48(seed?: number | null, explicit?: readonly Card[]): Card[] {
  if (explicit && isPinochleDeck48(explicit)) {
    return explicit.slice();
  }
  const base48 = createUnshuffledPinochleDeck48();
  if (explicit && explicit.length > 0) {
    // Deterministically permute base48 from an explicit 52-card server deck if provided
    let h = 2166136261 >>> 0;
    for (const c of explicit) {
      for (let i = 0; i < c.id.length; i += 1) {
        h = Math.imul(h ^ c.id.charCodeAt(i), 16777619) >>> 0;
      }
    }
    const rng = mulberry32(h || 1);
    const out = base48.slice();
    for (let i = out.length - 1; i > 0; i -= 1) {
      const j = Math.floor(rng() * (i + 1));
      const tmp = out[i]!;
      out[i] = out[j]!;
      out[j] = tmp;
    }
    return out;
  }
  if (seed === undefined || seed === null) {
    return cryptoShuffle(base48);
  }
  const rng = mulberry32(seed);
  const out = base48.slice();
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = out[i]!;
    out[i] = out[j]!;
    out[j] = tmp;
  }
  return out;
}

export function sortPinochleHand(cards: readonly Card[]): Card[] {
  const suitIdx: Record<Suit, number> = { spades: 0, hearts: 1, clubs: 2, diamonds: 3 };
  return cards.slice().sort((a, b) => {
    if (a.suit !== b.suit) return suitIdx[a.suit] - suitIdx[b.suit];
    const pDiff = pinochleRankPower(b) - pinochleRankPower(a);
    if (pDiff !== 0) return pDiff;
    return a.id.localeCompare(b.id);
  });
}

function countSuitRank(hand: readonly Card[], suit: Suit, rank: Rank): number {
  let n = 0;
  for (const c of hand) {
    if (c.suit === suit && c.rank === rank) n += 1;
  }
  return n;
}

/**
 * Evaluates all three classic Pinochle meld classes (Marriages/Runs + Dix,
 * Pinochle/Double Pinochle, and Aces/Kings/Queens/Jacks Around).
 */
export function scorePinochleMelds(hand: readonly Card[], trumpSuit: Suit): number {
  let points = 0;

  // Class 1A: Trump Runs (A-10-K-Q-J of trump) and Royal Marriages (K+Q of trump)
  const tA = countSuitRank(hand, trumpSuit, 'A');
  const t10 = countSuitRank(hand, trumpSuit, '10');
  const tK = countSuitRank(hand, trumpSuit, 'K');
  const tQ = countSuitRank(hand, trumpSuit, 'Q');
  const tJ = countSuitRank(hand, trumpSuit, 'J');
  const trumpRuns = Math.min(tA, t10, tK, tQ, tJ);

  if (trumpRuns === 2) {
    points += 1500; // Double Trump Run
  } else if (trumpRuns === 1) {
    points += 150; // Single Trump Run
    const extraK = tK - 1;
    const extraQ = tQ - 1;
    if (extraK >= 1 && extraQ >= 1) {
      points += 40; // Extra Royal Marriage with Trump Run
    } else if (extraK >= 1 || extraQ >= 1) {
      points += 20; // Extra King or Queen of Trump with Run
    }
  } else {
    const royalMarriages = Math.min(tK, tQ);
    points += royalMarriages * 40;
  }

  // Class 1B: Common Marriages (K+Q in non-trump suits)
  for (const s of SUITS) {
    if (s === trumpSuit) continue;
    const commonMarriages = Math.min(countSuitRank(hand, s, 'K'), countSuitRank(hand, s, 'Q'));
    points += commonMarriages * 20;
  }

  // Class 1C: Dix (9 of trump = 10 pts per copy)
  points += countSuitRank(hand, trumpSuit, '9') * 10;

  // Class 2: Pinochle (Q♠ + J♦ = 40 for single, 300 for Double Pinochle)
  const pinochles = Math.min(countSuitRank(hand, 'spades', 'Q'), countSuitRank(hand, 'diamonds', 'J'));
  if (pinochles === 2) {
    points += 300;
  } else if (pinochles === 1) {
    points += 40;
  }

  // Class 3: Arounds (1 or 2 of each suit across all 4 suits)
  const acesAround = Math.min(...SUITS.map((s) => countSuitRank(hand, s, 'A')));
  if (acesAround === 2) points += 1000;
  else if (acesAround === 1) points += 100;

  const kingsAround = Math.min(...SUITS.map((s) => countSuitRank(hand, s, 'K')));
  if (kingsAround === 2) points += 800;
  else if (kingsAround === 1) points += 80;

  const queensAround = Math.min(...SUITS.map((s) => countSuitRank(hand, s, 'Q')));
  if (queensAround === 2) points += 600;
  else if (queensAround === 1) points += 60;

  const jacksAround = Math.min(...SUITS.map((s) => countSuitRank(hand, s, 'J')));
  if (jacksAround === 2) points += 400;
  else if (jacksAround === 1) points += 40;

  return points;
}

export interface PinochleTrickPlay {
  readonly seat: number;
  readonly card: Card;
}

/**
 * Determines the winner of a Pinochle trick:
 *  - Trump beats non-trump.
 *  - Within trump or within `ledSuit`, higher `pinochleRankPower` (`A > 10 > K > Q > J > 9`) wins.
 *  - When two identical cards (same suit and rank) are played in the same trick,
 *    the **first card played wins** (`candPower > bestPower` strictly greater).
 */
export function resolvePinochleTrickWinner(
  trick: readonly PinochleTrickPlay[],
  ledSuit: Suit,
  trumpSuit: Suit,
): PinochleTrickPlay {
  let best = trick[0]!;
  for (let i = 1; i < trick.length; i += 1) {
    const cand = trick[i]!;
    const bestTrump = best.card.suit === trumpSuit;
    const candTrump = cand.card.suit === trumpSuit;
    if (candTrump && !bestTrump) {
      best = cand;
    } else if (candTrump && bestTrump && pinochleRankPower(cand.card) > pinochleRankPower(best.card)) {
      best = cand;
    } else if (
      !candTrump &&
      !bestTrump &&
      cand.card.suit === ledSuit &&
      best.card.suit === ledSuit &&
      pinochleRankPower(cand.card) > pinochleRankPower(best.card)
    ) {
      best = cand;
    }
  }
  return best;
}

export const PINOCHLE_META: GameMeta = {
  id: 'pinochle',
  name: { en: 'Pinochle', fa: 'پینوکل (۴۸ کارتی)' },
  tagline: {
    en: 'Bid on the 48-card double deck, meld Pinochle (Q♠+J♦), and battle with A > 10 > K!',
    fa: 'با دسته ۴۸ کارتی پینوکل مزایده کن، امتیاز بی‌بی پیک و سرباز خشت بگیر و با ترتیب آس > ۱۰ > شاه بازی کن!',
  },
  description: {
    en: 'Authentic 48-card Pinochle (two copies of 9, 10, J, Q, K, A in every suit). Bid for trump, score opening melds including Pinochle (Q♠+J♦), Royal Marriages, Trump Runs, and Aces Around, then play must-trump tricks where 10 ranks above King and the first of two identical cards wins!',
    fa: 'بازی اصیل پینوکل با دسته ۴۸ کارتی (دو نسخه از ۹، ۱۰، سرباز، بی‌بی، شاه و آس در هر خال). برای تعیین حکم مزایده کنید، امتیاز ترکیب‌های پینوکل (Q♠+J♦)، ماریاژ سلطنتی و ردیف حکم را ثبت کنید و در دورگیری با قانون «۱۰ بالاتر از شاه» به امتیاز هدف برسید!',
  },
  rules: {
    en: [
      '2 to 4 players with a 48-card Pinochle deck (two copies of 9, J, Q, K, 10, A in each suit).',
      'Bidding starts at 200 (in multiples of 10); the high bidder declares trump.',
      'Melds: Pinochle (Q♠+J♦ = 40, Double = 300), Trump Run (150), Royal Marriage (40), Common Marriage (20), Dix (9 of trump = 10), 4 Aces/Kings/Queens/Jacks (100/80/60/40).',
      'Rank order: A > 10 > K > Q > J > 9 (first played wins on duplicate cards); must follow suit, and must play trump if void in led suit.',
      'Trick values: A=11, 10=10, K=4, Q=3, J=2, 9=0 (+10 for last trick). Failing the bid deducts the bid amount!',
    ],
    fa: [
      '۲ تا ۴ بازیکن با دسته ۴۸ کارتی پینوکل (دو نسخه از ۹، سرباز، بی‌بی، شاه، ۱۰ و آس در هر چهار خال).',
      'مزایده از ۲۰۰ (با گام ۱۰) آغاز می‌شود و برنده مزایده خال حکم را تعیین می‌کند.',
      'ترکیب‌ها: پینوکل (Q♠+J♦ = ۴۰، دوگانه = ۳۰۰)، ردیف حکم (۱۵۰)، ماریاژ حکم (۴۰)، ماریاژ عادی (۲۰)، دیس (۹ حکم = ۱۰) و چهار آس/شاه/بی‌بی/سرباز (۱۰۰/۸۰/۶۰/۴۰).',
      'ترتیب قدرت: آس > ۱۰ > شاه > بی‌بی > سرباز > ۹ (در کارت‌های تکراری، کارت اول برنده است)؛ پیروی از خال زمینه و حکم کشیدن در صورت نداشتن خال زمینه الزامی است.',
      'ارزش کارت‌ها: آس=۱۱، ۱۰=۱۰، شاه=۴، بی‌بی=۳، سرباز=۲ (+۱۰ امتیاز دور آخر). نرسیدن به تعهد مزایده باعث کسر مبلغ تعهد می‌شود!',
    ],
  },
  minPlayers: 2,
  maxPlayers: 4,
  teamPlay: false,
  offline: true,
  online: true,
  difficulty: 2,
  accent: '#d4a373',
  minutes: 8,
  order: 40,
};

export interface PinochleState {
  readonly version: number;
  readonly players: readonly PlayerSpec[];
  readonly round: number;
  readonly dealer: number;
  readonly targetScore: number;
  readonly phase: 'bidding' | 'declaringTrump' | 'playing' | 'roundOver' | 'matchOver';
  readonly turn: number;
  readonly highBid: number;
  readonly highBidder: number | null;
  readonly passed: readonly boolean[];
  readonly bidWinner: number | null;
  readonly trumpSuit: Suit;
  readonly upcard: Card;
  readonly stock: readonly Card[];
  readonly hands: readonly (readonly Card[])[];
  readonly trick: readonly PinochleTrickPlay[];
  readonly ledSuit: Suit | null;
  readonly meldScores: readonly number[];
  readonly trickPoints: readonly number[];
  readonly tricksWon: readonly number[];
  readonly scores: readonly number[];
  readonly seed: number | null;
}

export interface PinochleView extends BaseView {
  readonly round: number;
  readonly targetScore: number;
  readonly highBid: number;
  readonly highBidder: number | null;
  readonly bidWinner: number | null;
  readonly trumpSuit: Suit;
  readonly upcard: Card;
  readonly stockCount: number;
  readonly trick: readonly PinochleTrickPlay[];
  readonly meldScores: readonly number[];
  readonly trickPoints: readonly number[];
}

function dealPinochleRound(
  players: readonly PlayerSpec[],
  round: number,
  dealer: number,
  targetScore: number,
  scores: readonly number[],
  seed: number | null,
  explicitDeck?: readonly Card[],
  version = 1,
): PinochleState {
  const count = players.length;
  const deck = buildPinochleDeck48(deriveRoundSeed(seed, round * 401), explicitDeck);
  const cardsPerPlayer = count === 3 ? 15 : 12;
  const totalDealt = count * cardsPerPlayer;
  const hands: Card[][] = players.map(() => []);
  for (let i = 0; i < totalDealt; i += 1) {
    hands[i % count]!.push(deck[i]!);
  }
  const stock = deck.slice(totalDealt);
  const upcard = stock[stock.length - 1] ?? deck[deck.length - 1]!;
  const sortedHands = hands.map((h) => sortPinochleHand(h));
  const firstTurn = (dealer + 1) % count;

  return {
    version,
    players,
    round,
    dealer,
    targetScore,
    phase: 'bidding',
    turn: firstTurn,
    highBid: 190,
    highBidder: null,
    passed: players.map(() => false),
    bidWinner: null,
    trumpSuit: upcard.suit,
    upcard,
    stock,
    hands: sortedHands,
    trick: [],
    ledSuit: null,
    meldScores: players.map(() => 0),
    trickPoints: players.map(() => 0),
    tricksWon: players.map(() => 0),
    scores,
    seed,
  };
}

function findNextActiveBidder(passed: readonly boolean[], from: number): number | null {
  const count = passed.length;
  for (let offset = 1; offset <= count; offset += 1) {
    const s = (from + offset) % count;
    if (!passed[s]) return s;
  }
  return null;
}

export const pinochleGame: GameDefinition<PinochleState, PinochleView> = {
  meta: PINOCHLE_META,

  create(options: CreateOptions): PinochleState {
    const count = options.players.length;
    if (count < 2 || count > 4) throw new Error('Pinochle requires 2 to 4 players');
    const targetScore = options.targetScore ?? 300;
    return dealPinochleRound(
      options.players,
      1,
      0,
      targetScore,
      options.players.map(() => 0),
      options.seed ?? null,
      options.deck,
      1,
    );
  },

  legalActions(state: PinochleState, seat: number): readonly GameAction[] {
    if (seat < 0 || seat >= state.players.length) return [];
    if (state.phase === 'roundOver') return [{ type: 'nextRound' }];
    if (state.phase === 'matchOver' || state.turn !== seat) return [];

    if (state.phase === 'bidding') {
      const actions: GameAction[] = [{ type: 'pass' }];
      const minBid = Math.max(200, state.highBid + 10);
      for (let b = minBid; b <= 350; b += 10) {
        actions.push({ type: 'contractBid', bid: b });
      }
      return actions;
    }

    if (state.phase === 'declaringTrump') {
      return SUITS.map((suit) => ({ type: 'declareTrump', suit }));
    }

    // phase === 'playing'
    const hand = state.hands[seat]!;
    if (!state.ledSuit || state.trick.length === 0) {
      return hand.map((c) => ({ type: 'playCard', cardId: c.id }));
    }

    const currentBest = resolvePinochleTrickWinner(state.trick, state.ledSuit, state.trumpSuit);
    const inLed = hand.filter((c) => c.suit === state.ledSuit);
    if (inLed.length > 0) {
      // In Pinochle, if trump was led, players must head the trick if holding a higher trump
      if (state.ledSuit === state.trumpSuit) {
        const higherTrumps = inLed.filter((c) => pinochleRankPower(c) > pinochleRankPower(currentBest.card));
        if (higherTrumps.length > 0) {
          return higherTrumps.map((c) => ({ type: 'playCard', cardId: c.id }));
        }
      }
      return inLed.map((c) => ({ type: 'playCard', cardId: c.id }));
    }

    // Void in ledSuit: must play trump if holding any trump
    const inTrump = hand.filter((c) => c.suit === state.trumpSuit);
    if (inTrump.length > 0) {
      if (currentBest.card.suit === state.trumpSuit) {
        const overTrumps = inTrump.filter((c) => pinochleRankPower(c) > pinochleRankPower(currentBest.card));
        if (overTrumps.length > 0) {
          return overTrumps.map((c) => ({ type: 'playCard', cardId: c.id }));
        }
      }
      return inTrump.map((c) => ({ type: 'playCard', cardId: c.id }));
    }

    return hand.map((c) => ({ type: 'playCard', cardId: c.id }));
  },

  act(state: PinochleState, seat: number, action: GameAction): ApplyResult<PinochleState> {
    if (seat < 0 || seat >= state.players.length) return fail('INVALID_SEAT', 'Invalid seat index');
    if (state.phase === 'matchOver') return fail('GAME_OVER', 'The match has already finished');

    if (action.type === 'nextRound' || action.type === 'nextDeal') {
      if (state.phase !== 'roundOver') return fail('WRONG_PHASE', 'Round is not over');
      const nextDealer = (state.dealer + 1) % state.players.length;
      return ok(
        dealPinochleRound(
          state.players,
          state.round + 1,
          nextDealer,
          state.targetScore,
          state.scores,
          state.seed,
          undefined,
          state.version + 1,
        ),
        [{ type: 'pinochle.nextRound', round: state.round + 1 }],
      );
    }

    if (state.turn !== seat) return fail('NOT_YOUR_TURN', 'It is not your turn');

    // 1. Bidding phase
    if (state.phase === 'bidding') {
      if (action.type !== 'contractBid' && action.type !== 'pass') {
        return fail('UNKNOWN_ACTION', `Expected contractBid or pass during bidding`);
      }

      const passed = state.passed.slice();
      let highBid = state.highBid;
      let highBidder = state.highBidder;

      if (action.type === 'pass') {
        passed[seat] = true;
      } else {
        const bid = Number(action.bid ?? 0);
        const minBid = Math.max(200, state.highBid + 10);
        if (!Number.isInteger(bid) || bid < minBid || bid > 500 || bid % 10 !== 0) {
          return fail('INVALID_BID', `Bid must be a multiple of 10 between ${minBid} and 500`);
        }
        highBid = bid;
        highBidder = seat;
      }

      const remainingBidders = passed
        .map((p, idx) => (!p ? idx : -1))
        .filter((idx) => idx >= 0);

      // Auction ends when at most 1 active bidder remains and either someone bid or everyone passed
      if (remainingBidders.length === 0 || (remainingBidders.length === 1 && highBidder !== null)) {
        const bidWinner = highBidder ?? remainingBidders[0] ?? state.dealer;
        const finalBid = highBidder !== null ? highBid : 200;
        return ok(
          {
            ...state,
            version: state.version + 1,
            phase: 'declaringTrump',
            turn: bidWinner,
            highBid: finalBid,
            highBidder: bidWinner,
            passed,
            bidWinner,
          },
          [{ type: 'pinochle.auctionWon', bidWinner, highBid: finalBid }],
        );
      }

      const nextTurn = findNextActiveBidder(passed, seat) ?? state.dealer;
      return ok(
        {
          ...state,
          version: state.version + 1,
          highBid,
          highBidder,
          passed,
          turn: nextTurn,
        },
        [{ type: 'pinochle.bidAction', seat, action: action.type, highBid }],
      );
    }

    // 2. Trump declaration phase
    if (state.phase === 'declaringTrump') {
      if (action.type !== 'declareTrump') {
        return fail('WRONG_PHASE', 'High bidder must declare trump suit');
      }
      const suit = action.suit as Suit;
      if (!SUITS.includes(suit)) {
        return fail('INVALID_SUIT', 'Invalid trump suit');
      }
      const meldScores = state.hands.map((h) => scorePinochleMelds(h, suit));
      return ok(
        {
          ...state,
          version: state.version + 1,
          phase: 'playing',
          trumpSuit: suit,
          meldScores,
          turn: state.bidWinner ?? seat,
        },
        [{ type: 'pinochle.trumpDeclared', seat, trumpSuit: suit, meldScores }],
      );
    }

    // 3. Trick-taking phase
    if (action.type !== 'playCard' && action.type !== 'play') {
      return fail('UNKNOWN_ACTION', `Unknown Pinochle action "${action.type}"`);
    }

    const cardId = String(action.cardId ?? '');
    const hand = state.hands[seat]!;
    if (!hasCard(hand, cardId)) return fail('CARD_NOT_IN_HAND', 'Card is not in your hand');
    const legal = this.legalActions(state, seat);
    if (!legal.some((a) => a.cardId === cardId)) {
      return fail('MUST_FOLLOW_OR_TRUMP', 'Must follow suit (or head/trump when required)');
    }

    const card = hand.find((c) => c.id === cardId)!;
    let hands = state.hands.map((h, i) => (i === seat ? removeCard(h, cardId) : h.slice()));
    const ledSuit = state.ledSuit ?? card.suit;
    const trick = [...state.trick, { seat, card }];
    const count = state.players.length;

    if (trick.length < count) {
      return ok(
        {
          ...state,
          version: state.version + 1,
          hands,
          trick,
          ledSuit,
          turn: (seat + 1) % count,
        },
        [{ type: 'pinochle.cardPlayed', seat, cardId }],
      );
    }

    const best = resolvePinochleTrickWinner(trick, ledSuit, state.trumpSuit);
    let stock = state.stock;

    // In 2-player mode, draw from stock after each trick while stock has >= 2 cards
    if (count === 2 && stock.length >= 2) {
      hands = hands.map((h, idx) => {
        const drawn = idx === best.seat ? stock[0]! : stock[1]!;
        return sortPinochleHand([...h, drawn]);
      });
      stock = stock.slice(2);
    }

    const isLastTrick = hands.every((h) => h.length === 0);
    const pts = trick.reduce((acc, p) => acc + pinochleCardPoints(p.card), 0) + (isLastTrick ? 10 : 0);
    const trickPoints = state.trickPoints.map((tp, idx) => (idx === best.seat ? tp + pts : tp));
    const tricksWon = state.tricksWon.map((tw, idx) => (idx === best.seat ? tw + 1 : tw));

    if (!isLastTrick) {
      return ok(
        {
          ...state,
          version: state.version + 1,
          hands,
          stock,
          trick: [],
          ledSuit: null,
          trickPoints,
          tricksWon,
          turn: best.seat,
        },
        [{ type: 'pinochle.trickWon', winner: best.seat, points: pts }],
      );
    }

    // Round finished -> settle contract and melds
    const bidWinner = state.bidWinner ?? 0;
    const scores = state.scores.map((prevScore, idx) => {
      // Must win at least 1 trick to save meld
      const savedMeld = tricksWon[idx]! > 0 ? state.meldScores[idx]! : 0;
      const roundEarned = savedMeld + trickPoints[idx]!;
      if (idx === bidWinner) {
        return roundEarned >= state.highBid ? prevScore + roundEarned : prevScore - state.highBid;
      }
      return prevScore + roundEarned;
    });

    const matchOver = scores.some((s) => s >= state.targetScore);
    return ok(
      {
        ...state,
        version: state.version + 1,
        phase: matchOver ? 'matchOver' : 'roundOver',
        hands,
        stock,
        trick: [],
        ledSuit: null,
        trickPoints,
        tricksWon,
        scores,
        turn: best.seat,
      },
      [{ type: 'pinochle.roundSettled', scores, trickPoints, meldScores: state.meldScores }],
    );
  },

  outcome(state: PinochleState): Outcome | null {
    if (state.phase !== 'matchOver') return null;
    const bidWinner = state.bidWinner ?? 0;
    // A successful bidder breaks a tie for the highest score.
    const maxScore = Math.max(...state.scores);
    const bidderWinsTie =
      state.scores[bidWinner] === maxScore &&
      maxScore >= state.targetScore &&
      (state.tricksWon[bidWinner]! > 0 ? state.meldScores[bidWinner]! : 0) + state.trickPoints[bidWinner]! >=
        state.highBid;
    const winners = bidderWinsTie
      ? [bidWinner]
      : state.scores.map((s, idx) => (s === maxScore ? idx : -1)).filter((idx) => idx >= 0);
    const names = winners.map((w) => state.players[w]?.name ?? `#${w + 1}`).join(', ');
    return {
      winners,
      byTeam: false,
      scores: state.scores,
      summary: {
        en: `${names} wins Pinochle (${state.scores.join(' – ')})!`,
        fa: `${names} با امتیاز (${state.scores.join(' – ')}) برنده پینوکل شد!`,
      },
    };
  },

  view(state: PinochleState, seat: number): PinochleView {
    const hand = seat >= 0 && seat < state.players.length ? state.hands[seat] : [];
    const legal = this.legalActions(state, seat);
    const status =
      state.phase === 'matchOver'
        ? this.outcome(state)!.summary
        : state.phase === 'roundOver'
          ? {
              en: `Round ${state.round} complete · Scores: ${state.scores.join(' – ')}`,
              fa: `دور ${state.round} پایان یافت · امتیازها: ${state.scores.join(' – ')}`,
            }
          : state.phase === 'bidding'
            ? {
                en: `Round ${state.round} Auction (High bid: ${state.highBidder !== null ? state.highBid : 'none'}) · ${state.players[state.turn]?.name ?? ''} to bid or pass`,
                fa: `مزایده دور ${state.round} (بالاترین پیشنهاد: ${state.highBidder !== null ? state.highBid : 'بدون پیشنهاد'}) · نوبت ${state.players[state.turn]?.name ?? ''}`,
              }
            : state.phase === 'declaringTrump'
              ? {
                  en: `${state.players[state.turn]?.name ?? ''} won the bid at ${state.highBid} — declare trump suit!`,
                  fa: `${state.players[state.turn]?.name ?? ''} برنده مزایده با ${state.highBid} شد — خال حکم را انتخاب کنید!`,
                }
              : {
                  en: `Contract: ${state.highBid} (${state.trumpSuit}) · ${state.players[state.turn]?.name ?? ''} to play (A > 10 > K)`,
                  fa: `تعهد: ${state.highBid} (${state.trumpSuit}) · نوبت ${state.players[state.turn]?.name ?? ''} (آس > ۱۰ > شاه)`,
                };

    return {
      gameId: 'pinochle',
      version: state.version,
      you: seat,
      turn: state.phase === 'matchOver' || state.phase === 'roundOver' ? null : state.turn,
      phase: state.phase,
      seats: state.players.map((p, idx) => ({
        seat: idx,
        name: p.name,
        isBot: p.isBot,
        handCount: state.hands[idx].length,
        active: state.phase !== 'matchOver' && state.phase !== 'roundOver' && state.turn === idx,
        badge: idx === state.bidWinner ? { en: `Bid ${state.highBid}`, fa: `تعهد ${state.highBid}` } : null,
        label: {
          en: `${state.scores[idx]} pts (Meld +${state.meldScores[idx]})`,
          fa: `${state.scores[idx]} امتیاز (ترکیب +${state.meldScores[idx]})`,
        },
      })),
      hand,
      legal,
      status,
      outcome: this.outcome(state),
      scores: state.scores,
      canAct: legal.length > 0,
      round: state.round,
      targetScore: state.targetScore,
      highBid: state.highBid,
      highBidder: state.highBidder,
      bidWinner: state.bidWinner,
      trumpSuit: state.trumpSuit,
      upcard: state.upcard,
      stockCount: state.stock.length,
      trick: state.trick,
      meldScores: state.meldScores,
      trickPoints: state.trickPoints,
    };
  },

  ai(state: PinochleState, seat: number, difficulty: Difficulty, rng: () => number): GameAction | null {
    const view = this.view(state, seat);
    if (view.legal.length === 0) return null;
    if (view.legal[0]!.type === 'nextRound') return view.legal[0]!;

    if (view.phase === 'bidding') {
      if (difficulty === 'easy') {
        return view.legal.find((a) => a.type === 'pass') ?? view.legal[0]!;
      }
      // Estimate best suit meld + trick potential from visible hand
      let bestMeld = 0;
      for (const s of SUITS) {
        bestMeld = Math.max(bestMeld, scorePinochleMelds(view.hand, s));
      }
      const highCards = view.hand.filter((c) => c.rank === 'A' || c.rank === '10').length;
      const ceiling = bestMeld + 75 + highCards * 12;
      const minBidAct = view.legal.find((a) => a.type === 'contractBid');
      if (minBidAct && Number(minBidAct.bid) <= ceiling) {
        return minBidAct;
      }
      return view.legal.find((a) => a.type === 'pass') ?? view.legal[0]!;
    }

    if (view.phase === 'declaringTrump') {
      let bestSuit: Suit = 'spades';
      let bestScore = -1;
      for (const s of SUITS) {
        const suitLen = view.hand.filter((c) => c.suit === s).length;
        const sc = scorePinochleMelds(view.hand, s) + suitLen * 15;
        if (sc > bestScore) {
          bestScore = sc;
          bestSuit = s;
        }
      }
      return { type: 'declareTrump', suit: bestSuit };
    }

    if (difficulty === 'easy') {
      return view.legal[Math.floor(rng() * view.legal.length)]!;
    }
    const cards = view.legal
      .map((a) => view.hand.find((c) => c.id === a.cardId))
      .filter((c): c is Card => Boolean(c));
    if (view.trick.length === 0) {
      cards.sort((a, b) => pinochleRankPower(b) - pinochleRankPower(a));
    } else {
      cards.sort((a, b) => pinochleRankPower(a) - pinochleRankPower(b));
      const lead = view.trick[0];
      if (lead && view.trumpSuit) {
        const trump = view.trumpSuit;
        const winning = cards.find((card) =>
          resolvePinochleTrickWinner([...view.trick, { seat, card }], lead.card.suit, trump).seat === seat,
        );
        if (winning) return { type: 'playCard', cardId: winning.id };
      }
    }
    return { type: 'playCard', cardId: (cards[0] ?? view.hand[0]!).id };
  },

  serialize(state: PinochleState): unknown {
    return clone(state);
  },

  deserialize(data: unknown): PinochleState {
    return clone(data as PinochleState);
  },
};
