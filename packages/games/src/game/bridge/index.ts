/**
 * Contract Bridge — standard 4-player partnership Bridge (North–South vs East–West).
 *
 * Rules & Gameplay:
 *  - Four seats: South (0), West (1), North (2), East (3). Partnerships:
 *    North–South (seats 0 & 2, Team 0) and East–West (seats 1 & 3, Team 1).
 *  - Deal 13 cards to each player from a standard 52-card deck.
 *  - Explicit auction state machine (`phase: 'auction'`):
 *    - Supports `pass`, suit/notrump bids (`level: 1..7`, `strain: clubs < diamonds < hearts < spades < notrump`),
 *      `double` (X), and `redouble` (XX).
 *    - Auction ends after 4 opening passes (passed-out deal) or 3 consecutive
 *      passes following any bid.
 *    - Declarer is the first partner of the winning partnership who bid the
 *      contract strain; opening leader is `(declarer + 1) % 4`; dummy is
 *      `(declarer + 2) % 4`.
 *  - Play phase (`phase: 'playing'`):
 *    - Opening lead by `(declarer + 1) % 4`.
 *    - Dummy's hand remains concealed during the auction and before the opening
 *      lead; once the opening lead is played, dummy's hand is exposed publicly.
 *    - Players must follow the led suit if able; tricks are won by the highest
 *      card of the trump suit (if any) or the highest card of the led suit.
 *  - Duplicate/Chicago Contract Scoring (`calculateBridgeScore`):
 *    - Trick points, part-score (+50) / game bonuses (+300 NV / +500 V),
 *      double/redouble insult bonuses (+50 / +100), overtricks, small/grand
 *      slam bonuses (+500/+750 and +1000/+1500), and undertrick penalties.
 */
import type { Card, Suit } from '@cardarena/rules-engine';
import { buildDeck, clone, deriveRoundSeed, hasCard, removeCard, sortHand } from '../../shared/cards.js';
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

export type BridgeStrain = 'clubs' | 'diamonds' | 'hearts' | 'spades' | 'notrump';
export type BridgePhase = 'auction' | 'playing' | 'roundOver' | 'matchOver';

export const BRIDGE_STRAINS: readonly BridgeStrain[] = [
  'clubs',
  'diamonds',
  'hearts',
  'spades',
  'notrump',
];

export interface BridgeCall {
  readonly seat: number;
  readonly callType: 'pass' | 'bid' | 'double' | 'redouble';
  readonly level?: number;
  readonly strain?: BridgeStrain;
}

export interface BridgeContract {
  readonly level: number;
  readonly strain: BridgeStrain;
  readonly doubled: 0 | 1 | 2; // 0 = undoubled, 1 = doubled (X), 2 = redoubled (XX)
  readonly declarer: number;
  readonly dummy: number;
  readonly openingLeader: number;
  readonly declaringTeam: 0 | 1;
}

export interface BridgeTrickPlay {
  readonly seat: number;
  readonly card: Card;
}

export interface BridgeScoreBreakdown {
  readonly declaringTeam: 0 | 1;
  readonly targetTricks: number;
  readonly declarerTricks: number;
  readonly made: boolean;
  readonly trickScore: number;
  readonly bonusScore: number;
  readonly overtrickScore: number;
  readonly slamBonus: number;
  readonly penaltyScore: number;
  readonly teamDelta: readonly [number, number];
}

export interface BridgeState {
  readonly version: number;
  readonly phase: BridgePhase;
  readonly players: readonly PlayerSpec[];
  readonly round: number;
  readonly totalRounds: number;
  readonly dealer: number;
  readonly turn: number | null;
  readonly hands: readonly (readonly Card[])[];
  readonly vulnerable: readonly [boolean, boolean];
  readonly auctionHistory: readonly BridgeCall[];
  readonly highestBid: { readonly seat: number; readonly level: number; readonly strain: BridgeStrain } | null;
  readonly doubled: 0 | 1 | 2;
  readonly consecutivePasses: number;
  readonly firstStrainBidder: Readonly<Record<string, number>>;
  readonly contract: BridgeContract | null;
  readonly openingLeadMade: boolean;
  readonly trick: readonly BridgeTrickPlay[];
  readonly ledSuit: Suit | null;
  readonly lastTrick: {
    readonly plays: readonly BridgeTrickPlay[];
    readonly winner: number;
  } | null;
  readonly tricksBySeat: readonly [number, number, number, number];
  readonly tricksByTeam: readonly [number, number];
  readonly scores: readonly [number, number];
  readonly lastScoreBreakdown: BridgeScoreBreakdown | null;
  readonly lastSummary: LocalizedText | null;
  readonly seed: number | null;
  readonly baseSeed: number | null;
}

export interface BridgeView extends BaseView {
  readonly round: number;
  readonly totalRounds: number;
  readonly dealer: number;
  readonly vulnerable: readonly [boolean, boolean];
  readonly auctionHistory: readonly BridgeCall[];
  readonly highestBid: { readonly seat: number; readonly level: number; readonly strain: BridgeStrain } | null;
  readonly doubled: 0 | 1 | 2;
  readonly contract: BridgeContract | null;
  readonly trumpSuit: Suit | null;
  readonly openingLeadMade: boolean;
  /** Dummy's hand is exposed ONLY after the opening lead has been played. */
  readonly dummyHand: readonly Card[] | null;
  readonly trick: readonly BridgeTrickPlay[];
  readonly ledSuit: Suit | null;
  readonly lastTrick: {
    readonly plays: readonly BridgeTrickPlay[];
    readonly winner: number;
  } | null;
  readonly tricksBySeat: readonly [number, number, number, number];
  readonly tricksByTeam: readonly [number, number];
  readonly lastScoreBreakdown: BridgeScoreBreakdown | null;
  readonly legalCardIds: readonly string[];
}

export function bridgeStrainRank(strain: BridgeStrain): number {
  return BRIDGE_STRAINS.indexOf(strain);
}

export function isHigherBridgeBid(
  level: number,
  strain: BridgeStrain,
  current: { readonly level: number; readonly strain: BridgeStrain } | null,
): boolean {
  if (level < 1 || level > 7) return false;
  if (!BRIDGE_STRAINS.includes(strain)) return false;
  if (!current) return true;
  if (level !== current.level) return level > current.level;
  return bridgeStrainRank(strain) > bridgeStrainRank(current.strain);
}

/**
 * Calculate standard Duplicate/Chicago Contract Bridge score for a completed deal.
 */
export function calculateBridgeScore(
  contract: BridgeContract,
  declarerTricks: number,
  vulnerable: boolean,
): BridgeScoreBreakdown {
  const targetTricks = 6 + contract.level;
  const made = declarerTricks >= targetTricks;
  const mult = contract.doubled === 2 ? 4 : contract.doubled === 1 ? 2 : 1;

  if (made) {
    const oddTricks = contract.level;
    let rawTrickScore = 0;
    if (contract.strain === 'clubs' || contract.strain === 'diamonds') {
      rawTrickScore = oddTricks * 20;
    } else if (contract.strain === 'hearts' || contract.strain === 'spades') {
      rawTrickScore = oddTricks * 30;
    } else {
      rawTrickScore = 40 + (oddTricks - 1) * 30;
    }
    const trickScore = rawTrickScore * mult;
    const gameOrPartBonus = trickScore >= 100 ? (vulnerable ? 500 : 300) : 50;
    const insultBonus = contract.doubled === 2 ? 100 : contract.doubled === 1 ? 50 : 0;
    const bonusScore = gameOrPartBonus + insultBonus;

    const overtricks = declarerTricks - targetTricks;
    let overtrickScore = 0;
    if (overtricks > 0) {
      if (contract.doubled === 0) {
        const perTrick = contract.strain === 'clubs' || contract.strain === 'diamonds' ? 20 : 30;
        overtrickScore = overtricks * perTrick;
      } else if (contract.doubled === 1) {
        overtrickScore = overtricks * (vulnerable ? 200 : 100);
      } else {
        overtrickScore = overtricks * (vulnerable ? 400 : 200);
      }
    }

    let slamBonus = 0;
    if (contract.level === 6) {
      slamBonus = vulnerable ? 750 : 500;
    } else if (contract.level === 7) {
      slamBonus = vulnerable ? 1500 : 1000;
    }

    const total = trickScore + bonusScore + overtrickScore + slamBonus;
    const teamDelta: [number, number] =
      contract.declaringTeam === 0 ? [total, 0] : [0, total];

    return {
      declaringTeam: contract.declaringTeam,
      targetTricks,
      declarerTricks,
      made: true,
      trickScore,
      bonusScore,
      overtrickScore,
      slamBonus,
      penaltyScore: 0,
      teamDelta,
    };
  }

  // Defeated contract: undertricks awarded to defenders
  const undertricks = targetTricks - declarerTricks;
  let penaltyScore = 0;
  if (contract.doubled === 0) {
    penaltyScore = undertricks * (vulnerable ? 100 : 50);
  } else {
    let doubledPenalty = 0;
    for (let u = 1; u <= undertricks; u += 1) {
      if (vulnerable) {
        doubledPenalty += u === 1 ? 200 : 300;
      } else {
        doubledPenalty += u === 1 ? 100 : u <= 3 ? 200 : 300;
      }
    }
    penaltyScore = contract.doubled === 2 ? doubledPenalty * 2 : doubledPenalty;
  }

  const teamDelta: [number, number] =
    contract.declaringTeam === 0 ? [0, penaltyScore] : [penaltyScore, 0];

  return {
    declaringTeam: contract.declaringTeam,
    targetTricks,
    declarerTricks,
    made: false,
    trickScore: 0,
    bonusScore: 0,
    overtrickScore: 0,
    slamBonus: 0,
    penaltyScore,
    teamDelta,
  };
}

function vulnerabilityForRound(round: number): [boolean, boolean] {
  switch ((round - 1) % 4) {
    case 0:
      return [false, false];
    case 1:
      return [true, false];
    case 2:
      return [false, true];
    default:
      return [true, true];
  }
}

function startBridgeDeal(
  players: readonly PlayerSpec[],
  round: number,
  totalRounds: number,
  dealer: number,
  scores: readonly [number, number],
  baseSeed: number | null,
  explicitDeck?: readonly Card[],
  version = 1,
): BridgeState {
  const seed = deriveRoundSeed(baseSeed, round * 53);
  const deck = buildDeck(seed, explicitDeck);
  const hands: Card[][] = [[], [], [], []];
  for (let i = 0; i < 52; i += 1) {
    hands[(dealer + 1 + i) % 4]!.push(deck[i]!);
  }
  const sortedHands = hands.map((h) => sortHand(h));

  return {
    version,
    phase: 'auction',
    players,
    round,
    totalRounds,
    dealer,
    turn: dealer,
    hands: sortedHands,
    vulnerable: vulnerabilityForRound(round),
    auctionHistory: [],
    highestBid: null,
    doubled: 0,
    consecutivePasses: 0,
    firstStrainBidder: {},
    contract: null,
    openingLeadMade: false,
    trick: [],
    ledSuit: null,
    lastTrick: null,
    tricksBySeat: [0, 0, 0, 0],
    tricksByTeam: [0, 0],
    scores,
    lastScoreBreakdown: null,
    lastSummary: null,
    seed: baseSeed,
    baseSeed,
  };
}

function resolveBridgeTrickWinner(
  plays: readonly BridgeTrickPlay[],
  trumpSuit: Suit | null,
): number {
  const ledSuit = plays[0]!.card.suit;
  let best = plays[0]!;
  for (let i = 1; i < plays.length; i += 1) {
    const candidate = plays[i]!;
    const bestIsTrump = trumpSuit !== null && best.card.suit === trumpSuit;
    const candIsTrump = trumpSuit !== null && candidate.card.suit === trumpSuit;
    if (candIsTrump && !bestIsTrump) {
      best = candidate;
    } else if (candIsTrump && bestIsTrump && candidate.card.value > best.card.value) {
      best = candidate;
    } else if (!bestIsTrump && candidate.card.suit === ledSuit && candidate.card.value > best.card.value) {
      best = candidate;
    }
  }
  return best.seat;
}

function evaluateBridgeHcp(hand: readonly Card[]): number {
  let hcp = 0;
  for (const c of hand) {
    if (c.rank === 'A') hcp += 4;
    else if (c.rank === 'K') hcp += 3;
    else if (c.rank === 'Q') hcp += 2;
    else if (c.rank === 'J') hcp += 1;
  }
  return hcp;
}

const SEAT_COMPASS = ['South', 'West', 'North', 'East'] as const;
const SEAT_COMPASS_FA = ['جنوب', 'غرب', 'شمال', 'شرق'] as const;

const meta: GameMeta = {
  id: 'bridge',
  name: { en: 'Contract Bridge', fa: 'بریج قراردادی' },
  tagline: {
    en: 'Four-player partnership auction, exposed dummy hand & duplicate contract scoring.',
    fa: 'مزایده چهارنفره تیمی، نمایش دست دامی (Dummy) و امتیازدهی استاندارد بریج.',
  },
  description: {
    en: 'The world’s premier partnership trick-taking game. North–South and East–West compete in a structured 1-to-7 auction across Clubs, Diamonds, Hearts, Spades, and No-Trump, followed by 13 tricks with an exposed Dummy.',
    fa: 'شاهکار بازی‌های ورق تیمی جهان. تیم‌های شمال–جنوب و شرق–غرب در مزایده سطح ۱ تا ۷ (گشنیز، خشت، دل، پیک و بدون حکم) رقابت می‌کنند و سپس ۱۳ دست با نمایش دست دامی بازی می‌شود.',
  },
  rules: {
    en: [
      'Four players in two partnerships: North–South (seats 0 & 2) vs East–West (seats 1 & 3).',
      'Auction: bid 1♣ through 7NT, Pass, Double (X), or Redouble (XX). Three consecutive passes after a bid end the auction.',
      'Declarer is the first partner of the winning team to have bid the contract strain; player to Declarer’s left makes the opening lead.',
      'After the opening lead, Dummy’s hand is exposed on the table.',
      'Scoring includes trick points, game/part-score bonuses, overtricks, slam bonuses, and undertrick penalties.',
    ],
    fa: [
      'چهار بازیکن در دو تیم: شمال–جنوب (صندلی‌های ۰ و ۲) در برابر شرق–غرب (صندلی‌های ۱ و ۳).',
      'مزایده: پیشنهاد از ۱ گشنیز تا ۷ بدون حکم، پاس، دابل (X) یا ریدابل (XX). سه پاس متوالی پس از یک پیشنهاد، قرارداد را نهایی می‌کند.',
      'اعلام‌کننده (Declarer) اولین یار تیم برنده است که خال قرارداد را پیشنهاد داده است؛ نفر سمت چپ او کارت اول را بازی می‌کند.',
      'بلافاصله پس از بازی شدن اولین کارت، دست دامی (Dummy) روی میز رو می‌شود.',
      'امتیازدهی شامل امتیاز دست‌ها، پاداش گیم/پارت‌اسکور، اضافه دست، پاداش اسلم و جریمه دست‌های کسری است.',
    ],
  },
  minPlayers: 4,
  maxPlayers: 4,
  teamPlay: true,
  offline: true,
  online: true,
  difficulty: 3,
  accent: '#2c6e91',
  minutes: 15,
  order: 42,
};

export const bridgeGame: GameDefinition<BridgeState, BridgeView> = {
  meta,

  create(options: CreateOptions): BridgeState {
    const { players } = options;
    if (players.length !== 4) {
      throw new Error('Contract Bridge requires exactly 4 players');
    }
    const totalRounds = Number(options.targetScore ?? options.options?.totalRounds ?? 2);
    const baseSeed = typeof options.seed === 'number' ? options.seed : null;
    return startBridgeDeal(players, 1, totalRounds, 0, [0, 0], baseSeed, options.deck, 1);
  },

  legalActions(state: BridgeState, seat: number): readonly GameAction[] {
    if (seat < 0 || seat >= 4) return [];
    if (state.phase === 'matchOver') return [];
    if (state.phase === 'roundOver') {
      return [{ type: 'nextRound' }];
    }

    if (state.phase === 'auction') {
      if (state.turn !== seat) return [];
      const actions: GameAction[] = [{ type: 'bridgeBid', callType: 'pass' }];
      if (state.highestBid) {
        const oppBid = state.highestBid.seat % 2 !== seat % 2;
        if (oppBid && state.doubled === 0) {
          actions.push({ type: 'bridgeBid', callType: 'double' });
        }
        if (!oppBid && state.doubled === 1) {
          actions.push({ type: 'bridgeBid', callType: 'redouble' });
        }
      }
      for (let level = 1; level <= 7; level += 1) {
        for (const strain of BRIDGE_STRAINS) {
          if (isHigherBridgeBid(level, strain, state.highestBid)) {
            actions.push({ type: 'bridgeBid', callType: 'bid', level, strain });
          }
        }
      }
      return actions;
    }

    if (state.phase === 'playing') {
      const dummySeat = state.contract?.dummy ?? -1;
      const declarerSeat = state.contract?.declarer ?? -1;
      const isActingSeat =
        state.turn === seat || (state.turn === dummySeat && seat === declarerSeat);
      if (!isActingSeat || state.turn === null) return [];

      const activeHand = state.hands[state.turn]!;
      if (state.ledSuit) {
        const inSuit = activeHand.filter((c) => c.suit === state.ledSuit);
        if (inSuit.length > 0) {
          return inSuit.map((c) => ({ type: 'play', cardId: c.id }));
        }
      }
      return activeHand.map((c) => ({ type: 'play', cardId: c.id }));
    }

    return [];
  },

  act(state: BridgeState, seat: number, action: GameAction): ApplyResult<BridgeState> {
    if (seat < 0 || seat >= 4) {
      return fail('INVALID_SEAT', 'Invalid seat index');
    }
    if (state.phase === 'matchOver') {
      return fail('GAME_OVER', 'Match is already complete');
    }

    if (action.type === 'nextRound') {
      if (state.phase !== 'roundOver') {
        return fail('WRONG_PHASE', 'Deal is still in progress');
      }
      return ok(
        startBridgeDeal(
          state.players,
          state.round + 1,
          state.totalRounds,
          (state.dealer + 1) % 4,
          state.scores,
          state.baseSeed,
          undefined,
          state.version + 1,
        ),
        [{ type: 'roundStarted', round: state.round + 1 }],
      );
    }

    if (state.phase === 'auction') {
      if (state.turn !== seat) {
        return fail('NOT_YOUR_TURN', 'It is not your turn to bid');
      }
      if (action.type !== 'bridgeBid' && action.type !== 'pass') {
        return fail('UNKNOWN_ACTION', `Expected bridgeBid during auction, got ${action.type}`);
      }

      const callType =
        action.type === 'pass'
          ? 'pass'
          : (action.callType as 'pass' | 'bid' | 'double' | 'redouble');

      if (callType === 'pass') {
        const nextPasses = state.consecutivePasses + 1;
        const nextHistory: BridgeCall[] = [...state.auctionHistory, { seat, callType: 'pass' }];

        // 4 opening passes => passed-out deal
        if (state.highestBid === null && nextPasses >= 4) {
          const isMatchOver = state.round >= state.totalRounds;
          return ok(
            {
              ...state,
              version: state.version + 1,
              phase: isMatchOver ? 'matchOver' : 'roundOver',
              turn: null,
              auctionHistory: nextHistory,
              consecutivePasses: nextPasses,
              lastSummary: {
                en: 'All four players passed — deal passed out (0 points).',
                fa: 'هر چهار بازیکن پاس دادند — دست بدون قرارداد پایان یافت (۰ امتیاز).',
              },
            },
            [{ type: 'passedOut' }],
          );
        }

        // 3 consecutive passes after a bid => contract established
        if (state.highestBid !== null && nextPasses >= 3) {
          const declaringTeam = (state.highestBid.seat % 2) as 0 | 1;
          const strainKey = `${declaringTeam}:${state.highestBid.strain}`;
          const declarer = state.firstStrainBidder[strainKey] ?? state.highestBid.seat;
          const dummy = (declarer + 2) % 4;
          const openingLeader = (declarer + 1) % 4;
          const contract: BridgeContract = {
            level: state.highestBid.level,
            strain: state.highestBid.strain,
            doubled: state.doubled,
            declarer,
            dummy,
            openingLeader,
            declaringTeam,
          };
          return ok(
            {
              ...state,
              version: state.version + 1,
              phase: 'playing',
              turn: openingLeader,
              auctionHistory: nextHistory,
              consecutivePasses: nextPasses,
              contract,
              openingLeadMade: false,
            },
            [{ type: 'contractEstablished', contract }],
          );
        }

        return ok(
          {
            ...state,
            version: state.version + 1,
            turn: (seat + 1) % 4,
            auctionHistory: nextHistory,
            consecutivePasses: nextPasses,
          },
          [{ type: 'bridgeBid', seat, callType: 'pass' }],
        );
      }

      if (callType === 'double') {
        if (!state.highestBid || state.highestBid.seat % 2 === seat % 2 || state.doubled !== 0) {
          return fail('ILLEGAL_MOVE', 'Double is only legal against an undoubled opponent bid');
        }
        return ok(
          {
            ...state,
            version: state.version + 1,
            turn: (seat + 1) % 4,
            doubled: 1,
            consecutivePasses: 0,
            auctionHistory: [...state.auctionHistory, { seat, callType: 'double' }],
          },
          [{ type: 'bridgeBid', seat, callType: 'double' }],
        );
      }

      if (callType === 'redouble') {
        if (!state.highestBid || state.highestBid.seat % 2 !== seat % 2 || state.doubled !== 1) {
          return fail('ILLEGAL_MOVE', 'Redouble is only legal when your partnership bid has been doubled');
        }
        return ok(
          {
            ...state,
            version: state.version + 1,
            turn: (seat + 1) % 4,
            doubled: 2,
            consecutivePasses: 0,
            auctionHistory: [...state.auctionHistory, { seat, callType: 'redouble' }],
          },
          [{ type: 'bridgeBid', seat, callType: 'redouble' }],
        );
      }

      if (callType === 'bid') {
        const level = Number(action.level);
        const strain = action.strain as BridgeStrain;
        if (!isHigherBridgeBid(level, strain, state.highestBid)) {
          return fail('ILLEGAL_MOVE', 'Bid must be higher than the current highest bid');
        }
        const team = seat % 2;
        const key = `${team}:${strain}`;
        const nextFirst = { ...state.firstStrainBidder };
        if (nextFirst[key] === undefined) {
          nextFirst[key] = seat;
        }
        return ok(
          {
            ...state,
            version: state.version + 1,
            turn: (seat + 1) % 4,
            highestBid: { seat, level, strain },
            doubled: 0,
            consecutivePasses: 0,
            firstStrainBidder: nextFirst,
            auctionHistory: [...state.auctionHistory, { seat, callType: 'bid', level, strain }],
          },
          [{ type: 'bridgeBid', seat, callType: 'bid', level, strain }],
        );
      }

      return fail('UNKNOWN_ACTION', 'Invalid auction call');
    }

    if (state.phase === 'playing') {
      if (action.type !== 'play' && action.type !== 'playCard') {
        return fail('UNKNOWN_ACTION', `Unsupported play action ${action.type}`);
      }
      const contract = state.contract!;
      const activeSeat = state.turn;
      if (activeSeat === null) {
        return fail('INVALID_STATE', 'No active seat');
      }
      if (seat !== activeSeat && !(activeSeat === contract.dummy && seat === contract.declarer)) {
        return fail('NOT_YOUR_TURN', 'It is not your turn to play');
      }

      const cardId = String(action.cardId ?? '');
      const hand = state.hands[activeSeat]!;
      if (!hasCard(hand, cardId)) {
        return fail('CARD_NOT_IN_HAND', 'Selected card is not in the active hand');
      }
      const card = hand.find((c) => c.id === cardId)!;
      if (state.ledSuit && card.suit !== state.ledSuit && hand.some((c) => c.suit === state.ledSuit)) {
        return fail('MUST_FOLLOW_SUIT', `Must follow led suit (${state.ledSuit})`);
      }

      const nextHands = state.hands.map((h, s) => (s === activeSeat ? removeCard(h, cardId) : h));
      const nextTrick: BridgeTrickPlay[] = [...state.trick, { seat: activeSeat, card }];
      const nextLedSuit = state.ledSuit ?? card.suit;
      const openingLeadMade = true;

      if (nextTrick.length < 4) {
        return ok(
          {
            ...state,
            version: state.version + 1,
            hands: nextHands,
            trick: nextTrick,
            ledSuit: nextLedSuit,
            openingLeadMade,
            turn: (activeSeat + 1) % 4,
          },
          [{ type: 'cardPlayed', seat: activeSeat, card }],
        );
      }

      // Resolve completed 4-card trick
      const trumpSuit: Suit | null =
        contract.strain === 'notrump' ? null : (contract.strain as Suit);
      const winner = resolveBridgeTrickWinner(nextTrick, trumpSuit);
      const winnerTeam = (winner % 2) as 0 | 1;

      const nextTricksBySeat = [...state.tricksBySeat] as [number, number, number, number];
      nextTricksBySeat[winner]! += 1;
      const nextTricksByTeam: [number, number] = [
        state.tricksByTeam[0] + (winnerTeam === 0 ? 1 : 0),
        state.tricksByTeam[1] + (winnerTeam === 1 ? 1 : 0),
      ];
      const totalTricksPlayed = nextTricksByTeam[0] + nextTricksByTeam[1];

      if (totalTricksPlayed < 13) {
        return ok(
          {
            ...state,
            version: state.version + 1,
            hands: nextHands,
            trick: [],
            ledSuit: null,
            lastTrick: { plays: nextTrick, winner },
            tricksBySeat: nextTricksBySeat,
            tricksByTeam: nextTricksByTeam,
            openingLeadMade,
            turn: winner,
          },
          [{ type: 'trickCompleted', winner, plays: nextTrick }],
        );
      }

      // All 13 tricks complete: score contract
      const declarerTricks = nextTricksByTeam[contract.declaringTeam];
      const isVul = state.vulnerable[contract.declaringTeam];
      const breakdown = calculateBridgeScore(contract, declarerTricks, isVul);
      const nextScores: [number, number] = [
        state.scores[0] + breakdown.teamDelta[0],
        state.scores[1] + breakdown.teamDelta[1],
      ];
      const isMatchOver = state.round >= state.totalRounds;
      const dblTag = contract.doubled === 2 ? 'XX' : contract.doubled === 1 ? 'X' : '';
      const strainLabel = contract.strain === 'notrump' ? 'NT' : contract.strain.toUpperCase();

      return ok(
        {
          ...state,
          version: state.version + 1,
          phase: isMatchOver ? 'matchOver' : 'roundOver',
          turn: null,
          hands: nextHands,
          trick: [],
          ledSuit: null,
          lastTrick: { plays: nextTrick, winner },
          tricksBySeat: nextTricksBySeat,
          tricksByTeam: nextTricksByTeam,
          scores: nextScores,
          lastScoreBreakdown: breakdown,
          lastSummary: breakdown.made
            ? {
                en: `Contract ${contract.level} ${strainLabel}${dblTag} made (${declarerTricks}/13 tricks) for +${breakdown.teamDelta[contract.declaringTeam]} pts!`,
                fa: `قرارداد ${contract.level} ${strainLabel}${dblTag} با ${declarerTricks} دست موفق شد (+${breakdown.teamDelta[contract.declaringTeam]} امتیاز)!`,
              }
            : {
                en: `Contract ${contract.level} ${strainLabel}${dblTag} down ${breakdown.targetTricks - declarerTricks} — Defenders score +${breakdown.penaltyScore} pts!`,
                fa: `قرارداد ${contract.level} ${strainLabel}${dblTag} با ${breakdown.targetTricks - declarerTricks} دست کسری شکست خورد — مدافعان +${breakdown.penaltyScore} امتیاز گرفتند!`,
              },
        },
        [{ type: 'roundCompleted', breakdown, scores: nextScores }],
      );
    }

    return fail('INVALID_STATE', 'Unexpected Bridge phase');
  },

  view(state: BridgeState, seat: number): BridgeView {
    const legal = this.legalActions(state, seat);
    const legalCardIds = legal
      .filter((a) => a.type === 'play' && typeof a.cardId === 'string')
      .map((a) => String(a.cardId));

    const trumpSuit: Suit | null =
      state.contract && state.contract.strain !== 'notrump'
        ? (state.contract.strain as Suit)
        : null;

    const dummySeat = state.contract?.dummy ?? -1;
    const dummyExposed = state.openingLeadMade && dummySeat >= 0;

    const seats: SeatView[] = state.players.map((p, s) => {
      const compassEn = SEAT_COMPASS[s]!;
      const compassFa = SEAT_COMPASS_FA[s]!;
      const roleEn =
        state.contract?.declarer === s
          ? 'Declarer'
          : state.contract?.dummy === s
            ? 'Dummy'
            : `${state.tricksBySeat[s]} tricks`;
      const roleFa =
        state.contract?.declarer === s
          ? 'اعلام‌کننده'
          : state.contract?.dummy === s
            ? 'دامی'
            : `${state.tricksBySeat[s]} دست`;

      return {
        seat: s,
        name: `${p.name} (${compassEn[0]})`,
        isBot: p.isBot,
        handCount: state.hands[s]!.length,
        team: s % 2,
        active: state.turn === s && (state.phase === 'auction' || state.phase === 'playing'),
        label: {
          en: `${compassEn} · ${roleEn}`,
          fa: `${compassFa} · ${roleFa}`,
        },
      };
    });

    // If declarer is currently acting for dummy, show dummy's hand or viewer's own hand
    const viewerHand =
      seat >= 0 && seat < 4
        ? state.phase === 'playing' &&
          state.contract &&
          state.turn === state.contract.dummy &&
          seat === state.contract.declarer
          ? state.hands[state.contract.dummy]!
          : state.hands[seat]!
        : [];

    let status: LocalizedText;
    if (state.phase === 'auction') {
      const turnName = state.turn !== null ? state.players[state.turn]?.name ?? '' : '';
      const bidText = state.highestBid
        ? `${state.highestBid.level} ${state.highestBid.strain.toUpperCase()}${state.doubled === 2 ? ' XX' : state.doubled === 1 ? ' X' : ''}`
        : 'No bid yet';
      status = {
        en: `Auction (${bidText}) — ${turnName} to call`,
        fa: `مزایده (${bidText}) — نوبت ${turnName}`,
      };
    } else if (state.phase === 'playing' && state.contract) {
      const turnName = state.turn !== null ? state.players[state.turn]?.name ?? '' : '';
      const dblTag = state.contract.doubled === 2 ? 'XX' : state.contract.doubled === 1 ? 'X' : '';
      status = {
        en: `Contract ${state.contract.level} ${state.contract.strain.toUpperCase()}${dblTag} · NS ${state.tricksByTeam[0]} – EW ${state.tricksByTeam[1]} · ${turnName}'s turn`,
        fa: `قرارداد ${state.contract.level} ${state.contract.strain.toUpperCase()}${dblTag} · شمال/جنوب ${state.tricksByTeam[0]} – شرق/غرب ${state.tricksByTeam[1]} · نوبت ${turnName}`,
      };
    } else {
      status = state.lastSummary ?? {
        en: 'Deal complete.',
        fa: 'دور به پایان رسید.',
      };
    }

    return {
      gameId: 'bridge',
      version: state.version,
      you: seat,
      turn: state.turn,
      phase: state.phase,
      seats,
      hand: viewerHand,
      legal,
      status,
      outcome: this.outcome(state),
      scores: state.scores,
      scoresBySeat: [state.scores[0], state.scores[1], state.scores[0], state.scores[1]],
      canAct: legal.length > 0,
      round: state.round,
      totalRounds: state.totalRounds,
      dealer: state.dealer,
      vulnerable: state.vulnerable,
      auctionHistory: state.auctionHistory,
      highestBid: state.highestBid,
      doubled: state.doubled,
      contract: state.contract,
      trumpSuit,
      openingLeadMade: state.openingLeadMade,
      dummyHand: dummyExposed ? state.hands[dummySeat]! : null,
      trick: state.trick,
      ledSuit: state.ledSuit,
      lastTrick: state.lastTrick,
      tricksBySeat: state.tricksBySeat,
      tricksByTeam: state.tricksByTeam,
      lastScoreBreakdown: state.lastScoreBreakdown,
      legalCardIds,
    };
  },

  outcome(state: BridgeState): Outcome | null {
    if (state.phase !== 'matchOver') return null;
    const [ns, ew] = state.scores;
    const winners = ns > ew ? [0] : ew > ns ? [1] : [0, 1];
    return {
      winners,
      byTeam: true,
      scores: state.scores,
      summary: {
        en:
          ns === ew
            ? `Contract Bridge tied at ${ns} – ${ew}!`
            : `${ns > ew ? 'North–South' : 'East–West'} wins Contract Bridge (${ns} – ${ew})!`,
        fa:
          ns === ew
            ? `مسابقه بریج با نتیجه ${ns} – ${ew} مساوی شد!`
            : `تیم ${ns > ew ? 'شمال–جنوب' : 'شرق–غرب'} با نتیجه ${ns} – ${ew} برنده بریج شد!`,
      },
    };
  },

  ai(state: BridgeState, seat: number, difficulty: Difficulty, rng: () => number): GameAction | null {
    const view = this.view(state, seat);
    if (view.legal.length === 0) return null;
    if (view.phase === 'roundOver') return { type: 'nextRound' };

    if (view.phase === 'auction') {
      const hcp = evaluateBridgeHcp(view.hand);
      const passAct = view.legal.find((a) => a.type === 'bridgeBid' && a.callType === 'pass')!;
      const bidActs = view.legal.filter((a) => a.type === 'bridgeBid' && a.callType === 'bid');

      // Find longest suit in hand
      const suitCounts = new Map<Suit, number>([
        ['spades', 0],
        ['hearts', 0],
        ['diamonds', 0],
        ['clubs', 0],
      ]);
      for (const c of view.hand) {
        suitCounts.set(c.suit, (suitCounts.get(c.suit) ?? 0) + 1);
      }
      const sortedSuits = [...suitCounts.entries()].sort((a, b) => b[1] - a[1]);
      const bestSuit = sortedSuits[0]![0];
      const bestSuitLen = sortedSuits[0]![1];

      // Always open 1-level if no bid has been made yet and HCP >= 11 (or dealer fourth-seat fallback so deals play out)
      if (!view.highestBid && bidActs.length > 0) {
        if (hcp >= 11 || view.auctionHistory.length === 3) {
          const preferredStrain: BridgeStrain = bestSuitLen >= 5 ? bestSuit : 'notrump';
          return (
            bidActs.find((a) => a.level === 1 && a.strain === preferredStrain) ??
            bidActs[0]!
          );
        }
        return passAct;
      }

      if (hcp >= 15 && view.highestBid && view.highestBid.level < 2) {
        const candidate = bidActs.find(
          (a) => Number(a.level) <= 2 && (a.strain === bestSuit || a.strain === 'notrump'),
        );
        if (candidate) return candidate;
      }

      return passAct;
    }

    // Playing phase
    const playActs = view.legal.filter((a) => a.type === 'play');
    if (playActs.length === 0) return view.legal[0]!;
    if (difficulty === 'easy') {
      return playActs[Math.floor(rng() * playActs.length)]!;
    }

    const cardsById = new Map(view.hand.map((c) => [c.id, c]));
    const playableCards = playActs
      .map((a) => ({ act: a, card: cardsById.get(String(a.cardId))! }))
      .filter((x) => Boolean(x.card));

    if (view.trick.length === 0) {
      // Lead highest card in longest suit or Ace
      playableCards.sort((a, b) => b.card.value - a.card.value);
      return playableCards[0]!.act;
    }

    // Play low when following or high when able to win
    playableCards.sort((a, b) => a.card.value - b.card.value);
    return playableCards[0]!.act;
  },

  serialize(state: BridgeState): unknown {
    return clone(state);
  },

  deserialize(data: unknown): BridgeState {
    return clone(data as BridgeState);
  },
};
