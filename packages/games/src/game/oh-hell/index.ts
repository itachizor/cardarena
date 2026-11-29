/**
 * Oh Hell — 3–4 player exact-bidding trick-taking game with the Dealer Hook Rule.
 *
 * Rules:
 *  - 5 rounds with descending hand sizes: 7, 6, 5, 4, 3 cards per player.
 *  - Top undealt card is turned face-up to establish the round's trump suit.
 *  - Starting left of the dealer, each player bids the exact number of tricks
 *    (`0..handSize`) they will win.
 *  - Dealer Hook Rule: the last bidder (dealer) cannot bid a number that makes
 *    the sum of all bids equal the number of tricks in the round, guaranteeing
 *    at least one player misses their contract every round.
 *  - Scoring: making your exact bid awards `10 + bid` points; winning more or
 *    fewer tricks awards `0` points.
 */
import type { Card, Suit } from '@cardarena/rules-engine';
import { suitSymbol } from '@cardarena/rules-engine';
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

const ROUND_HAND_SIZES = [7, 6, 5, 4, 3] as const;

export const OH_HELL_META: GameMeta = {
  id: 'oh-hell',
  name: { en: 'Oh Hell', fa: 'او هِل (شرط‌بندی دقیق)' },
  tagline: {
    en: 'Hit your exact trick bid or score zero.',
    fa: 'دقیقاً به اندازه پیشنهادت دست ببر وگرنه صفر می‌گیری!',
  },
  description: {
    en: 'Tactical individual trick-taking across 5 shrinking rounds (7 down to 3 cards). The dealer is forbidden from making total bids equal total tricks, so somebody is always set!',
    fa: 'بازی رقابتی انفرادی در ۵ دور با تعداد کارت نزولی (۷ تا ۳ کارت). مجموع پیشنهادها نمی‌تواند برابر تعداد دست‌ها باشد، پس همیشه حداقل یک نفر جریمه می‌شود!',
  },
  rules: {
    en: [
      'Played by 3 or 4 players across 5 rounds (7, 6, 5, 4, and 3 cards per player).',
      'An upturned card from the stock sets the trump suit for each round.',
      'Players bid 0 up to the hand size. The dealer may not bid a number that makes total bids equal the round hand size (Hook Rule).',
      'Must follow the led suit if able; otherwise any card may be played.',
      'Winning your exact bid awards 10 + bid points; missing by even 1 trick scores 0.',
    ],
    fa: [
      'با ۳ یا ۴ بازیکن در ۵ دور (به ترتیب ۷، ۶، ۵، ۴ و ۳ کارت) برگزار می‌شود.',
      'کارت رو شده از دسته، خال حکم آن دور را مشخص می‌کند.',
      'هر بازیکن از ۰ تا تعداد کارت‌های دور پیشنهاد می‌دهد؛ دیلر حق ندارد عددی بگوید که جمع پیشنهادها برابر کل دست‌ها شود.',
      'پیروی از خال زمینه الزامی است؛ در صورت نداشتن، هر کارتی مجاز است.',
      'گرفتن دقیق تعداد دست پیشنهادی ۱۰ + پیشنهاد امتیاز دارد؛ کمتر یا بیشتر صفر امتیاز است.',
    ],
  },
  minPlayers: 3,
  maxPlayers: 4,
  teamPlay: false,
  offline: true,
  online: true,
  difficulty: 2,
  accent: '#e07a5f',
  minutes: 10,
  order: 12,
};

export interface OhHellPlay {
  readonly seat: number;
  readonly card: Card;
}

export interface OhHellState {
  readonly version: number;
  readonly players: readonly PlayerSpec[];
  readonly round: number;
  readonly totalRounds: number;
  readonly dealer: number;
  readonly handSize: number;
  readonly phase: 'bidding' | 'playing' | 'roundOver' | 'matchOver';
  readonly trumpSuit: Suit;
  readonly trumpCard: Card;
  readonly turn: number;
  readonly ledSuit: Suit | null;
  readonly hands: readonly (readonly Card[])[];
  readonly bids: readonly (number | null)[];
  readonly tricksWon: readonly number[];
  readonly trick: readonly OhHellPlay[];
  readonly lastTrick: { readonly plays: readonly OhHellPlay[]; readonly winner: number } | null;
  readonly scores: readonly number[];
  readonly seed: number | null;
}

export interface OhHellView extends BaseView {
  readonly round: number;
  readonly totalRounds: number;
  readonly handSize: number;
  readonly trumpSuit: Suit;
  readonly trumpCard: Card;
  readonly bids: readonly (number | null)[];
  readonly tricksWon: readonly number[];
  readonly trick: readonly OhHellPlay[];
  readonly lastTrick: { readonly plays: readonly OhHellPlay[]; readonly winner: number } | null;
}

function dealOhHellRound(
  players: readonly PlayerSpec[],
  round: number,
  scores: readonly number[],
  seed: number | null,
  explicitDeck?: readonly Card[],
  version = 1,
): OhHellState {
  const count = players.length;
  const handSize = ROUND_HAND_SIZES[(round - 1) % ROUND_HAND_SIZES.length]!;
  const deck = buildDeck(deriveRoundSeed(seed, round * 131), explicitDeck);
  const hands: Card[][] = players.map(() => []);
  let cursor = 0;
  for (let c = 0; c < handSize; c += 1) {
    for (let s = 0; s < count; s += 1) {
      hands[s]!.push(deck[cursor++]!);
    }
  }
  const trumpCard = deck[cursor]!;
  const trumpSuit = trumpCard.suit;
  const dealer = (round - 1) % count;
  return {
    version,
    players,
    round,
    totalRounds: ROUND_HAND_SIZES.length,
    dealer,
    handSize,
    phase: 'bidding',
    trumpSuit,
    trumpCard,
    turn: (dealer + 1) % count,
    ledSuit: null,
    hands: hands.map((h) => sortHand(h)),
    bids: players.map(() => null),
    tricksWon: players.map(() => 0),
    trick: [],
    lastTrick: null,
    scores,
    seed,
  };
}

function resolveTrick(plays: readonly OhHellPlay[], trump: Suit): number {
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

export const ohHellGame: GameDefinition<OhHellState, OhHellView> = {
  meta: OH_HELL_META,

  create(options: CreateOptions): OhHellState {
    const count = options.players.length;
    if (count < 3 || count > 4) throw new Error('Oh Hell requires 3 or 4 players');
    return dealOhHellRound(
      options.players,
      1,
      options.players.map(() => 0),
      options.seed ?? null,
      options.deck,
      1,
    );
  },

  legalActions(state: OhHellState, seat: number): readonly GameAction[] {
    if (seat < 0 || seat >= state.players.length) return [];
    if (state.phase === 'roundOver') return [{ type: 'nextRound' }];
    if (state.turn !== seat) return [];

    if (state.phase === 'bidding') {
      const remainingBidders = state.bids.filter((b) => b === null).length;
      const currentSum = state.bids.reduce<number>((acc, b) => acc + (b ?? 0), 0);
      const forbidden = remainingBidders === 1 ? state.handSize - currentSum : -1;
      const actions: GameAction[] = [];
      for (let b = 0; b <= state.handSize; b += 1) {
        if (b !== forbidden) actions.push({ type: 'bid', bid: b });
      }
      return actions;
    }

    if (state.phase === 'playing') {
      const hand = state.hands[seat] ?? [];
      const suited = state.ledSuit ? hand.filter((c) => c.suit === state.ledSuit) : [];
      const playable = suited.length > 0 ? suited : hand;
      return playable.map((c) => ({ type: 'playCard', cardId: c.id }));
    }

    return [];
  },

  act(state: OhHellState, seat: number, action: GameAction): ApplyResult<OhHellState> {
    if (seat < 0 || seat >= state.players.length) return fail('INVALID_SEAT', 'Invalid seat index');
    if (state.phase === 'matchOver') return fail('GAME_OVER', 'The match has already finished');

    if (action.type === 'nextRound') {
      if (state.phase !== 'roundOver') return fail('WRONG_PHASE', 'Round is not over');
      return ok(
        dealOhHellRound(
          state.players,
          state.round + 1,
          state.scores,
          state.seed,
          undefined,
          state.version + 1,
        ),
        [{ type: 'ohHell.roundStarted', round: state.round + 1 }],
      );
    }

    if (state.turn !== seat) return fail('NOT_YOUR_TURN', 'It is not your turn');

    if (action.type === 'bid') {
      if (state.phase !== 'bidding') return fail('WRONG_PHASE', 'Bidding has already finished');
      const bid = Number(action.bid);
      const legal = this.legalActions(state, seat);
      if (!legal.some((a) => a.type === 'bid' && a.bid === bid)) {
        return fail('ILLEGAL_BID', 'That bid violates the round limits or dealer hook rule');
      }
      const bids = state.bids.map((b, i) => (i === seat ? bid : b));
      const allBid = bids.every((b) => b !== null);
      const count = state.players.length;
      return ok(
        {
          ...state,
          version: state.version + 1,
          bids,
          phase: allBid ? 'playing' : 'bidding',
          turn: allBid ? (state.dealer + 1) % count : (seat + 1) % count,
        },
        [{ type: 'ohHell.bid', seat, bid }],
      );
    }

    if (action.type === 'playCard' || action.type === 'play') {
      if (state.phase !== 'playing') return fail('WRONG_PHASE', 'Not in playing phase');
      const cardId = String(action.cardId ?? '');
      const hand = state.hands[seat] ?? [];
      if (!hasCard(hand, cardId)) return fail('CARD_NOT_IN_HAND', 'Card is not in your hand');
      const legal = this.legalActions(state, seat);
      if (!legal.some((a) => a.cardId === cardId)) {
        return fail('MUST_FOLLOW_SUIT', `You must follow ${state.ledSuit}`);
      }
      const card = hand.find((c) => c.id === cardId)!;
      const hands = state.hands.map((h, i) => (i === seat ? removeCard(h, cardId) : h));
      const trick = [...state.trick, { seat, card }];
      const ledSuit = state.ledSuit ?? card.suit;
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
          [{ type: 'ohHell.cardPlayed', seat, cardId }],
        );
      }

      const winner = resolveTrick(trick, state.trumpSuit);
      const tricksWon = state.tricksWon.map((t, i) => (i === winner ? t + 1 : t));
      const totalTricks = tricksWon.reduce((a, b) => a + b, 0);

      if (totalTricks < state.handSize) {
        return ok(
          {
            ...state,
            version: state.version + 1,
            hands,
            trick: [],
            ledSuit: null,
            lastTrick: { plays: trick, winner },
            tricksWon,
            turn: winner,
          },
          [{ type: 'ohHell.trickWon', winner }],
        );
      }

      const scores = state.scores.map((sc, i) => {
        const b = state.bids[i] ?? 0;
        return tricksWon[i] === b ? sc + 10 + b : sc;
      });
      const matchOver = state.round >= state.totalRounds;

      return ok(
        {
          ...state,
          version: state.version + 1,
          phase: matchOver ? 'matchOver' : 'roundOver',
          hands,
          trick: [],
          ledSuit: null,
          lastTrick: { plays: trick, winner },
          tricksWon,
          scores,
          turn: winner,
        },
        [{ type: 'ohHell.roundEnded', scores }],
      );
    }

    return fail('UNKNOWN_ACTION', `Unknown Oh Hell action "${action.type}"`);
  },

  outcome(state: OhHellState): Outcome | null {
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
        en: `${names} wins Oh Hell with ${maxScore} points!`,
        fa: `${names} با ${maxScore} امتیاز برنده او هِل شد!`,
      },
    };
  },

  view(state: OhHellState, seat: number): OhHellView {
    const hand = seat >= 0 && seat < state.players.length ? state.hands[seat] : [];
    const legal = this.legalActions(state, seat);
    const sym = suitSymbol(state.trumpSuit);
    const status =
      state.phase === 'matchOver'
        ? this.outcome(state)!.summary
        : state.phase === 'bidding'
          ? {
              en: `Round ${state.round}/${state.totalRounds} (${state.handSize} cards) · Trump ${sym} · ${state.players[state.turn]?.name ?? ''} to bid`,
              fa: `دور ${state.round}/${state.totalRounds} (${state.handSize} کارت) · حکم ${sym} · نوبت پیشنهاد ${state.players[state.turn]?.name ?? ''}`,
            }
          : state.phase === 'roundOver'
            ? {
                en: `Round ${state.round} complete · Exact bidders scored +10 + bid`,
                fa: `پایان دور ${state.round} · امتیاز پیشنهادهای دقیق ثبت شد`,
              }
            : {
                en: `Trump ${sym} · ${state.players[state.turn]?.name ?? ''}'s turn`,
                fa: `حکم ${sym} · نوبت ${state.players[state.turn]?.name ?? ''}`,
              };

    return {
      gameId: 'oh-hell',
      version: state.version,
      you: seat,
      turn: state.phase === 'bidding' || state.phase === 'playing' ? state.turn : null,
      phase: state.phase,
      seats: state.players.map((p, idx) => ({
        seat: idx,
        name: p.name,
        isBot: p.isBot,
        handCount: state.hands[idx].length,
        active: (state.phase === 'bidding' || state.phase === 'playing') && state.turn === idx,
        label: {
          en: state.bids[idx] === null ? 'Bidding…' : `${state.tricksWon[idx]}/${state.bids[idx]} · ${state.scores[idx]} pts`,
          fa: state.bids[idx] === null ? 'در حال پیشنهاد…' : `${state.tricksWon[idx]}/${state.bids[idx]} · ${state.scores[idx]} امتیاز`,
        },
      })),
      hand,
      legal,
      status,
      outcome: this.outcome(state),
      scores: state.scores,
      canAct: legal.length > 0,
      round: state.round,
      totalRounds: state.totalRounds,
      handSize: state.handSize,
      trumpSuit: state.trumpSuit,
      trumpCard: state.trumpCard,
      bids: state.bids,
      tricksWon: state.tricksWon,
      trick: state.trick,
      lastTrick: state.lastTrick,
    };
  },

  ai(state: OhHellState, seat: number, difficulty: Difficulty, rng: () => number): GameAction | null {
    const view = this.view(state, seat);
    if (view.legal.length === 0) return null;
    if (view.legal[0]!.type === 'nextRound') return view.legal[0]!;

    if (view.phase === 'bidding') {
      if (difficulty === 'easy') {
        return view.legal[Math.floor(rng() * view.legal.length)]!;
      }
      let estimate = 0;
      for (const c of view.hand) {
        if (c.suit === view.trumpSuit && c.value >= 10) estimate += 1;
        else if (c.value >= 13) estimate += 1;
      }
      let best = view.legal[0]!;
      let bestDiff = Infinity;
      for (const act of view.legal) {
        const diff = Math.abs(Number(act.bid) - estimate);
        if (diff < bestDiff) {
          bestDiff = diff;
          best = act;
        }
      }
      return best;
    }

    const legalIds = new Set(view.legal.map((a) => String(a.cardId)));
    const cards = view.hand.filter((c) => legalIds.has(c.id)).sort((a, b) => a.value - b.value);
    if (cards.length === 0) return view.legal[0]!;
    const target = view.bids[seat] ?? 0;
    const won = view.tricksWon[seat] ?? 0;
    if (won < target) {
      return { type: 'playCard', cardId: cards[cards.length - 1]!.id };
    }
    return { type: 'playCard', cardId: cards[0]!.id };
  },

  serialize(state: OhHellState): unknown {
    return clone(state);
  },

  deserialize(data: unknown): OhHellState {
    return clone(data as OhHellState);
  },
};
