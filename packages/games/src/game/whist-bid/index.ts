/**
 * Bid Whist — 4-player partnership auction Whist (`0 & 2` vs `1 & 3`).
 *
 * Rules:
 *  - 52-card deck dealt 13 cards to each of the 4 players.
 *  - Auction: starting left of the dealer, each player bids `4..7` books above
 *    the base book of 6 (requiring `6 + bid = 10..13` tricks) or `pass`.
 *    If the first 3 players pass, the dealer is assigned a minimum `4` contract.
 *  - The highest bidder declares the trump suit (`declareTrump`) and leads the
 *    first trick.
 *  - Scoring at the end of 13 tricks:
 *      • If the contracting partnership wins at least `6 + highBid` tricks,
 *        they score `tricks - 6` points (or `2 × highBid` for a 7-book Boston!).
 *      • If the contracting partnership falls short, the defending partnership
 *        scores `highBid` points!
 */
import type { Card, Suit } from '@cardarena/rules-engine';
import { SUITS, suitSymbol } from '@cardarena/rules-engine';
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

export const WHIST_BID_META: GameMeta = {
  id: 'whist-bid',
  name: { en: 'Bid Whist', fa: 'ویست مزایده‌ای' },
  tagline: {
    en: 'Outbid your rivals for trump and chase a 7-book Boston.',
    fa: 'در مزایده برنده شو، خال حکم را انتخاب کن و به قراردادت برس.',
  },
  description: {
    en: 'Competitive partnership Whist with a full contract auction. Bid 4 to 7 books above six to win the right to name the trump suit; make your contract to score or get set and hand points to the defenders!',
    fa: 'نسخه رقابتی و هیجان‌انگیز ویست با مزایده کامل. از ۴ تا ۷ بوک (معادل ۱۰ تا ۱۳ دست) پیشنهاد دهید تا خال حکم را تعیین کنید!',
  },
  rules: {
    en: [
      '4 players in 2 partnerships (0 & 2 vs 1 & 3), 13 cards each.',
      'Players bid 4 to 7 books above the base of 6 (meaning 10 to 13 total tricks) or pass.',
      'Highest bidder names the trump suit and leads the opening trick.',
      'Must follow the led suit if able; otherwise any card may be played.',
      'Making your contract awards odd tricks won above 6 (doubled on a 7-bid Boston); failing awards the bid value to the defenders!',
    ],
    fa: [
      'چهار بازیکن در دو تیم (۰ و ۲ در برابر ۱ و ۳)، هر نفر ۱۳ کارت.',
      'هر بازیکن از ۴ تا ۷ بوک بالای ۶ (یعنی ۱۰ تا ۱۳ دست کل) پیشنهاد می‌دهد یا پاس می‌دهد.',
      'برنده مزایده خال حکم را اعلام کرده و دست اول را آغاز می‌کند.',
      'پیروی از خال زمینه در صورت داشتن الزامی است.',
      'انجام تعهد به اندازه دست‌های بالای ۶ امتیاز می‌دهد؛ شکست در تعهد به اندازه پیشنهاد به تیم مدافع امتیاز می‌دهد.',
    ],
  },
  minPlayers: 4,
  maxPlayers: 4,
  teamPlay: true,
  offline: true,
  online: true,
  difficulty: 2,
  accent: '#457b9d',
  minutes: 12,
  order: 19,
};

export interface WhistBidPlay {
  readonly seat: number;
  readonly card: Card;
}

export interface WhistBidState {
  readonly version: number;
  readonly players: readonly PlayerSpec[];
  readonly targetScore: number;
  readonly round: number;
  readonly dealer: number;
  readonly phase: 'bidding' | 'declaringTrump' | 'playing' | 'roundOver' | 'matchOver';
  readonly highBid: number;
  readonly highBidder: number;
  readonly bidsAsked: number;
  readonly trumpSuit: Suit | null;
  readonly turn: number;
  readonly ledSuit: Suit | null;
  readonly hands: readonly [readonly Card[], readonly Card[], readonly Card[], readonly Card[]];
  readonly trick: readonly WhistBidPlay[];
  readonly lastTrick: { readonly plays: readonly WhistBidPlay[]; readonly winner: number } | null;
  readonly tricksByTeam: readonly [number, number];
  readonly scores: readonly [number, number];
  readonly seed: number | null;
}

export interface WhistBidView extends BaseView {
  readonly round: number;
  readonly targetScore: number;
  readonly highBid: number;
  readonly highBidder: number;
  readonly trumpSuit: Suit | null;
  readonly ledSuit: Suit | null;
  readonly trick: readonly WhistBidPlay[];
  readonly lastTrick: { readonly plays: readonly WhistBidPlay[]; readonly winner: number } | null;
  readonly tricksByTeam: readonly [number, number];
}

function dealWhistBidRound(
  players: readonly PlayerSpec[],
  round: number,
  scores: readonly [number, number],
  targetScore: number,
  seed: number | null,
  explicitDeck?: readonly Card[],
  version = 1,
): WhistBidState {
  const deck = buildDeck(deriveRoundSeed(seed, round * 233), explicitDeck);
  const hands: [Card[], Card[], Card[], Card[]] = [[], [], [], []];
  for (let i = 0; i < 52; i += 1) {
    hands[i % 4]!.push(deck[i]!);
  }
  const dealer = (round - 1) % 4;
  const first = (dealer + 1) % 4;
  return {
    version,
    players,
    targetScore,
    round,
    dealer,
    phase: 'bidding',
    highBid: 3,
    highBidder: dealer,
    bidsAsked: 0,
    trumpSuit: null,
    turn: first,
    ledSuit: null,
    hands: hands.map((h) => sortHand(h)) as unknown as WhistBidState['hands'],
    trick: [],
    lastTrick: null,
    tricksByTeam: [0, 0],
    scores,
    seed,
  };
}

function resolveTrick(plays: readonly WhistBidPlay[], trump: Suit): number {
  const led = plays[0]!.card.suit;
  let best = plays[0]!;
  for (let i = 1; i < plays.length; i += 1) {
    const cand = plays[i]!;
    const bTrump = best.card.suit === trump;
    const cTrump = cand.card.suit === trump;
    if (cTrump && !bTrump) best = cand;
    else if (cTrump && bTrump && cand.card.value > best.card.value) best = cand;
    else if (!bTrump && cand.card.suit === led && cand.card.value > best.card.value) best = cand;
  }
  return best.seat;
}

export const whistBidGame: GameDefinition<WhistBidState, WhistBidView> = {
  meta: WHIST_BID_META,

  create(options: CreateOptions): WhistBidState {
    if (options.players.length !== 4) throw new Error('Bid Whist requires exactly 4 players');
    const targetScore = Number(options.targetScore ?? 7);
    return dealWhistBidRound(options.players, 1, [0, 0], targetScore, options.seed ?? null, options.deck, 1);
  },

  legalActions(state: WhistBidState, seat: number): readonly GameAction[] {
    if (seat < 0 || seat >= 4) return [];
    if (state.phase === 'roundOver') return [{ type: 'nextRound' }];
    if (state.turn !== seat) return [];

    if (state.phase === 'bidding') {
      const actions: GameAction[] = [{ type: 'pass' }];
      for (let b = Math.max(4, state.highBid + 1); b <= 7; b += 1) {
        actions.push({ type: 'bid', bid: b });
      }
      return actions;
    }

    if (state.phase === 'declaringTrump') {
      return SUITS.map((suit) => ({ type: 'declareTrump', suit }));
    }

    if (state.phase === 'playing' && state.trumpSuit) {
      const hand = state.hands[seat];
      if (!state.ledSuit) return hand.map((c) => ({ type: 'playCard', cardId: c.id }));
      const suited = hand.filter((c) => c.suit === state.ledSuit);
      return (suited.length > 0 ? suited : hand).map((c) => ({ type: 'playCard', cardId: c.id }));
    }

    return [];
  },

  act(state: WhistBidState, seat: number, action: GameAction): ApplyResult<WhistBidState> {
    if (seat < 0 || seat >= 4) return fail('INVALID_SEAT', 'Invalid seat index');
    if (state.phase === 'matchOver') return fail('GAME_OVER', 'The match has already finished');

    if (action.type === 'nextRound') {
      if (state.phase !== 'roundOver') return fail('WRONG_PHASE', 'Round is still in progress');
      return ok(
        dealWhistBidRound(
          state.players,
          state.round + 1,
          state.scores,
          state.targetScore,
          state.seed,
          undefined,
          state.version + 1,
        ),
        [{ type: 'whistBid.roundStarted', round: state.round + 1 }],
      );
    }

    if (state.turn !== seat) return fail('NOT_YOUR_TURN', 'It is not your turn');

    if (state.phase === 'bidding') {
      let nextHighBid = state.highBid;
      let nextHighBidder = state.highBidder;
      if (action.type === 'bid') {
        const bid = Number(action.bid);
        if (!Number.isInteger(bid) || bid <= state.highBid || bid < 4 || bid > 7) {
          return fail('ILLEGAL_BID', 'Bid must be between 4 and 7 and exceed current high bid');
        }
        nextHighBid = bid;
        nextHighBidder = seat;
      } else if (action.type !== 'pass') {
        return fail('UNKNOWN_ACTION', `Invalid action "${action.type}" during bidding`);
      }

      const bidsAsked = state.bidsAsked + 1;
      if (bidsAsked >= 4 || nextHighBid === 7) {
        if (nextHighBid < 4) {
          nextHighBid = 4;
          nextHighBidder = state.dealer;
        }
        return ok(
          {
            ...state,
            version: state.version + 1,
            highBid: nextHighBid,
            highBidder: nextHighBidder,
            bidsAsked,
            phase: 'declaringTrump',
            turn: nextHighBidder,
          },
          [{ type: 'whistBid.auctionEnded', winner: nextHighBidder, bid: nextHighBid }],
        );
      }

      return ok(
        {
          ...state,
          version: state.version + 1,
          highBid: nextHighBid,
          highBidder: nextHighBidder,
          bidsAsked,
          turn: (seat + 1) % 4,
        },
        [{ type: 'whistBid.bidStep', seat, bid: nextHighBid }],
      );
    }

    if (state.phase === 'declaringTrump') {
      if (action.type !== 'declareTrump') return fail('WRONG_PHASE', 'Must declare trump suit');
      const suit = String(action.suit ?? '') as Suit;
      if (!SUITS.includes(suit)) return fail('INVALID_SUIT', 'Invalid trump suit');
      return ok(
        {
          ...state,
          version: state.version + 1,
          phase: 'playing',
          trumpSuit: suit,
          turn: state.highBidder,
        },
        [{ type: 'whistBid.trumpDeclared', suit }],
      );
    }

    if (action.type !== 'playCard' && action.type !== 'play') {
      return fail('UNKNOWN_ACTION', `Unknown Bid Whist action "${action.type}"`);
    }
    if (state.phase !== 'playing' || !state.trumpSuit) return fail('WRONG_PHASE', 'Not in playing phase');

    const cardId = String(action.cardId ?? '');
    const hand = state.hands[seat];
    if (!hasCard(hand, cardId)) return fail('CARD_NOT_IN_HAND', 'Card is not in your hand');
    const legal = this.legalActions(state, seat);
    if (!legal.some((a) => a.cardId === cardId)) {
      return fail('MUST_FOLLOW_SUIT', `Must follow ${state.ledSuit}`);
    }

    const card = hand.find((c) => c.id === cardId)!;
    const nextHands = state.hands.map((h, i) => (i === seat ? removeCard(h, cardId) : h)) as unknown as WhistBidState['hands'];
    const trick = [...state.trick, { seat, card }];
    const ledSuit = state.ledSuit ?? card.suit;

    if (trick.length < 4) {
      return ok(
        {
          ...state,
          version: state.version + 1,
          hands: nextHands,
          trick,
          ledSuit,
          turn: (seat + 1) % 4,
        },
        [{ type: 'whistBid.cardPlayed', seat, cardId }],
      );
    }

    const winner = resolveTrick(trick, state.trumpSuit);
    const winningTeam = (winner % 2) as 0 | 1;
    const tricksByTeam: [number, number] = [state.tricksByTeam[0], state.tricksByTeam[1]];
    tricksByTeam[winningTeam] += 1;
    const totalTricks = tricksByTeam[0] + tricksByTeam[1];

    if (totalTricks < 13) {
      return ok(
        {
          ...state,
          version: state.version + 1,
          hands: nextHands,
          trick: [],
          ledSuit: null,
          lastTrick: { plays: trick, winner },
          tricksByTeam,
          turn: winner,
        },
        [{ type: 'whistBid.trickWon', winner, tricksByTeam }],
      );
    }

    const makers = (state.highBidder % 2) as 0 | 1;
    const defenders = (1 - makers) as 0 | 1;
    const booksWon = tricksByTeam[makers] - 6;
    const scores: [number, number] = [state.scores[0], state.scores[1]];
    if (booksWon >= state.highBid) {
      scores[makers] += state.highBid === 7 ? 14 : booksWon;
    } else {
      scores[defenders] += state.highBid;
    }

    const matchOver =
      (scores[0] >= state.targetScore || scores[1] >= state.targetScore) && scores[0] !== scores[1];

    return ok(
      {
        ...state,
        version: state.version + 1,
        phase: matchOver ? 'matchOver' : 'roundOver',
        hands: nextHands,
        trick: [],
        ledSuit: null,
        lastTrick: { plays: trick, winner },
        tricksByTeam,
        scores,
        turn: winner,
      },
      [{ type: 'whistBid.roundEnded', scores, tricksByTeam }],
    );
  },

  outcome(state: WhistBidState): Outcome | null {
    if (state.phase !== 'matchOver') return null;
    const winnerTeam = state.scores[0] >= state.scores[1] ? 0 : 1;
    return {
      winners: [winnerTeam],
      byTeam: true,
      scores: state.scores,
      summary: {
        en: `Team ${winnerTeam === 0 ? 'A' : 'B'} wins Bid Whist ${state.scores[0]}–${state.scores[1]}!`,
        fa: `تیم ${winnerTeam === 0 ? 'الف' : 'ب'} با امتیاز ${state.scores[0]}–${state.scores[1]} برنده ویست مزایده‌ای شد!`,
      },
    };
  },

  view(state: WhistBidState, seat: number): WhistBidView {
    const hand = seat >= 0 && seat < 4 ? state.hands[seat] : [];
    const legal = this.legalActions(state, seat);
    const sym = state.trumpSuit ? suitSymbol(state.trumpSuit) : '?';
    const status =
      state.phase === 'matchOver'
        ? this.outcome(state)!.summary
        : state.phase === 'bidding'
          ? {
              en: `Bid Whist auction (high: ${state.highBid < 4 ? 'none' : state.highBid}) · ${state.players[state.turn]?.name ?? ''} to bid or pass`,
              fa: `مزایده ویست · نوبت ${state.players[state.turn]?.name ?? ''} برای پیشنهاد (۴ تا ۷) یا پاس`,
            }
          : state.phase === 'declaringTrump'
            ? {
                en: `${state.players[state.highBidder]?.name ?? ''} won with ${state.highBid} books — choosing trump…`,
                fa: `${state.players[state.highBidder]?.name ?? ''} با پیشنهاد ${state.highBid} برنده شد — انتخاب حکم…`,
              }
            : state.phase === 'roundOver'
              ? {
                  en: `Round ${state.round} complete · Tricks ${state.tricksByTeam[0]}–${state.tricksByTeam[1]}`,
                  fa: `پایان دور ${state.round} · دست‌ها ${state.tricksByTeam[0]}–${state.tricksByTeam[1]}`,
                }
              : {
                  en: `Contract ${state.highBid} (${6 + state.highBid} tricks) · Trump ${sym} · Tricks ${state.tricksByTeam[0]}–${state.tricksByTeam[1]}`,
                  fa: `تعهد ${state.highBid} (${6 + state.highBid} دست) · حکم ${sym} · دست‌ها ${state.tricksByTeam[0]}–${state.tricksByTeam[1]}`,
                };

    return {
      gameId: 'whist-bid',
      version: state.version,
      you: seat,
      turn:
        state.phase === 'bidding' || state.phase === 'declaringTrump' || state.phase === 'playing'
          ? state.turn
          : null,
      phase: state.phase,
      seats: state.players.map((p, idx) => ({
        seat: idx,
        name: p.name,
        isBot: p.isBot,
        handCount: state.hands[idx].length,
        team: idx % 2,
        active: state.turn === idx && state.phase !== 'roundOver' && state.phase !== 'matchOver',
        label: {
          en: idx === state.highBidder && state.highBid >= 4 ? `Bid ${state.highBid}` : `Team ${idx % 2 === 0 ? 'A' : 'B'}`,
          fa: idx === state.highBidder && state.highBid >= 4 ? `پیشنهاد ${state.highBid}` : `تیم ${idx % 2 === 0 ? 'الف' : 'ب'}`,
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
      trumpSuit: state.trumpSuit,
      ledSuit: state.ledSuit,
      trick: state.trick,
      lastTrick: state.lastTrick,
      tricksByTeam: state.tricksByTeam,
    };
  },

  ai(state: WhistBidState, seat: number, difficulty: Difficulty, rng: () => number): GameAction | null {
    const view = this.view(state, seat);
    if (view.legal.length === 0) return null;
    if (view.legal[0]!.type === 'nextRound') return view.legal[0]!;

    if (view.phase === 'bidding') {
      const highCards = view.hand.filter((c) => c.value >= 12).length;
      if (highCards >= 4 && view.highBid < 4) {
        const b4 = view.legal.find((a) => a.type === 'bid' && a.bid === 4);
        if (b4) return b4;
      }
      return view.legal.find((a) => a.type === 'pass') ?? view.legal[0]!;
    }

    if (view.phase === 'declaringTrump') {
      const counts = new Map<Suit, number>();
      for (const s of SUITS) counts.set(s, 0);
      for (const c of view.hand) counts.set(c.suit, (counts.get(c.suit) ?? 0) + c.value);
      let best: Suit = 'spades';
      let bestScore = -1;
      for (const [s, sc] of counts) {
        if (sc > bestScore) {
          bestScore = sc;
          best = s;
        }
      }
      return { type: 'declareTrump', suit: best };
    }

    if (difficulty === 'easy') {
      return view.legal[Math.floor(rng() * view.legal.length)]!;
    }
    const legalIds = new Set(view.legal.map((a) => String(a.cardId)));
    const cards = view.hand.filter((c) => legalIds.has(c.id)).sort((a, b) => a.value - b.value);
    if (cards.length === 0) return view.legal[0]!;
    return { type: 'playCard', cardId: cards[cards.length - 1]!.id };
  },

  serialize(state: WhistBidState): unknown {
    return clone(state);
  },

  deserialize(data: unknown): WhistBidState {
    return clone(data as WhistBidState);
  },
};
