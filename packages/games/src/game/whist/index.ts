/**
 * Classic Whist — 4-player partnership trick-taking game (`0 & 2` vs `1 & 3`).
 *
 * Rules:
 *  - 52-card deck dealt 13 cards to each of the 4 players.
 *  - The 52nd card dealt (dealer's last card) determines the trump suit for the round.
 *  - Seat `(round - 1) % 4` leads the first trick; players must follow the led suit
 *    if able, otherwise may play any card (including trump).
 *  - Highest trump in the trick wins; if no trump is played, highest card of the
 *    led suit wins. Winner of each trick leads the next.
 *  - At the end of 13 tricks, the partnership that won more than 6 tricks scores
 *    `1` point for each "odd trick" above the book of 6 (`tricks - 6`).
 *  - First partnership to reach `targetScore` (default 5 points) wins the match.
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

export const WHIST_META: GameMeta = {
  id: 'whist',
  name: { en: 'Classic Whist', fa: 'ویست کلاسیک' },
  tagline: {
    en: 'Pure partnership trick-taking over the book of six.',
    fa: 'بازی اصیل تیمی ورق؛ هر دست بالای شش امتیاز می‌آورد.',
  },
  description: {
    en: 'The 18th-century ancestor of Bridge and Hokm. Four players in fixed partnerships battle across 13 tricks with an upturned trump suit; every trick won above the book of six scores a point.',
    fa: 'نیای تاریخی بریج و حکم. چهار بازیکن در دو تیم ثابت در ۱۳ دست رقابت می‌کنند؛ هر دست برنده بالاتر از «بوک» شش‌تایی یک امتیاز به تیم می‌دهد.',
  },
  rules: {
    en: [
      'Four players in two partnerships (Seats 0 & 2 vs Seats 1 & 3), 13 cards each.',
      'The suit of the final card dealt sets the trump suit for the round.',
      'Players must follow the led suit if able; otherwise any card may be played.',
      'After 13 tricks, the team with more than 6 tricks scores 1 point per trick above 6.',
      'First partnership to reach 5 points wins the match.',
    ],
    fa: [
      'چهار بازیکن در دو تیم (صندلی‌های ۰ و ۲ در برابر ۱ و ۳)، هر نفر ۱۳ کارت.',
      'خال آخرین کارت پخش‌شده خال حکم آن دور را تعیین می‌کند.',
      'بازیکنان در صورت داشتن خال زمینه باید همان خال را بازی کنند؛ در غیر این صورت هر کارتی مجاز است.',
      'پس از ۱۳ دست، تیمی که بیش از ۶ دست ببرد به ازای هر دست بالای ۶ یک امتیاز می‌گیرد.',
      'اولین تیمی که به ۵ امتیاز برسد برنده مسابقه است.',
    ],
  },
  minPlayers: 4,
  maxPlayers: 4,
  teamPlay: true,
  offline: true,
  online: true,
  difficulty: 2,
  accent: '#2c7da0',
  minutes: 10,
  order: 11,
};

export interface WhistPlay {
  readonly seat: number;
  readonly card: Card;
}

export interface WhistState {
  readonly version: number;
  readonly players: readonly PlayerSpec[];
  readonly targetScore: number;
  readonly round: number;
  readonly phase: 'playing' | 'roundOver' | 'matchOver';
  readonly trumpSuit: Suit;
  readonly turn: number;
  readonly ledSuit: Suit | null;
  readonly hands: readonly [readonly Card[], readonly Card[], readonly Card[], readonly Card[]];
  readonly trick: readonly WhistPlay[];
  readonly lastTrick: { readonly plays: readonly WhistPlay[]; readonly winner: number } | null;
  readonly tricksByTeam: readonly [number, number];
  readonly tricksByPlayer: readonly [number, number, number, number];
  readonly scores: readonly [number, number];
  readonly seed: number | null;
}

export interface WhistView extends BaseView {
  readonly round: number;
  readonly targetScore: number;
  readonly trumpSuit: Suit;
  readonly ledSuit: Suit | null;
  readonly trick: readonly WhistPlay[];
  readonly lastTrick: { readonly plays: readonly WhistPlay[]; readonly winner: number } | null;
  readonly tricksByTeam: readonly [number, number];
}

function dealWhistRound(
  players: readonly PlayerSpec[],
  round: number,
  scores: readonly [number, number],
  targetScore: number,
  seed: number | null,
  explicitDeck?: readonly Card[],
  version = 1,
): WhistState {
  const deck = buildDeck(deriveRoundSeed(seed, round * 101), explicitDeck);
  const trumpSuit = deck[deck.length - 1]!.suit;
  const hands: [Card[], Card[], Card[], Card[]] = [[], [], [], []];
  for (let i = 0; i < 52; i += 1) {
    hands[i % 4]!.push(deck[i]!);
  }
  const sorted = hands.map((h) => sortHand(h)) as unknown as WhistState['hands'];
  return {
    version,
    players,
    targetScore,
    round,
    phase: 'playing',
    trumpSuit,
    turn: (round - 1) % 4,
    ledSuit: null,
    hands: sorted,
    trick: [],
    lastTrick: null,
    tricksByTeam: [0, 0],
    tricksByPlayer: [0, 0, 0, 0],
    scores,
    seed,
  };
}

function resolveWhistTrick(plays: readonly WhistPlay[], trump: Suit): number {
  const led = plays[0]!.card.suit;
  let best = plays[0]!;
  for (let i = 1; i < plays.length; i += 1) {
    const candidate = plays[i]!;
    const bestIsTrump = best.card.suit === trump;
    const candIsTrump = candidate.card.suit === trump;
    if (candIsTrump && !bestIsTrump) {
      best = candidate;
    } else if (candIsTrump && bestIsTrump && candidate.card.value > best.card.value) {
      best = candidate;
    } else if (!bestIsTrump && candidate.card.suit === led && candidate.card.value > best.card.value) {
      best = candidate;
    }
  }
  return best.seat;
}

function legalCardsFor(state: WhistState, seat: number): readonly Card[] {
  if (state.phase !== 'playing' || state.turn !== seat) return [];
  const hand = state.hands[seat] ?? [];
  if (!state.ledSuit) return hand;
  const suited = hand.filter((c) => c.suit === state.ledSuit);
  return suited.length > 0 ? suited : hand;
}

export const whistGame: GameDefinition<WhistState, WhistView> = {
  meta: WHIST_META,

  create(options: CreateOptions): WhistState {
    if (options.players.length !== 4) throw new Error('Whist requires exactly 4 players');
    const targetScore = Number(options.targetScore ?? 5);
    return dealWhistRound(options.players, 1, [0, 0], targetScore, options.seed ?? null, options.deck, 1);
  },

  legalActions(state: WhistState, seat: number): readonly GameAction[] {
    if (seat < 0 || seat >= state.players.length) return [];
    if (state.phase === 'roundOver') return [{ type: 'nextRound' }];
    if (state.phase !== 'playing' || state.turn !== seat) return [];
    return legalCardsFor(state, seat).map((c) => ({ type: 'playCard', cardId: c.id }));
  },

  act(state: WhistState, seat: number, action: GameAction): ApplyResult<WhistState> {
    if (seat < 0 || seat >= state.players.length) return fail('INVALID_SEAT', 'Invalid seat index');
    if (state.phase === 'matchOver') return fail('GAME_OVER', 'The match has already finished');

    if (action.type === 'nextRound') {
      if (state.phase !== 'roundOver') return fail('WRONG_PHASE', 'Round is still in progress');
      return ok(
        dealWhistRound(
          state.players,
          state.round + 1,
          state.scores,
          state.targetScore,
          state.seed,
          undefined,
          state.version + 1,
        ),
        [{ type: 'whist.roundStarted', round: state.round + 1 }],
      );
    }

    if (action.type !== 'playCard' && action.type !== 'play') {
      return fail('UNKNOWN_ACTION', `Unknown Whist action "${action.type}"`);
    }
    if (state.phase !== 'playing') return fail('WRONG_PHASE', 'Not in playing phase');
    if (state.turn !== seat) return fail('NOT_YOUR_TURN', 'It is not your turn');

    const cardId = String(action.cardId ?? '');
    const hand = state.hands[seat];
    if (!hasCard(hand, cardId)) return fail('CARD_NOT_IN_HAND', 'That card is not in your hand');
    const legal = legalCardsFor(state, seat);
    if (!legal.some((c) => c.id === cardId)) {
      return fail('MUST_FOLLOW_SUIT', `You must follow ${state.ledSuit}`);
    }

    const card = hand.find((c) => c.id === cardId)!;
    const nextHands = state.hands.map((h, idx) => (idx === seat ? removeCard(h, cardId) : h)) as unknown as WhistState['hands'];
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
        [{ type: 'whist.cardPlayed', seat, cardId }],
      );
    }

    const winner = resolveWhistTrick(trick, state.trumpSuit);
    const winningTeam = (winner % 2) as 0 | 1;
    const tricksByTeam: [number, number] = [state.tricksByTeam[0], state.tricksByTeam[1]];
    tricksByTeam[winningTeam] += 1;
    const tricksByPlayer = state.tricksByPlayer.map((t, i) => (i === winner ? t + 1 : t)) as unknown as WhistState['tricksByPlayer'];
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
          tricksByPlayer,
          turn: winner,
        },
        [{ type: 'whist.trickWon', winner, tricksByTeam }],
      );
    }

    const scores: [number, number] = [state.scores[0], state.scores[1]];
    if (tricksByTeam[0] > 6) scores[0] += tricksByTeam[0] - 6;
    if (tricksByTeam[1] > 6) scores[1] += tricksByTeam[1] - 6;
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
        tricksByPlayer,
        scores,
        turn: winner,
      },
      [{ type: 'whist.roundEnded', scores, tricksByTeam }],
    );
  },

  outcome(state: WhistState): Outcome | null {
    if (state.phase !== 'matchOver') return null;
    const winnerTeam = state.scores[0] >= state.scores[1] ? 0 : 1;
    return {
      winners: [winnerTeam],
      byTeam: true,
      scores: state.scores,
      summary: {
        en: `Team ${winnerTeam === 0 ? 'A' : 'B'} wins Whist ${state.scores[0]}–${state.scores[1]}!`,
        fa: `تیم ${winnerTeam === 0 ? 'الف' : 'ب'} با نتیجه ${state.scores[0]}–${state.scores[1]} برنده ویست شد!`,
      },
    };
  },

  view(state: WhistState, seat: number): WhistView {
    const hand = seat >= 0 && seat < 4 ? state.hands[seat] : [];
    const legal = this.legalActions(state, seat);
    const sym = suitSymbol(state.trumpSuit);
    const status =
      state.phase === 'matchOver'
        ? this.outcome(state)!.summary
        : state.phase === 'roundOver'
          ? {
              en: `Round ${state.round} complete · Tricks ${state.tricksByTeam[0]}–${state.tricksByTeam[1]}`,
              fa: `پایان دور ${state.round} · دست‌ها ${state.tricksByTeam[0]}–${state.tricksByTeam[1]}`,
            }
          : {
              en: `Trump ${sym} · ${state.players[state.turn]?.name ?? ''}'s turn · Tricks ${state.tricksByTeam[0]}–${state.tricksByTeam[1]}`,
              fa: `حکم ${sym} · نوبت ${state.players[state.turn]?.name ?? ''} · دست‌ها ${state.tricksByTeam[0]}–${state.tricksByTeam[1]}`,
            };

    return {
      gameId: 'whist',
      version: state.version,
      you: seat,
      turn: state.phase === 'playing' ? state.turn : null,
      phase: state.phase,
      seats: state.players.map((p, idx) => ({
        seat: idx,
        name: p.name,
        isBot: p.isBot,
        handCount: state.hands[idx].length,
        team: idx % 2,
        active: state.phase === 'playing' && state.turn === idx,
        label: {
          en: `${state.tricksByPlayer[idx]} tricks`,
          fa: `${state.tricksByPlayer[idx]} دست`,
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
      trumpSuit: state.trumpSuit,
      ledSuit: state.ledSuit,
      trick: state.trick,
      lastTrick: state.lastTrick,
      tricksByTeam: state.tricksByTeam,
    };
  },

  ai(state: WhistState, seat: number, difficulty: Difficulty, rng: () => number): GameAction | null {
    const view = this.view(state, seat);
    if (view.legal.length === 0) return null;
    if (view.legal[0]!.type === 'nextRound') return view.legal[0]!;
    if (difficulty === 'easy') {
      return view.legal[Math.floor(rng() * view.legal.length)]!;
    }
    const legalIds = new Set(view.legal.map((a) => String(a.cardId)));
    const cards = view.hand.filter((c) => legalIds.has(c.id));
    if (cards.length === 0) return view.legal[0]!;
    const sorted = [...cards].sort((a, b) => a.value - b.value);
    if (view.trick.length === 0) {
      const pick = difficulty === 'hard' ? sorted[sorted.length - 1]! : sorted[0]!;
      return { type: 'playCard', cardId: pick.id };
    }
    const partnerSeat = (seat + 2) % 4;
    const currentWinner = resolveWhistTrick(view.trick, view.trumpSuit);
    if (difficulty === 'hard' && currentWinner === partnerSeat) {
      return { type: 'playCard', cardId: sorted[0]!.id };
    }
    for (const c of sorted) {
      if (resolveWhistTrick([...view.trick, { seat, card: c }], view.trumpSuit) === seat) {
        return { type: 'playCard', cardId: c.id };
      }
    }
    return { type: 'playCard', cardId: sorted[0]!.id };
  },

  serialize(state: WhistState): unknown {
    return clone(state);
  },

  deserialize(data: unknown): WhistState {
    return clone(data as WhistState);
  },
};
