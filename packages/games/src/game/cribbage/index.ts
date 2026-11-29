/**
 * Cribbage — complete 2-player 6-card Cribbage to 121 points (configurable via
 * `options.targetScore`) with Crib Discards, His Heels, Full Pegging (15s, 31s,
 * Pairs/Triples/Quadruples, Pegging Runs, Go, and Last Card), Full Show & Crib
 * Scoring (15s, Pairs, Runs, Hand vs Crib Flushes, and His Nobs), Strict
 * Chronological Peg-Out Termination, and Dealer Rotation across Hands.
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

export function cribbagePegValue(card: Card): number {
  if (card.rank === 'A') return 1;
  if (card.rank === 'J' || card.rank === 'Q' || card.rank === 'K') return 10;
  return card.value;
}

export function cribbageRankOrder(card: Card): number {
  if (card.rank === 'A') return 1;
  if (card.rank === 'J') return 11;
  if (card.rank === 'Q') return 12;
  if (card.rank === 'K') return 13;
  return card.value;
}

export interface CribbagePegPlayBreakdown {
  readonly newCount: number;
  readonly points: number;
  readonly fifteen: number;
  readonly thirtyOne: number;
  readonly pairPoints: number;
  readonly runPoints: number;
}

/**
 * Evaluates the points pegged by playing `playedCard` onto `previousSeries`
 * during the Pegging phase:
 *  - Exact 15 (`+2`)
 *  - Exact 31 (`+2`)
 *  - Consecutive same-rank tail: Pair (`+2`), Pair Royal / 3-of-a-kind (`+6`),
 *    Double Pair Royal / 4-of-a-kind (`+12`)
 *  - Longest trailing run of `L >= 3` consecutive ranks in any order without
 *    duplicate ranks (`+L`)
 */
export function scoreCribbagePegPlay(
  previousSeries: readonly Card[],
  playedCard: Card,
): CribbagePegPlayBreakdown {
  const series = [...previousSeries, playedCard];
  const newCount = series.reduce((sum, c) => sum + cribbagePegValue(c), 0);
  const fifteen = newCount === 15 ? 2 : 0;
  const thirtyOne = newCount === 31 ? 2 : 0;

  // Count consecutive identical ranks at the end of the series
  let sameRankCount = 1;
  for (let i = series.length - 2; i >= 0; i -= 1) {
    if (series[i]!.rank === playedCard.rank) {
      sameRankCount += 1;
    } else {
      break;
    }
  }
  const pairPoints =
    sameRankCount === 4 ? 12 : sameRankCount === 3 ? 6 : sameRankCount === 2 ? 2 : 0;

  // Check trailing suffixes of length L (from series.length down to 3) for a run
  let runPoints = 0;
  for (let len = series.length; len >= 3; len -= 1) {
    const suffix = series.slice(series.length - len).map(cribbageRankOrder);
    const unique = new Set(suffix);
    if (unique.size !== len) continue;
    suffix.sort((a, b) => a - b);
    if (suffix[len - 1]! - suffix[0]! === len - 1) {
      runPoints = len;
      break;
    }
  }

  const points = fifteen + thirtyOne + pairPoints + runPoints;
  return { newCount, points, fifteen, thirtyOne, pairPoints, runPoints };
}

/**
 * Computes the official Cribbage Show score for a 4-card hand (or Crib) + 1 starter card:
 *  - Fifteens (`+2` per subset summing to 15)
 *  - Pairs (`+2` per pair of matching ranks; 3-of-a-kind = 6, 4-of-a-kind = 12)
 *  - Runs (3, 4, or 5 consecutive ranks, including double/triple/quadruple runs)
 *  - Flushes:
 *      • Hand (`isCrib === false`): 4 cards of same suit in `hand4` = `+4` (`+5` if starter also matches)
 *      • Crib (`isCrib === true`): only scores if all 4 crib cards AND starter share the same suit (`+5`)
 *  - His Nobs (`+1` if `hand4` holds the Jack of `starter.suit`)
 */
export function scoreCribbageShow(
  hand4: readonly Card[],
  starter: Card,
  isCrib = false,
): number {
  const all5 = [...hand4, starter];
  let points = 0;

  // 1. Fifteens: check all non-empty subsets of all5 (1..31)
  const n = all5.length;
  for (let mask = 1; mask < 1 << n; mask += 1) {
    let sum = 0;
    for (let i = 0; i < n; i += 1) {
      if (mask & (1 << i)) sum += cribbagePegValue(all5[i]!);
    }
    if (sum === 15) points += 2;
  }

  // 2. Pairs: check all pairs (i, j)
  for (let i = 0; i < n; i += 1) {
    for (let j = i + 1; j < n; j += 1) {
      if (all5[i]!.rank === all5[j]!.rank) points += 2;
    }
  }

  // 3. Runs of length >= 3 across subsets
  let maxRunLen = 0;
  let runScore = 0;
  for (let mask = 1; mask < 1 << n; mask += 1) {
    const subset: number[] = [];
    for (let i = 0; i < n; i += 1) {
      if (mask & (1 << i)) subset.push(cribbageRankOrder(all5[i]!));
    }
    if (subset.length < 3) continue;
    subset.sort((a, b) => a - b);
    let consecutive = true;
    for (let k = 1; k < subset.length; k += 1) {
      if (subset[k] !== subset[k - 1]! + 1) {
        consecutive = false;
        break;
      }
    }
    if (consecutive) {
      if (subset.length > maxRunLen) {
        maxRunLen = subset.length;
        runScore = subset.length;
      } else if (subset.length === maxRunLen) {
        runScore += subset.length;
      }
    }
  }
  points += runScore;

  // 4. Flushes (4 or 5 in hand; 5-card only in crib)
  if (hand4.length === 4) {
    const baseSuit = hand4[0]!.suit;
    const all4SameSuit = hand4.every((c) => c.suit === baseSuit);
    if (all4SameSuit) {
      if (starter.suit === baseSuit) {
        points += 5;
      } else if (!isCrib) {
        points += 4;
      }
    }
  }

  // 5. His Nobs: Jack in hand4 of the same suit as starter
  if (hand4.some((c) => c.rank === 'J' && c.suit === starter.suit)) {
    points += 1;
  }

  return points;
}

export const CRIBBAGE_META: GameMeta = {
  id: 'cribbage',
  name: { en: 'Cribbage', fa: 'کریباج (شمارش ۱۵ و ۳۱)' },
  tagline: {
    en: 'Feed the Crib, peg 15s, 31s, and runs, and race to 121 pegs!',
    fa: 'دو کارت به گهواره بفرست، در شمارش تا ۳۱ امتیاز بگیر و زودتر به ۱۲۱ امتیاز برس!',
  },
  description: {
    en: 'Sir John Suckling’s 17th-century pub masterpiece. Discard two cards into the dealer’s Crib, duel in the tactical Pegging phase up to 31 (scoring 15s, 31s, pairs, runs, and Go), and count Non-Dealer Hand, Dealer Hand, and Crib in strict order to reach 121 points!',
    fa: 'شاهکار قرن هفدهمی کافه‌های انگلستان. دو کارت به «کریب» بدهید، در فاز شمارش تا سقف ۳۱ از ۱۵، ۳۱، جفت‌ها و ردیف‌ها امتیاز بگیرید و با شمارش دقیق دست‌ها و کریب، زودتر از حریف به امتیاز هدف (۱۲۱) برسید!',
  },
  rules: {
    en: [
      '2 players racing to 121 points (or configured targetScore) with rotating dealer.',
      'Each player is dealt 6 cards and discards 2 into the Dealer’s 4-card Crib; cutting a Jack as Starter awards +2 (His Heels) to the Dealer.',
      'Pegging phase: alternate playing cards up to 31 (J/Q/K = 10, A = 1), scoring 15 (+2), 31 (+2), Pairs/Triples/Quads (+2/+6/+12), Runs of 3+ (+L), and Go/Last Card (+1).',
      'Show phase counts in strict order: (1) Non-Dealer Hand, (2) Dealer Hand, (3) Dealer Crib — the instant a player reaches the target score, the match ends!',
      'Show scores: 15-sums (+2), Pairs (+2), Runs (+1/card), Flushes (4 or 5 in hand; 5 only in Crib), and His Nobs (+1).',
    ],
    fa: [
      '۲ بازیکن در رقابت تا ۱۲۱ امتیاز (یا امتیاز هدف تعیین‌شده) با چرخش نوبت دیلر.',
      'به هر بازیکن ۶ کارت داده می‌شود و هر نفر ۲ کارت به کریب دیلر می‌دهد؛ اگر کارت رو سرباز باشد دیلر +۲ امتیاز (His Heels) می‌گیرد.',
      'فاز شمارش (Pegging): بازی تا سقف ۳۱؛ امتیاز برای جمع ۱۵ (+۲)، جمع ۳۱ (+۲)، جفت/سه‌تایی/چهارتایی (+۲/+۶/+۱۲)، ردیف ۳+ و آخرین کارت/گو (+۱).',
      'فاز نمایش به ترتیب دقیق شمارش می‌شود: ۱) دست غیردیلر، ۲) دست دیلر، ۳) کریب دیلر — به محض رسیدن هر بازیکن به امتیاز هدف، بازی تمام می‌شود!',
      'امتیازهای نمایش: جمع ۱۵ (+۲)، جفت (+۲)، ردیف، رنگ (۴ یا ۵ کارت در دست؛ فقط ۵ کارت هم‌خال در کریب) و سرباز هم‌خال کارت رو (+۱).',
    ],
  },
  minPlayers: 2,
  maxPlayers: 2,
  teamPlay: false,
  offline: true,
  online: true,
  difficulty: 3,
  accent: '#bc6c25',
  minutes: 10,
  order: 39,
};

export interface CribbageState {
  readonly version: number;
  readonly players: readonly PlayerSpec[];
  readonly round: number;
  readonly dealer: number;
  readonly targetScore: number;
  readonly phase: 'discardCrib' | 'pegging' | 'roundOver' | 'matchOver';
  readonly turn: number;
  readonly starter: Card;
  readonly starterRevealed: boolean;
  readonly hands: readonly (readonly Card[])[];
  readonly showHands: readonly (readonly Card[])[];
  readonly crib: readonly Card[];
  readonly pegSeries: readonly Card[];
  readonly pegCount: number;
  readonly passedGo: readonly [boolean, boolean];
  readonly lastPegSeat: number | null;
  readonly scores: readonly number[];
  readonly winnerSeat: number | null;
  readonly seed: number | null;
}

export interface CribbageView extends BaseView {
  readonly round: number;
  readonly targetScore: number;
  readonly starter: Card | null;
  readonly pegCount: number;
  readonly pegSeries: readonly Card[];
  readonly cribCount: number;
  readonly dealer: number;
}

function dealCribbageHand(
  players: readonly PlayerSpec[],
  round: number,
  dealer: number,
  targetScore: number,
  scores: readonly number[],
  seed: number | null,
  explicitDeck?: readonly Card[],
  version = 1,
): CribbageState {
  const deck = buildDeck(deriveRoundSeed(seed, round * 397), explicitDeck);
  const hands = [sortHand(deck.slice(0, 6)), sortHand(deck.slice(6, 12))];
  const starter = deck[12]!;
  return {
    version,
    players,
    round,
    dealer,
    targetScore,
    phase: 'discardCrib',
    turn: 1 - dealer,
    starter,
    starterRevealed: false,
    hands,
    showHands: [[], []],
    crib: [],
    pegSeries: [],
    pegCount: 0,
    passedGo: [false, false],
    lastPegSeat: null,
    scores,
    winnerSeat: null,
    seed,
  };
}

function canPlayUnder31(hand: readonly Card[], pegCount: number): boolean {
  return hand.some((c) => pegCount + cribbagePegValue(c) <= 31);
}

/**
 * Scores the Show in strict Cribbage order:
 *  1. Non-Dealer's hand
 *  2. Dealer's hand
 *  3. Dealer's Crib
 * Stops immediately if either player reaches `>= targetScore`.
 */
function settleCribbageShow(
  state: CribbageState,
  currentScores: readonly number[],
  hands: readonly (readonly Card[])[],
  pegSeries: readonly Card[],
  pegCount: number,
  lastPegSeat: number,
): CribbageState {
  const scores = currentScores.slice();
  const nonDealer = 1 - state.dealer;
  const dealer = state.dealer;

  // 1. Non-Dealer counts first!
  const nonDealerPts = scoreCribbageShow(state.showHands[nonDealer]!, state.starter, false);
  scores[nonDealer]! += nonDealerPts;
  if (scores[nonDealer]! >= state.targetScore) {
    return {
      ...state,
      version: state.version + 1,
      phase: 'matchOver',
      hands,
      pegSeries,
      pegCount,
      lastPegSeat,
      scores,
      winnerSeat: nonDealer,
    };
  }

  // 2. Dealer counts hand second!
  const dealerHandPts = scoreCribbageShow(state.showHands[dealer]!, state.starter, false);
  scores[dealer]! += dealerHandPts;
  if (scores[dealer]! >= state.targetScore) {
    return {
      ...state,
      version: state.version + 1,
      phase: 'matchOver',
      hands,
      pegSeries,
      pegCount,
      lastPegSeat,
      scores,
      winnerSeat: dealer,
    };
  }

  // 3. Dealer counts Crib third!
  const cribPts = scoreCribbageShow(state.crib, state.starter, true);
  scores[dealer]! += cribPts;
  if (scores[dealer]! >= state.targetScore) {
    return {
      ...state,
      version: state.version + 1,
      phase: 'matchOver',
      hands,
      pegSeries,
      pegCount,
      lastPegSeat,
      scores,
      winnerSeat: dealer,
    };
  }

  // Neither player reached targetScore -> transition to roundOver for next hand!
  return {
    ...state,
    version: state.version + 1,
    phase: 'roundOver',
    hands,
    pegSeries: [],
    pegCount: 0,
    passedGo: [false, false],
    lastPegSeat,
    scores,
  };
}

export const cribbageGame: GameDefinition<CribbageState, CribbageView> = {
  meta: CRIBBAGE_META,

  create(options: CreateOptions): CribbageState {
    if (options.players.length !== 2) throw new Error('Cribbage is a 2-player game');
    const targetScore = options.targetScore ?? 121;
    return dealCribbageHand(
      options.players,
      1,
      0,
      targetScore,
      [0, 0],
      options.seed ?? null,
      options.deck,
      1,
    );
  },

  legalActions(state: CribbageState, seat: number): readonly GameAction[] {
    if (seat < 0 || seat >= 2) return [];
    if (state.phase === 'roundOver') return [{ type: 'nextRound' }];
    if (state.phase === 'matchOver' || state.turn !== seat) return [];

    const hand = state.hands[seat]!;
    if (state.phase === 'discardCrib') {
      return hand.map((c) => ({ type: 'discard', cardId: c.id }));
    }
    if (state.phase === 'pegging') {
      const fitting = hand.filter((c) => state.pegCount + cribbagePegValue(c) <= 31);
      if (fitting.length > 0) {
        return fitting.map((c) => ({ type: 'playCard', cardId: c.id }));
      }
      return [{ type: 'pass' }];
    }
    return [];
  },

  act(state: CribbageState, seat: number, action: GameAction): ApplyResult<CribbageState> {
    if (seat < 0 || seat >= 2) return fail('INVALID_SEAT', 'Invalid seat index');
    if (state.phase === 'matchOver') return fail('GAME_OVER', 'The match has already finished');

    if (action.type === 'nextRound' || action.type === 'nextDeal') {
      if (state.phase !== 'roundOver') return fail('WRONG_PHASE', 'Hand is not over');
      const nextDealer = 1 - state.dealer;
      return ok(
        dealCribbageHand(
          state.players,
          state.round + 1,
          nextDealer,
          state.targetScore,
          state.scores,
          state.seed,
          undefined,
          state.version + 1,
        ),
        [{ type: 'cribbage.nextRound', round: state.round + 1, dealer: nextDealer }],
      );
    }

    if (state.turn !== seat) return fail('NOT_YOUR_TURN', 'It is not your turn');

    // 1. Crib Discard Phase
    if (state.phase === 'discardCrib') {
      if (action.type !== 'discard') {
        return fail('UNKNOWN_ACTION', 'Expected discard action during crib phase');
      }
      const cardId = String(action.cardId ?? '');
      const hand = state.hands[seat]!;
      if (!hasCard(hand, cardId)) return fail('CARD_NOT_IN_HAND', 'Card is not in your hand');
      const card = hand.find((c) => c.id === cardId)!;
      const hands = state.hands.map((h, i) => (i === seat ? removeCard(h, cardId) : h.slice()));
      const crib = [...state.crib, card];

      if (hands[seat]!.length > 4) {
        return ok(
          {
            ...state,
            version: state.version + 1,
            hands,
            crib,
            turn: seat,
          },
          [{ type: 'cribbage.discarded', seat, cardId }],
        );
      }

      const other = 1 - seat;
      if (hands[other]!.length > 4) {
        return ok(
          {
            ...state,
            version: state.version + 1,
            hands,
            crib,
            turn: other,
          },
          [{ type: 'cribbage.discarded', seat, cardId }],
        );
      }

      // All 4 crib cards discarded -> cut Starter card and check His Heels (Jack = +2 to dealer)!
      const scores = state.scores.slice();
      if (state.starter.rank === 'J') {
        scores[state.dealer]! += 2;
        if (scores[state.dealer]! >= state.targetScore) {
          return ok(
            {
              ...state,
              version: state.version + 1,
              phase: 'matchOver',
              starterRevealed: true,
              hands,
              showHands: [hands[0]!.slice(), hands[1]!.slice()],
              crib,
              scores,
              winnerSeat: state.dealer,
            },
            [{ type: 'cribbage.hisHeelsWon', dealer: state.dealer, scores }],
          );
        }
      }

      return ok(
        {
          ...state,
          version: state.version + 1,
          phase: 'pegging',
          turn: 1 - state.dealer,
          starterRevealed: true,
          hands,
          showHands: [hands[0]!.slice(), hands[1]!.slice()],
          crib,
          pegSeries: [],
          pegCount: 0,
          passedGo: [false, false],
          scores,
        },
        [{ type: 'cribbage.peggingStarted', starter: state.starter.id, scores }],
      );
    }

    // 2. Pegging Phase
    const other = 1 - seat;
    if (action.type === 'pass') {
      if (canPlayUnder31(state.hands[seat]!, state.pegCount)) {
        return fail('MUST_PLAY', 'You hold a card that fits within 31');
      }

      const passedGo: [boolean, boolean] = [
        seat === 0 ? true : state.passedGo[0],
        seat === 1 ? true : state.passedGo[1],
      ];

      // If opponent can still play under 31, pass turn to opponent so they can play additional cards!
      if (!passedGo[other] && canPlayUnder31(state.hands[other]!, state.pegCount)) {
        return ok(
          {
            ...state,
            version: state.version + 1,
            passedGo,
            turn: other,
          },
          [{ type: 'cribbage.go', seat }],
        );
      }

      // Neither player can play under 31 -> award +1 for Go to lastPegSeat and reset count to 0
      const scores = state.scores.slice();
      const goWinner = state.lastPegSeat ?? other;
      scores[goWinner]! += 1;
      if (scores[goWinner]! >= state.targetScore) {
        return ok(
          {
            ...state,
            version: state.version + 1,
            phase: 'matchOver',
            scores,
            winnerSeat: goWinner,
          },
          [{ type: 'cribbage.goPeggedOut', winner: goWinner, scores }],
        );
      }

      const nextLeader = state.hands[1 - goWinner]!.length > 0 ? 1 - goWinner : goWinner;
      return ok(
        {
          ...state,
          version: state.version + 1,
          pegSeries: [],
          pegCount: 0,
          passedGo: [false, false],
          scores,
          turn: nextLeader,
        },
        [{ type: 'cribbage.goReset', goWinner, scores }],
      );
    }

    if (action.type !== 'playCard' && action.type !== 'play') {
      return fail('UNKNOWN_ACTION', `Unknown Cribbage action "${action.type}"`);
    }

    const cardId = String(action.cardId ?? '');
    const hand = state.hands[seat]!;
    if (!hasCard(hand, cardId)) return fail('CARD_NOT_IN_HAND', 'Card is not in your hand');
    const card = hand.find((c) => c.id === cardId)!;
    const val = cribbagePegValue(card);
    if (state.pegCount + val > 31) {
      return fail('EXCEEDS_31', 'Playing this card would exceed 31');
    }

    const hands = state.hands.map((h, i) => (i === seat ? removeCard(h, cardId) : h.slice()));
    const breakdown = scoreCribbagePegPlay(state.pegSeries, card);
    let pegCount = breakdown.newCount;
    let pegSeries: readonly Card[] = [...state.pegSeries, card];
    let earned = breakdown.points;

    const allEmpty = hands[0]!.length === 0 && hands[1]!.length === 0;
    const otherCanFit = canPlayUnder31(hands[other]!, pegCount);
    const selfCanFit = canPlayUnder31(hands[seat]!, pegCount);

    // If this was the final card of pegging (allEmpty) OR opponent already called Go and we can't fit more
    const autoGoAward =
      pegCount < 31 && (allEmpty || (state.passedGo[other] && !selfCanFit));
    if (autoGoAward) {
      earned += 1; // +1 for Last Card / Go completion
    }

    const scores = state.scores.map((s, i) => (i === seat ? s + earned : s));

    // Check immediate peg-out during pegging!
    if (scores[seat]! >= state.targetScore) {
      return ok(
        {
          ...state,
          version: state.version + 1,
          phase: 'matchOver',
          hands,
          pegSeries,
          pegCount,
          lastPegSeat: seat,
          scores,
          winnerSeat: seat,
        },
        [{ type: 'cribbage.peggedOut', winner: seat, scores }],
      );
    }

    if (allEmpty) {
      return ok(
        settleCribbageShow(state, scores, hands, pegSeries, pegCount, seat),
        [{ type: 'cribbage.showCompleted', scores }],
      );
    }

    let passedGo: [boolean, boolean] = [state.passedGo[0], state.passedGo[1]];
    let nextTurn = other;

    if (pegCount === 31 || autoGoAward) {
      pegCount = 0;
      pegSeries = [];
      passedGo = [false, false];
      nextTurn = hands[other]!.length > 0 ? other : seat;
    } else if (hands[other]!.length === 0) {
      passedGo = [other === 0 ? true : passedGo[0], other === 1 ? true : passedGo[1]];
      nextTurn = seat;
    } else if (passedGo[other]) {
      nextTurn = seat;
    } else if (!otherCanFit) {
      // Opponent holds cards > 31 - pegCount and hasn't called Go yet -> opponent's turn to call Go (pass)
      nextTurn = other;
    }

    return ok(
      {
        ...state,
        version: state.version + 1,
        hands,
        pegSeries,
        pegCount,
        passedGo,
        lastPegSeat: seat,
        scores,
        turn: nextTurn,
      },
      [{ type: 'cribbage.pegged', seat, cardId, pegCount, earned }],
    );
  },

  outcome(state: CribbageState): Outcome | null {
    if (state.phase !== 'matchOver') return null;
    const winners =
      state.winnerSeat !== null
        ? [state.winnerSeat]
        : state.scores
            .map((s, idx) => (s === Math.max(...state.scores) ? idx : -1))
            .filter((idx) => idx >= 0);
    const names = winners.map((w) => state.players[w]?.name ?? `#${w + 1}`).join(', ');
    return {
      winners,
      byTeam: false,
      scores: state.scores,
      summary: {
        en: `${names} wins Cribbage (${state.scores[0]} – ${state.scores[1]} pegs)!`,
        fa: `${names} با نتیجه (${state.scores[0]} بر ${state.scores[1]}) برنده کریباج شد!`,
      },
    };
  },

  view(state: CribbageState, seat: number): CribbageView {
    const hand = seat >= 0 && seat < 2 ? state.hands[seat] : [];
    const legal = this.legalActions(state, seat);
    const starter = state.starterRevealed ? state.starter : null;
    const status =
      state.phase === 'matchOver'
        ? this.outcome(state)!.summary
        : state.phase === 'roundOver'
          ? {
              en: `Hand ${state.round} complete (${state.scores[0]} – ${state.scores[1]} / ${state.targetScore}) · Deal next hand`,
              fa: `دست ${state.round} پایان یافت (${state.scores[0]} – ${state.scores[1]} از ${state.targetScore}) · شروع دست بعد`,
            }
          : state.phase === 'discardCrib'
            ? {
                en: `Hand ${state.round} · Crib (${state.crib.length}/4) · ${state.players[state.turn]?.name ?? ''} to discard to Crib`,
                fa: `دست ${state.round} · گهواره (${state.crib.length}/4) · نوبت ${state.players[state.turn]?.name ?? ''} برای ارسال کارت به کریب`,
              }
            : {
                en: `Pegging: ${state.pegCount}/31 · Starter: ${state.starter.rank} · ${state.players[state.turn]?.name ?? ''}'s turn`,
                fa: `مجموع شمارش: ${state.pegCount}/31 · کارت رو: ${state.starter.rank} · نوبت ${state.players[state.turn]?.name ?? ''}`,
              };

    return {
      gameId: 'cribbage',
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
        badge: idx === state.dealer ? { en: 'Dealer', fa: 'دیلر' } : null,
        label: {
          en: `${state.scores[idx]} / ${state.targetScore} pegs`,
          fa: `${state.scores[idx]} از ${state.targetScore} امتیاز`,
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
      starter,
      pegCount: state.pegCount,
      pegSeries: state.pegSeries,
      cribCount: state.crib.length,
      dealer: state.dealer,
    };
  },

  ai(state: CribbageState, seat: number, difficulty: Difficulty, rng: () => number): GameAction | null {
    const view = this.view(state, seat);
    if (view.legal.length === 0) return null;
    if (view.legal[0]!.type === 'nextRound') return view.legal[0]!;
    if (difficulty === 'easy') {
      return view.legal[Math.floor(rng() * view.legal.length)]!;
    }
    if (view.phase === 'discardCrib') {
      // Pick the card to discard that leaves the highest-value remaining hand
      let bestAct = view.legal[0]!;
      let bestVal = -Infinity;
      for (const act of view.legal) {
        if (act.type !== 'discard') continue;
        const remaining = removeCard(view.hand, String(act.cardId));
        // Score 4-card subsets using the first remaining card as a proxy starter
        const val =
          remaining.length >= 4
            ? scoreCribbageShow(remaining.slice(0, 4), remaining[remaining.length - 1]!, false)
            : 0;
        if (val > bestVal) {
          bestVal = val;
          bestAct = act;
        }
      }
      return bestAct;
    }
    if (view.phase === 'pegging') {
      let bestAct = view.legal[0]!;
      let bestPts = -1;
      for (const act of view.legal) {
        if (act.type !== 'playCard') continue;
        const c = view.hand.find((h) => h.id === act.cardId);
        if (!c) continue;
        const { points } = scoreCribbagePegPlay(view.pegSeries, c);
        if (points > bestPts) {
          bestPts = points;
          bestAct = act;
        }
      }
      return bestAct;
    }
    return view.legal[0]!;
  },

  serialize(state: CribbageState): unknown {
    return clone(state);
  },

  deserialize(data: unknown): CribbageState {
    return clone(data as CribbageState);
  },
};
