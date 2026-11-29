/**
 * Big Two (Choh Dai Di / 鋤大D) — East Asian climbing game with strict 52-card
 * rank-and-suit ordering (`3♦` lowest, `2♠` highest).
 *
 * Rules:
 *  - 2 to 4 players; 13 cards dealt to each player.
 *  - Rank order: `3 < 4 < 5 < 6 < 7 < 8 < 9 < 10 < J < Q < K < A < 2`.
 *  - Suit tie-breaker order: `♦ (Diamonds) < ♣ (Clubs) < ♥ (Hearts) < ♠ (Spades)`.
 *  - Every card in the 52-card deck has a unique total power (`bigTwoCardPower`):
 *    `3♦` is the lowest card (`0`) and `2♠` ("Big Two") is the highest card (`51`).
 *  - Players climb over `discardTop` with any card of higher `bigTwoCardPower`
 *    or `pass`. When all opponents pass, the pile clears and the last player
 *    to play leads any card. First to shed all 13 cards wins!
 */
import type { Card, Suit } from '@cardarena/rules-engine';
import { suitSymbol } from '@cardarena/rules-engine';
import { buildDeck, clone, hasCard, removeCard } from '../../shared/cards.js';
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

const SUIT_WEIGHT: Record<Suit, number> = {
  diamonds: 0,
  clubs: 1,
  hearts: 2,
  spades: 3,
};

export function bigTwoCardPower(card: Card): number {
  const rankVal = card.rank === '2' ? 15 : card.value; // 3..15
  return (rankVal - 3) * 4 + SUIT_WEIGHT[card.suit];
}

export const BIG_TWO_META: GameMeta = {
  id: 'big-two',
  name: { en: 'Big Two (Choh Dai Di)', fa: 'بیگ تو (دو بزرگ)' },
  tagline: {
    en: 'Every card has a rank and suit power up to the 2♠.',
    fa: 'رقابت صعودی آسیای شرقی؛ از ۳♦ تا قدرتمندترین کارت یعنی ۲♠!',
  },
  description: {
    en: 'East Asia’s fast-paced climbing classic. Both rank (3 up to 2) and suit (♦ < ♣ < ♥ < ♠) determine power, so you can beat a same-rank card with a superior suit — and the 2♠ rules them all!',
    fa: 'بازی پرسرعت و تاکتیکی شرق آسیا. هم رتبه کارت (۳ تا ۲) و هم خال آن (♦ < ♣ < ♥ < ♠) در قدرت کارت مؤثرند؛ یعنی می‌توانید کارت هم‌رتبه را با خال قوی‌تر بزنید و ۲♠ پادشاه میز است!',
  },
  rules: {
    en: [
      '2 to 4 players, 13 cards dealt to each player.',
      'Rank order: 3 < 4 < 5 < 6 < 7 < 8 < 9 < 10 < J < Q < K < A < 2.',
      'Suit order: Diamonds (♦) < Clubs (♣) < Hearts (♥) < Spades (♠); 2♠ is the unbeatable Big Two.',
      'Play a card with higher rank-and-suit power than the pile top, or Pass.',
      'When all other players pass, the pile clears and you lead any card. First to empty their hand wins!',
    ],
    fa: [
      '۲ تا ۴ بازیکن، هر نفر ۱۳ کارت.',
      'ترتیب رتبه: ۳ < ۴ < ۵ < ۶ < ۷ < ۸ < ۹ < ۱۰ < سرباز < بی‌بی < شاه < آس < ۲.',
      'ترتیب خال‌ها: خشت (♦) < گشنیز (♣) < دل (♥) < پیک (♠)؛ بنابراین ۲♠ قوی‌ترین کارت بازی است.',
      'در نوبت خود کارتی قوی‌تر از کارت رو (از نظر رتبه یا خال بالاتر در رتبه مساوی) بازی کنید یا پاس دهید.',
      'اولین بازیکنی که ۱۳ کارت خود را تمام کند برنده است.',
    ],
  },
  minPlayers: 2,
  maxPlayers: 4,
  teamPlay: false,
  offline: true,
  online: true,
  difficulty: 2,
  accent: '#1d3557',
  minutes: 7,
  order: 23,
};

export interface BigTwoState {
  readonly version: number;
  readonly players: readonly PlayerSpec[];
  readonly phase: 'playing' | 'matchOver';
  readonly turn: number;
  readonly lastPlaySeat: number;
  readonly passesInRow: number;
  readonly discardTop: Card | null;
  readonly hands: readonly (readonly Card[])[];
  readonly scores: readonly number[];
  readonly winnerSeat: number | null;
  readonly seed: number | null;
}

export interface BigTwoView extends BaseView {
  readonly discardTop: Card | null;
  readonly lastPlaySeat: number;
}

export const bigTwoGame: GameDefinition<BigTwoState, BigTwoView> = {
  meta: BIG_TWO_META,

  create(options: CreateOptions): BigTwoState {
    const count = options.players.length;
    if (count < 2 || count > 4) throw new Error('Big Two requires 2 to 4 players');
    const deck = buildDeck(options.seed ?? null, options.deck);
    const hands: Card[][] = options.players.map((_, idx) =>
      deck.slice(idx * 13, (idx + 1) * 13).sort((a, b) => bigTwoCardPower(a) - bigTwoCardPower(b)),
    );
    return {
      version: 1,
      players: options.players,
      phase: 'playing',
      turn: 0,
      lastPlaySeat: 0,
      passesInRow: 0,
      discardTop: null,
      hands,
      scores: options.players.map(() => 0),
      winnerSeat: null,
      seed: options.seed ?? null,
    };
  },

  legalActions(state: BigTwoState, seat: number): readonly GameAction[] {
    if (seat < 0 || seat >= state.players.length || state.phase !== 'playing' || state.turn !== seat) return [];
    const hand = state.hands[seat]!;
    if (!state.discardTop) {
      return hand.map((c) => ({ type: 'playCard', cardId: c.id }));
    }
    const minPower = bigTwoCardPower(state.discardTop);
    const actions: GameAction[] = hand
      .filter((c) => bigTwoCardPower(c) > minPower)
      .map((c) => ({ type: 'playCard', cardId: c.id }));
    actions.push({ type: 'pass' });
    return actions;
  },

  act(state: BigTwoState, seat: number, action: GameAction): ApplyResult<BigTwoState> {
    if (seat < 0 || seat >= state.players.length) return fail('INVALID_SEAT', 'Invalid seat index');
    if (state.phase === 'matchOver') return fail('GAME_OVER', 'The match has already finished');
    if (state.turn !== seat) return fail('NOT_YOUR_TURN', 'It is not your turn');

    const count = state.players.length;

    if (action.type === 'pass') {
      if (!state.discardTop) return fail('CANNOT_PASS_LEAD', 'Leader of an empty pile must play a card');
      const passesInRow = state.passesInRow + 1;
      if (passesInRow >= count - 1) {
        return ok(
          {
            ...state,
            version: state.version + 1,
            discardTop: null,
            passesInRow: 0,
            turn: state.lastPlaySeat,
          },
          [{ type: 'bigTwo.pileCleared', leader: state.lastPlaySeat }],
        );
      }
      return ok(
        {
          ...state,
          version: state.version + 1,
          passesInRow,
          turn: (seat + 1) % count,
        },
        [{ type: 'bigTwo.passed', seat }],
      );
    }

    if (action.type !== 'playCard' && action.type !== 'play') {
      return fail('UNKNOWN_ACTION', `Unknown Big Two action "${action.type}"`);
    }

    const cardId = String(action.cardId ?? '');
    const hand = state.hands[seat]!;
    if (!hasCard(hand, cardId)) return fail('CARD_NOT_IN_HAND', 'Card is not in your hand');
    const card = hand.find((c) => c.id === cardId)!;
    if (state.discardTop && bigTwoCardPower(card) <= bigTwoCardPower(state.discardTop)) {
      return fail('CARD_TOO_LOW', 'Must play a card with higher Big Two power');
    }

    const hands = state.hands.map((h, i) => (i === seat ? removeCard(h, cardId) : h));
    if (hands[seat]!.length === 0) {
      const scores = state.players.map((_, idx) =>
        idx === seat ? hands.reduce((acc, h) => acc + h.length, 0) : 0,
      );
      return ok(
        {
          ...state,
          version: state.version + 1,
          phase: 'matchOver',
          hands,
          discardTop: card,
          scores,
          winnerSeat: seat,
        },
        [{ type: 'bigTwo.won', seat, scores }],
      );
    }

    // Playing 2♠ (power 51) cannot be beaten, so it immediately clears the pile!
    if (bigTwoCardPower(card) === 51) {
      return ok(
        {
          ...state,
          version: state.version + 1,
          hands,
          discardTop: null,
          lastPlaySeat: seat,
          passesInRow: 0,
          turn: seat,
        },
        [{ type: 'bigTwo.bigTwoCleared', seat }],
      );
    }

    return ok(
      {
        ...state,
        version: state.version + 1,
        hands,
        discardTop: card,
        lastPlaySeat: seat,
        passesInRow: 0,
        turn: (seat + 1) % count,
      },
      [{ type: 'bigTwo.cardPlayed', seat, cardId }],
    );
  },

  outcome(state: BigTwoState): Outcome | null {
    if (state.phase !== 'matchOver') return null;
    const winner = state.winnerSeat ?? 0;
    const name = state.players[winner]?.name ?? `#${winner + 1}`;
    return {
      winners: [winner],
      byTeam: false,
      scores: state.scores,
      summary: {
        en: `${name} wins Big Two!`,
        fa: `${name} برنده بیگ تو شد!`,
      },
    };
  },

  view(state: BigTwoState, seat: number): BigTwoView {
    const hand = seat >= 0 && seat < state.players.length ? state.hands[seat] : [];
    const legal = this.legalActions(state, seat);
    const status =
      state.phase === 'matchOver'
        ? this.outcome(state)!.summary
        : state.discardTop
          ? {
              en: `Top: ${state.discardTop.rank}${suitSymbol(state.discardTop.suit)} · ${state.players[state.turn]?.name ?? ''} to beat or pass`,
              fa: `کارت رو: ${state.discardTop.rank}${suitSymbol(state.discardTop.suit)} · نوبت ${state.players[state.turn]?.name ?? ''}`,
            }
          : {
              en: `Open table · ${state.players[state.turn]?.name ?? ''} leads any card`,
              fa: `میز خالی است · نوبت ${state.players[state.turn]?.name ?? ''}`,
            };

    return {
      gameId: 'big-two',
      version: state.version,
      you: seat,
      turn: state.phase === 'playing' ? state.turn : null,
      phase: state.phase,
      seats: state.players.map((p, idx) => ({
        seat: idx,
        name: p.name,
        isBot: p.isBot,
        handCount: state.hands[idx].length,
        active: state.phase === 'playing' && state.turn === idx,
        label: {
          en: `${state.hands[idx].length} cards left`,
          fa: `${state.hands[idx].length} کارت باقی‌مانده`,
        },
      })),
      hand,
      legal,
      status,
      outcome: this.outcome(state),
      scores: state.scores,
      canAct: legal.length > 0,
      discardTop: state.discardTop,
      lastPlaySeat: state.lastPlaySeat,
    };
  },

  ai(state: BigTwoState, seat: number, difficulty: Difficulty, rng: () => number): GameAction | null {
    const view = this.view(state, seat);
    if (view.legal.length === 0) return null;
    if (difficulty === 'easy') {
      return view.legal[Math.floor(rng() * view.legal.length)]!;
    }
    const cardMoves = view.legal.filter((a) => a.type === 'playCard');
    if (cardMoves.length > 0) {
      return cardMoves[0]!;
    }
    return view.legal[0]!;
  },

  serialize(state: BigTwoState): unknown {
    return clone(state);
  },

  deserialize(data: unknown): BigTwoState {
    return clone(data as BigTwoState);
  },
};
