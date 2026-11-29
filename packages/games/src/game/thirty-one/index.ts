/**
 * Thirty-One (Scat / Blitz) — 2–4 player 3-card draw/discard/knock game racing to 31.
 *
 * Rules:
 *  - Each player receives 3 cards; 1 card is turned face-up to start the discard pile.
 *  - Hand valuation (`evaluateThirtyOneHand(hand)`):
 *      • Card values: `A = 11`, `K/Q/J/10 = 10`, `2..9 = face value`.
 *      • Three of a kind (e.g. `7♠-7♥-7♦`): worth `30.5` points!
 *      • Otherwise: highest sum of cards belonging to a SINGLE suit (`max` over 4 suits).
 *  - On your turn:
 *      • Before drawing, you may `knock` (if nobody has knocked yet), giving every
 *        other player 1 final turn!
 *      • Or draw (`drawStock` or `drawDiscard`) and then `discard` 1 card down to 3 cards.
 *      • Instant Blitz: if a player reaches `31` after discarding (or starts with 31),
 *        the deal ends immediately!
 *  - Highest hand score wins the deal!
 */
import type { Card } from '@cardarena/rules-engine';
import { SUITS } from '@cardarena/rules-engine';
import { buildDeck, clone, hasCard, removeCard, sortHand } from '../../shared/cards.js';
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

export function thirtyOneCardPoints(card: Card): number {
  if (card.rank === 'A') return 11;
  if (card.rank === 'K' || card.rank === 'Q' || card.rank === 'J' || card.rank === '10') return 10;
  return card.value;
}

export function evaluateThirtyOneHand(hand: readonly Card[]): number {
  if (hand.length === 3 && hand[0]!.rank === hand[1]!.rank && hand[1]!.rank === hand[2]!.rank) {
    return 30.5;
  }
  let best = 0;
  for (const s of SUITS) {
    const sum = hand.filter((c) => c.suit === s).reduce((acc, c) => acc + thirtyOneCardPoints(c), 0);
    if (sum > best) best = sum;
  }
  return best;
}

export const THIRTY_ONE_META: GameMeta = {
  id: 'thirty-one',
  name: { en: 'Thirty-One (Scat)', fa: 'سی‌ویک (اسکات)' },
  tagline: {
    en: 'Build 31 in one suit, hit 30.5 trips, or knock early!',
    fa: 'در یک خال به ۳۱ برس، سه‌تایی ۳۰.۵ امتیازی بساز یا زود ناک کن!',
  },
  description: {
    en: 'Fast-paced 3-card draw-and-knock classic. Aces count 11 and court cards 10 in the same suit; three of a kind scores 30.5. Knock when you think your hand beats the table, or hit 31 for an instant Blitz!',
    fa: 'بازی پرسرعت ۳ کارتی. آس ۱۱ امتیاز و عکس‌ها ۱۰ امتیاز در یک خال دارند و سه کارت هم‌رتبه ۳۰.۵ امتیاز می‌گیرد. هر زمان دستتان قوی شد ناک کنید یا با رسیدن به ۳۱ بلافاصله برنده شوید!',
  },
  rules: {
    en: [
      '2 to 4 players, 3 cards dealt to each player plus 1 face-up discard card.',
      'Hand score is the highest sum of cards in a SINGLE suit (A = 11, K/Q/J/10 = 10, 2–9 = face).',
      'Three cards of the same rank (Three of a Kind) score 30.5 points.',
      'On your turn, either Knock (giving others 1 final turn) or Draw 1 card and Discard 1 card.',
      'Reaching 31 (Ace + two 10-value cards in one suit) ends the round immediately!',
    ],
    fa: [
      '۲ تا ۴ بازیکن، هر نفر ۳ کارت در دست به‌علاوه ۱ کارت رو روی زمین.',
      'امتیاز دست برابر بیشترین مجموع کارت‌های هم‌خال است (آس=۱۱، شاه/بی‌بی/سرباز/۱۰=۱۰).',
      'سه کارت هم‌رتبه (مثلاً سه تا هفت) ۳۰.۵ امتیاز دارد.',
      'در نوبت خود یا ناک (Knock) کنید تا دیگران فقط یک نوبت نهایی داشته باشند، یا کارت بکشید و یکی بسوزانید.',
      'رسیدن به امتیاز ۳۱ در یک خال بلافاصله بازی را به سود شما تمام می‌کند!',
    ],
  },
  minPlayers: 2,
  maxPlayers: 4,
  teamPlay: false,
  offline: true,
  online: true,
  difficulty: 1,
  accent: '#f4a261',
  minutes: 5,
  order: 29,
};

export interface ThirtyOneState {
  readonly version: number;
  readonly players: readonly PlayerSpec[];
  readonly phase: 'draw' | 'discard' | 'matchOver';
  readonly turn: number;
  readonly knocker: number | null;
  readonly stock: readonly Card[];
  readonly discardPile: readonly Card[];
  readonly hands: readonly (readonly Card[])[];
  readonly scores: readonly number[];
  readonly seed: number | null;
}

export interface ThirtyOneView extends BaseView {
  readonly stockCount: number;
  readonly discardTop: Card | null;
  readonly knocker: number | null;
  readonly yourPoints: number;
}

export const thirtyOneGame: GameDefinition<ThirtyOneState, ThirtyOneView> = {
  meta: THIRTY_ONE_META,

  create(options: CreateOptions): ThirtyOneState {
    const count = options.players.length;
    if (count < 2 || count > 4) throw new Error('Thirty-One requires 2 to 4 players');
    const deck = buildDeck(options.seed ?? null, options.deck);
    let cursor = 0;
    const hands: Card[][] = options.players.map(() =>
      sortHand([deck[cursor++]!, deck[cursor++]!, deck[cursor++]!]),
    );
    const discardPile = [deck[cursor++]!];
    const stock = deck.slice(cursor);
    const scores = hands.map((h) => Math.floor(evaluateThirtyOneHand(h)));
    return {
      version: 1,
      players: options.players,
      phase: 'draw',
      turn: 0,
      knocker: null,
      stock,
      discardPile,
      hands,
      scores,
      seed: options.seed ?? null,
    };
  },

  legalActions(state: ThirtyOneState, seat: number): readonly GameAction[] {
    if (seat < 0 || seat >= state.players.length || state.phase === 'matchOver' || state.turn !== seat) return [];
    if (state.phase === 'draw') {
      const actions: GameAction[] = [];
      if (state.stock.length > 0) actions.push({ type: 'drawStock' });
      if (state.discardPile.length > 0) actions.push({ type: 'drawDiscard' });
      if (state.knocker === null) actions.push({ type: 'knock' });
      return actions;
    }
    return state.hands[seat]!.map((c) => ({ type: 'discard', cardId: c.id }));
  },

  act(state: ThirtyOneState, seat: number, action: GameAction): ApplyResult<ThirtyOneState> {
    if (seat < 0 || seat >= state.players.length) return fail('INVALID_SEAT', 'Invalid seat index');
    if (state.phase === 'matchOver') return fail('GAME_OVER', 'The match has already finished');
    if (state.turn !== seat) return fail('NOT_YOUR_TURN', 'It is not your turn');

    const count = state.players.length;

    if (state.phase === 'draw') {
      if (action.type === 'knock') {
        if (state.knocker !== null) return fail('ALREADY_KNOCKED', 'Someone has already knocked');
        const nextTurn = (seat + 1) % count;
        return ok(
          {
            ...state,
            version: state.version + 1,
            knocker: seat,
            turn: nextTurn,
          },
          [{ type: 'thirtyOne.knocked', seat }],
        );
      }
      if (action.type === 'drawStock') {
        if (state.stock.length === 0) return fail('EMPTY_STOCK', 'Stock is empty');
        const drawn = state.stock[0]!;
        const stock = state.stock.slice(1);
        const hands = state.hands.map((h, i) => (i === seat ? sortHand([...h, drawn]) : h));
        return ok(
          {
            ...state,
            version: state.version + 1,
            phase: 'discard',
            stock,
            hands,
          },
          [{ type: 'thirtyOne.drewStock', seat }],
        );
      }
      if (action.type === 'drawDiscard') {
        if (state.discardPile.length === 0) return fail('EMPTY_DISCARD', 'Discard pile is empty');
        const drawn = state.discardPile[state.discardPile.length - 1]!;
        const discardPile = state.discardPile.slice(0, -1);
        const hands = state.hands.map((h, i) => (i === seat ? sortHand([...h, drawn]) : h));
        return ok(
          {
            ...state,
            version: state.version + 1,
            phase: 'discard',
            discardPile,
            hands,
          },
          [{ type: 'thirtyOne.drewDiscard', seat }],
        );
      }
      return fail('UNKNOWN_ACTION', `Invalid action "${action.type}" during draw phase`);
    }

    if (action.type !== 'discard') {
      return fail('UNKNOWN_ACTION', `Must discard a card (got "${action.type}")`);
    }
    const cardId = String(action.cardId ?? '');
    const hand = state.hands[seat]!;
    if (!hasCard(hand, cardId)) return fail('CARD_NOT_IN_HAND', 'Card is not in your hand');
    const card = hand.find((c) => c.id === cardId)!;
    const hands = state.hands.map((h, i) => (i === seat ? removeCard(h, cardId) : h));
    const discardPile = [...state.discardPile, card];
    const evals = hands.map((h) => evaluateThirtyOneHand(h));
    const scores = evals.map((v) => Math.floor(v));
    const nextTurn = (seat + 1) % count;

    const hitBlitz = evals[seat] === 31;
    const roundComplete = hitBlitz || nextTurn === state.knocker || state.stock.length === 0;

    return ok(
      {
        ...state,
        version: state.version + 1,
        phase: roundComplete ? 'matchOver' : 'draw',
        discardPile,
        hands,
        scores,
        turn: nextTurn,
      },
      [{ type: 'thirtyOne.discarded', seat, cardId }],
    );
  },

  outcome(state: ThirtyOneState): Outcome | null {
    if (state.phase !== 'matchOver') return null;
    const evals = state.hands.map((h) => evaluateThirtyOneHand(h));
    const maxVal = Math.max(...evals);
    const winners = evals.map((v, idx) => (v === maxVal ? idx : -1)).filter((idx) => idx >= 0);
    const names = winners.map((w) => state.players[w]?.name ?? `#${w + 1}`).join(', ');
    return {
      winners,
      byTeam: false,
      scores: state.scores,
      summary: {
        en: `${names} wins Thirty-One with ${maxVal} points!`,
        fa: `${names} با ${maxVal} امتیاز برنده سی‌ویک شد!`,
      },
    };
  },

  view(state: ThirtyOneState, seat: number): ThirtyOneView {
    const hand = seat >= 0 && seat < state.players.length ? state.hands[seat] : [];
    const legal = this.legalActions(state, seat);
    const yourPoints = evaluateThirtyOneHand(hand);
    const discardTop = state.discardPile.length > 0 ? state.discardPile[state.discardPile.length - 1]! : null;
    const status =
      state.phase === 'matchOver'
        ? this.outcome(state)!.summary
        : {
            en: `Your hand: ${yourPoints}/31 · ${state.knocker !== null ? `Knocked by ${state.players[state.knocker]?.name ?? ''} · ` : ''}${state.players[state.turn]?.name ?? ''}'s turn`,
            fa: `امتیاز دست شما: ${yourPoints} از ۳۱ · نوبت ${state.players[state.turn]?.name ?? ''}`,
          };

    return {
      gameId: 'thirty-one',
      version: state.version,
      you: seat,
      turn: state.phase === 'matchOver' ? null : state.turn,
      phase: state.phase,
      seats: state.players.map((p, idx) => ({
        seat: idx,
        name: p.name,
        isBot: p.isBot,
        handCount: state.hands[idx].length,
        active: state.phase !== 'matchOver' && state.turn === idx,
        label: {
          en: state.knocker === idx ? 'Knocked!' : `${state.hands[idx].length} cards`,
          fa: state.knocker === idx ? 'ناک کرد!' : `${state.hands[idx].length} کارت`,
        },
      })),
      hand,
      legal,
      status,
      outcome: this.outcome(state),
      scores: state.scores.map((sc, idx) => (state.phase === 'matchOver' || idx === seat ? sc : 0)),
      canAct: legal.length > 0,
      stockCount: state.stock.length,
      discardTop,
      knocker: state.knocker,
      yourPoints,
    };
  },

  ai(state: ThirtyOneState, seat: number, difficulty: Difficulty, rng: () => number): GameAction | null {
    const view = this.view(state, seat);
    if (view.legal.length === 0) return null;
    if (difficulty === 'easy') {
      return view.legal[Math.floor(rng() * view.legal.length)]!;
    }
    if (view.phase === 'draw') {
      if (view.yourPoints >= 27 && view.legal.some((a) => a.type === 'knock')) {
        return { type: 'knock' };
      }
      if (view.discardTop) {
        const withDiscard = [...view.hand, view.discardTop];
        for (const c of withDiscard) {
          if (evaluateThirtyOneHand(removeCard(withDiscard, c.id)) > view.yourPoints + 3) {
            return { type: 'drawDiscard' };
          }
        }
      }
      return view.legal.find((a) => a.type === 'drawStock') ?? view.legal[0]!;
    }

    let bestAct = view.legal[0]!;
    let bestScore = -1;
    for (const act of view.legal) {
      if (act.type === 'discard' && typeof act.cardId === 'string') {
        const sc = evaluateThirtyOneHand(removeCard(view.hand, act.cardId));
        if (sc > bestScore) {
          bestScore = sc;
          bestAct = act;
        }
      }
    }
    return bestAct;
  },

  serialize(state: ThirtyOneState): unknown {
    return clone(state);
  },

  deserialize(data: unknown): ThirtyOneState {
    return clone(data as ThirtyOneState);
  },
};
