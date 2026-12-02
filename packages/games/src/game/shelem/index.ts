/** Shelem: partnership auction, four-card exchange, and 165 points per hand. */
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

export function shelemCardPoints(card: Card): number {
  if (card.rank === 'A' || card.rank === '10') return 10;
  if (card.rank === '5') return 5;
  return 0;
}

export const SHELEM_META: GameMeta = {
  id: 'shelem',
  name: { en: 'Shelem', fa: 'شلم' },
  tagline: {
    en: 'Persian 165-point partnership auction & trick-taking.',
    fa: 'بازی محبوب ایرانی با مزایده ۱۶۵ امتیازی، حکم و امتیاز پنج و ده و آس.',
  },
  description: {
    en: 'The beloved Iranian partnership auction game. Bid from 100 up to 165 for the right to name trump; Aces and Tens are worth 10 points, Fives are worth 5, and each trick adds 5. Sweep all 12 tricks for a 330-point Shelem!',
    fa: 'یکی از محبوب‌ترین بازی‌های ورق ایران پس از حکم. برای تعیین خال حکم از ۱۰۰ تا ۱۶۵ کری بخوانید؛ آس و ده ۱۰ امتیاز، پنج ۵ امتیاز و هر دست ۵ امتیاز دارد. بردن تمام دست‌ها (شلم) ۳۳۰ امتیاز دارد!',
  },
  rules: {
    en: [
      '4 players in 2 partnerships (0 & 2 vs 1 & 3); 12 cards each plus a 4-card kitty.',
      'Players bid from 100 to 165 (in steps of 5) or pass; the highest bidder becomes Hakem, takes the kitty and sets four cards aside before declaring trump.',
      'Point breakdown (165 total): Aces = 10, Tens = 10, Fives = 5, each trick = 5, plus 5 and the card values for the four set aside by Hakem.',
      'Must follow the led suit if able; otherwise any card may be played.',
      'Making your contract awards your captured points (330 if you sweep all 165); failing deducts −contract!',
    ],
    fa: [
      'چهار بازیکن در دو تیم (۰ و ۲ در برابر ۱ و ۳)؛ هر نفر ۱۲ کارت به‌علاوه ۴ کارت زمین.',
      'بالاترین پیشنهاددهنده حاکم می‌شود، چهار کارت وسط را برمی‌دارد و چهار کارت به انتخاب خودش کنار می‌گذارد، سپس حکم را اعلام می‌کند.',
      'آس و ده هرکدام ده امتیاز، پنج پنج امتیاز، و هر دور پنج امتیاز دارد. چهار کارت کنارگذاشته‌شده با امتیازشان و پنج امتیاز اضافه برای تیم حاکم حساب می‌شوند.',
      'پیروی از خال زمینه الزامی است؛ در صورت نداشتن، هر کارتی مجاز است.',
      'رسیدن به تعهد، امتیاز گرفته‌شده (و در صورت شلم کامل ۳۳۰ امتیاز) می‌دهد؛ نرسیدن به تعهد به اندازه کل تعهد امتیاز منفی دارد!',
    ],
  },
  minPlayers: 4,
  maxPlayers: 4,
  teamPlay: true,
  offline: true,
  online: true,
  difficulty: 3,
  accent: '#c9a227',
  minutes: 15,
  order: 16,
};

export interface ShelemPlay {
  readonly seat: number;
  readonly card: Card;
}

export interface ShelemState {
  readonly version: number;
  readonly players: readonly PlayerSpec[];
  readonly targetScore: number;
  readonly round: number;
  readonly phase: 'bidding' | 'burying' | 'declaringTrump' | 'playing' | 'roundOver' | 'matchOver';
  readonly highBid: number;
  readonly highBidder: number;
  readonly passed: readonly [boolean, boolean, boolean, boolean];
  readonly trumpSuit: Suit | null;
  readonly turn: number;
  readonly ledSuit: Suit | null;
  /** Missing in legacy saves, where the original kitty could not be exchanged. */
  readonly kitty?: readonly Card[];
  readonly kittyPoints: number;
  readonly hands: readonly [readonly Card[], readonly Card[], readonly Card[], readonly Card[]];
  readonly trick: readonly ShelemPlay[];
  readonly lastTrick: { readonly plays: readonly ShelemPlay[]; readonly winner: number } | null;
  readonly roundPoints: readonly [number, number];
  readonly tricksByTeam: readonly [number, number];
  readonly scores: readonly [number, number];
  readonly seed: number | null;
}

export interface ShelemView extends BaseView {
  readonly round: number;
  readonly targetScore: number;
  readonly highBid: number;
  readonly highBidder: number;
  readonly trumpSuit: Suit | null;
  readonly ledSuit: Suit | null;
  readonly trick: readonly ShelemPlay[];
  readonly lastTrick: { readonly plays: readonly ShelemPlay[]; readonly winner: number } | null;
  readonly roundPoints: readonly [number, number];
  readonly tricksByTeam: readonly [number, number];
}

function dealShelemRound(
  players: readonly PlayerSpec[],
  round: number,
  scores: readonly [number, number],
  targetScore: number,
  seed: number | null,
  explicitDeck?: readonly Card[],
  version = 1,
): ShelemState {
  const deck = buildDeck(deriveRoundSeed(seed, round * 173), explicitDeck);
  const hands: [Card[], Card[], Card[], Card[]] = [[], [], [], []];
  for (let i = 0; i < 48; i += 1) {
    hands[i % 4]!.push(deck[i]!);
  }
  const kitty = deck.slice(48, 52);
  const firstSeat = (round - 1) % 4;
  return {
    version,
    players,
    targetScore,
    round,
    phase: 'bidding',
    highBid: 100,
    highBidder: firstSeat,
    passed: [false, false, false, false],
    trumpSuit: null,
    turn: firstSeat,
    ledSuit: null,
    kitty,
    kittyPoints: 0,
    hands: hands.map((h) => sortHand(h)) as unknown as ShelemState['hands'],
    trick: [],
    lastTrick: null,
    roundPoints: [0, 0],
    tricksByTeam: [0, 0],
    scores,
    seed,
  };
}

function resolveShelemTrick(plays: readonly ShelemPlay[], trump: Suit): number {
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

function nextActiveBidder(passed: readonly boolean[], from: number): number {
  for (let offset = 1; offset <= 4; offset += 1) {
    const s = (from + offset) % 4;
    if (!passed[s]) return s;
  }
  return from;
}

function enterKittyPhase(state: ShelemState, hakem: number): ShelemState {
  if (!state.kitty?.length) return { ...state, phase: 'declaringTrump' };
  const kitty = state.kitty;
  const hands = state.hands.map((hand, seat) => seat === hakem ? sortHand([...hand, ...kitty]) : hand) as unknown as ShelemState['hands'];
  return { ...state, hands, kitty: [], phase: 'burying' };
}

export const shelemGame: GameDefinition<ShelemState, ShelemView> = {
  meta: SHELEM_META,

  create(options: CreateOptions): ShelemState {
    if (options.players.length !== 4) throw new Error('Shelem requires exactly 4 players');
    const targetScore = Number(options.targetScore ?? 300);
    return dealShelemRound(options.players, 1, [0, 0], targetScore, options.seed ?? null, options.deck, 1);
  },

  legalActions(state: ShelemState, seat: number): readonly GameAction[] {
    if (seat < 0 || seat >= 4) return [];
    if (state.phase === 'roundOver') return [{ type: 'nextRound' }];
    if (state.turn !== seat) return [];

    if (state.phase === 'bidding') {
      const actions: GameAction[] = [{ type: 'pass' }];
      for (let b = state.highBid + 5; b <= 165; b += 5) {
        actions.push({ type: 'contractBid', bid: b });
      }
      return actions;
    }

    if (state.phase === 'burying') {
      return state.hands[seat]!.map((card) => ({ type: 'buryCard', cardId: card.id }));
    }

    if (state.phase === 'declaringTrump') {
      return SUITS.map((suit) => ({ type: 'declareTrump', suit }));
    }

    if (state.phase === 'playing' && state.trumpSuit) {
      const hand = state.hands[seat] ?? [];
      if (!state.ledSuit) return hand.map((c) => ({ type: 'playCard', cardId: c.id }));
      const suited = hand.filter((c) => c.suit === state.ledSuit);
      return (suited.length > 0 ? suited : hand).map((c) => ({ type: 'playCard', cardId: c.id }));
    }

    return [];
  },

  act(state: ShelemState, seat: number, action: GameAction): ApplyResult<ShelemState> {
    if (seat < 0 || seat >= 4) return fail('INVALID_SEAT', 'Invalid seat index');
    if (state.phase === 'matchOver') return fail('GAME_OVER', 'The match has already finished');

    if (action.type === 'nextRound') {
      if (state.phase !== 'roundOver') return fail('WRONG_PHASE', 'Round is still in progress');
      return ok(
        dealShelemRound(
          state.players,
          state.round + 1,
          state.scores,
          state.targetScore,
          state.seed,
          undefined,
          state.version + 1,
        ),
        [{ type: 'shelem.roundStarted', round: state.round + 1 }],
      );
    }

    if (state.turn !== seat) return fail('NOT_YOUR_TURN', 'It is not your turn');

    if (state.phase === 'bidding') {
      if (action.type === 'pass') {
        const passed = state.passed.map((p, i) => (i === seat ? true : p)) as unknown as ShelemState['passed'];
        const activeCount = passed.filter((p) => !p).length;
        if (activeCount <= 1) {
          const winner = passed.findIndex((p) => !p);
          const hakem = winner >= 0 ? winner : state.highBidder;
          return ok(
            enterKittyPhase({ ...state, version: state.version + 1, passed, highBidder: hakem, turn: hakem }, hakem),
            [{ type: 'shelem.biddingWon', hakem, contract: state.highBid }],
          );
        }
        return ok(
          {
            ...state,
            version: state.version + 1,
            passed,
            turn: nextActiveBidder(passed, seat),
          },
          [{ type: 'shelem.passed', seat }],
        );
      }

      if (action.type === 'contractBid') {
        const bid = Number(action.bid);
        if (!Number.isInteger(bid) || bid <= state.highBid || bid > 165 || bid % 5 !== 0) {
          return fail('ILLEGAL_BID', 'Bid must be a multiple of 5 between highBid+5 and 165');
        }
        if (bid === 165) {
          return ok(
            enterKittyPhase({ ...state, version: state.version + 1, highBid: 165, highBidder: seat, turn: seat }, seat),
            [{ type: 'shelem.biddingWon', hakem: seat, contract: 165 }],
          );
        }
        return ok(
          {
            ...state,
            version: state.version + 1,
            highBid: bid,
            highBidder: seat,
            turn: nextActiveBidder(state.passed, seat),
          },
          [{ type: 'shelem.bid', seat, bid }],
        );
      }

      return fail('UNKNOWN_ACTION', `Invalid action "${action.type}" during Shelem bidding`);
    }

    if (state.phase === 'burying') {
      if (action.type !== 'buryCard' || seat !== state.highBidder) {
        return fail('WRONG_PHASE', 'Hakem must first set aside four cards');
      }
      const card = state.hands[seat]?.find((entry) => entry.id === action.cardId);
      if (!card || state.hands[seat]!.length <= 12) return fail('INVALID_CARD', 'Choose a card in your hand');
      const hands = state.hands.map((hand, index) => index === seat ? removeCard(hand, card.id) : hand) as unknown as ShelemState['hands'];
      return ok({
        ...state,
        version: state.version + 1,
        phase: hands[seat]!.length === 12 ? 'declaringTrump' : 'burying',
        hands,
        kittyPoints: state.kittyPoints + shelemCardPoints(card),
      });
    }

    if (state.phase === 'declaringTrump') {
      if (action.type !== 'declareTrump') return fail('WRONG_PHASE', 'Hakem must declare trump');
      const suit = String(action.suit ?? '') as Suit;
      if (!SUITS.includes(suit)) return fail('INVALID_SUIT', 'Invalid trump suit');
      const hakemTeam = (state.highBidder % 2) as 0 | 1;
      const roundPoints: [number, number] = [0, 0];
      roundPoints[hakemTeam] += state.kittyPoints + (state.kitty === undefined ? 0 : 5);
      return ok(
        {
          ...state,
          version: state.version + 1,
          phase: 'playing',
          trumpSuit: suit,
          roundPoints,
          turn: state.highBidder,
        },
        [{ type: 'shelem.trumpDeclared', suit }],
      );
    }

    if (action.type !== 'playCard' && action.type !== 'play') {
      return fail('UNKNOWN_ACTION', `Unknown Shelem action "${action.type}"`);
    }
    if (state.phase !== 'playing' || !state.trumpSuit) return fail('WRONG_PHASE', 'Not in playing phase');

    const cardId = String(action.cardId ?? '');
    const hand = state.hands[seat];
    if (!hasCard(hand, cardId)) return fail('CARD_NOT_IN_HAND', 'That card is not in your hand');
    const legal = this.legalActions(state, seat);
    if (!legal.some((a) => a.cardId === cardId)) {
      return fail('MUST_FOLLOW_SUIT', `You must follow ${state.ledSuit}`);
    }

    const card = hand.find((c) => c.id === cardId)!;
    const nextHands = state.hands.map((h, i) => (i === seat ? removeCard(h, cardId) : h)) as unknown as ShelemState['hands'];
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
        [{ type: 'shelem.cardPlayed', seat, cardId }],
      );
    }

    const winner = resolveShelemTrick(trick, state.trumpSuit);
    const winningTeam = (winner % 2) as 0 | 1;
    const tricksByTeam: [number, number] = [state.tricksByTeam[0], state.tricksByTeam[1]];
    tricksByTeam[winningTeam] += 1;
    const totalTricks = tricksByTeam[0] + tricksByTeam[1];

    const trickCardPts = trick.reduce((acc, p) => acc + shelemCardPoints(p.card), 0);
    const bonus = totalTricks === 12 && state.kitty === undefined ? 10 : 5;
    const roundPoints: [number, number] = [state.roundPoints[0], state.roundPoints[1]];
    roundPoints[winningTeam] += trickCardPts + bonus;

    if (totalTricks < 12) {
      return ok(
        {
          ...state,
          version: state.version + 1,
          hands: nextHands,
          trick: [],
          ledSuit: null,
          lastTrick: { plays: trick, winner },
          tricksByTeam,
          roundPoints,
          turn: winner,
        },
        [{ type: 'shelem.trickWon', winner, roundPoints }],
      );
    }

    const hakemTeam = (state.highBidder % 2) as 0 | 1;
    const defTeam = (1 - hakemTeam) as 0 | 1;
    const scores: [number, number] = [state.scores[0], state.scores[1]];
    scores[defTeam] += roundPoints[defTeam];
    if (tricksByTeam[hakemTeam] === 12) {
      scores[hakemTeam] += 330; // Full Shelem!
    } else if (roundPoints[hakemTeam] >= state.highBid) {
      scores[hakemTeam] += roundPoints[hakemTeam];
    } else {
      scores[hakemTeam] -= state.highBid;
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
        roundPoints,
        scores,
        turn: winner,
      },
      [{ type: 'shelem.roundEnded', scores, roundPoints }],
    );
  },

  outcome(state: ShelemState): Outcome | null {
    if (state.phase !== 'matchOver') return null;
    const winnerTeam = state.scores[0] >= state.scores[1] ? 0 : 1;
    return {
      winners: [winnerTeam],
      byTeam: true,
      scores: state.scores,
      summary: {
        en: `Team ${winnerTeam === 0 ? 'A' : 'B'} wins Shelem ${state.scores[0]}–${state.scores[1]}!`,
        fa: `تیم ${winnerTeam === 0 ? 'الف' : 'ب'} با امتیاز ${state.scores[0]}–${state.scores[1]} برنده شلم شد!`,
      },
    };
  },

  view(state: ShelemState, seat: number): ShelemView {
    const hand = seat >= 0 && seat < 4 ? state.hands[seat] : [];
    const legal = this.legalActions(state, seat);
    const sym = state.trumpSuit ? suitSymbol(state.trumpSuit) : '?';
    const status =
      state.phase === 'matchOver'
        ? this.outcome(state)!.summary
        : state.phase === 'bidding'
          ? {
              en: `Auction at ${state.highBid} (${state.players[state.highBidder]?.name ?? ''}) · ${state.players[state.turn]?.name ?? ''} to bid or pass`,
              fa: `بالاترین پیشنهاد ${state.highBid} (${state.players[state.highBidder]?.name ?? ''}) · نوبت ${state.players[state.turn]?.name ?? ''}`,
            }
          : state.phase === 'burying'
            ? seat === state.highBidder
              ? { en: `Set aside ${hand.length - 12} more cards.`, fa: `${hand.length - 12} کارت دیگر کنار بگذار.` }
              : { en: 'Hakem is choosing cards to set aside.', fa: 'حاکم دارد کارت‌های کنارگذاشتنی را انتخاب می‌کند.' }
            : state.phase === 'declaringTrump'
            ? {
                en: `Hakem ${state.players[state.highBidder]?.name ?? ''} (${state.highBid}) choosing trump…`,
                fa: `حاکم ${state.players[state.highBidder]?.name ?? ''} (تعهد ${state.highBid}) در حال انتخاب حکم…`,
              }
            : state.phase === 'roundOver'
              ? {
                  en: `Round ${state.round} complete · Points ${state.roundPoints[0]}–${state.roundPoints[1]}`,
                  fa: `پایان دور ${state.round} · امتیاز دست ${state.roundPoints[0]}–${state.roundPoints[1]}`,
                }
              : {
                  en: `Contract ${state.highBid} · Trump ${sym} · Points ${state.roundPoints[0]}–${state.roundPoints[1]}`,
                  fa: `تعهد ${state.highBid} · حکم ${sym} · امتیاز ${state.roundPoints[0]}–${state.roundPoints[1]}`,
                };

    return {
      gameId: 'shelem',
      version: state.version,
      you: seat,
      turn:
        state.phase === 'bidding' || state.phase === 'burying' || state.phase === 'declaringTrump' || state.phase === 'playing'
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
          en: idx === state.highBidder ? `Hakem (${state.highBid})` : state.passed[idx] ? 'Passed' : `Team ${idx % 2 === 0 ? 'A' : 'B'}`,
          fa: idx === state.highBidder ? `حاکم (${state.highBid})` : state.passed[idx] ? 'پاس' : `تیم ${idx % 2 === 0 ? 'الف' : 'ب'}`,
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
      roundPoints: state.roundPoints,
      tricksByTeam: state.tricksByTeam,
    };
  },

  ai(state: ShelemState, seat: number, difficulty: Difficulty, rng: () => number): GameAction | null {
    const view = this.view(state, seat);
    if (view.legal.length === 0) return null;
    if (view.legal[0]!.type === 'nextRound') return view.legal[0]!;

    if (view.phase === 'bidding') {
      const highCards = view.hand.filter((c) => c.value >= 12).length;
      const maxWilling = 90 + highCards * 5;
      const nextBid = view.legal.find((a) => a.type === 'contractBid' && Number(a.bid) <= maxWilling);
      if (nextBid && difficulty !== 'easy') return nextBid;
      return view.legal.find((a) => a.type === 'pass') ?? view.legal[0]!;
    }

    if (view.phase === 'burying') {
      const card = [...view.hand].sort((a, b) => shelemCardPoints(b) - shelemCardPoints(a) || a.value - b.value)[0];
      return view.legal.find((move) => move.cardId === card?.id) ?? view.legal[0]!;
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
    if (view.trick.length > 0 && view.trumpSuit) {
      const currentWinner = resolveShelemTrick(view.trick, view.trumpSuit);
      const partnerSeat = (seat + 2) % 4;
      if (currentWinner === partnerSeat && view.trick.length === 3) {
        const points = cards.reduce((best, card) =>
          shelemCardPoints(card) > shelemCardPoints(best) ? card : best, cards[0]!);
        return { type: 'playCard', cardId: points.id };
      }
      const trump = view.trumpSuit;
      if (currentWinner !== partnerSeat) {
        const winner = cards.find((card) => resolveShelemTrick([...view.trick, { seat, card }], trump) === seat);
        return { type: 'playCard', cardId: (winner ?? cards[0]!).id };
      }
    }
    return { type: 'playCard', cardId: cards[cards.length - 1]!.id };
  },

  serialize(state: ShelemState): unknown {
    return clone(state);
  },

  deserialize(data: unknown): ShelemState {
    return clone(data as ShelemState);
  },
};
