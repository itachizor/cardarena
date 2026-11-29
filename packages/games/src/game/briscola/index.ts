/**
 * Briscola — classic 40-card Italian point-trick game (`2..7, J, Q, K, A`).
 *
 * Rules:
 *  - 40-card deck (`2, 3, 4, 5, 6, 7, J, Q, K, A` in all 4 suits).
 *  - Briscola rank & point hierarchy (note `3` ranks second only to `A`!):
 *      • `A` = 11 pts (power 10)
 *      • `3` = 10 pts (power 9)
 *      • `K` = 4 pts  (power 8)
 *      • `Q` = 3 pts  (power 7)
 *      • `J` = 2 pts  (power 6)
 *      • `7, 6, 5, 4, 2` = 0 pts (power 5..1)
 *    Total points in deck = 4 × 30 = 120 points.
 *  - Each player holds 3 cards; 1 upturned Briscola card at the bottom of the
 *    stock sets the trump suit (`briscolaSuit`).
 *  - There is NO obligation to follow suit in Briscola: any card in hand may
 *    always be played!
 *  - After each trick, players draw 1 card each from the stock (starting with
 *    the trick winner) until the stock is exhausted.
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

const BRISCOLA_RANKS = new Set(['2', '3', '4', '5', '6', '7', 'J', 'Q', 'K', 'A']);

export function briscolaPoints(card: Card): number {
  switch (card.rank) {
    case 'A':
      return 11;
    case '3':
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

export function briscolaRankPower(card: Card): number {
  switch (card.rank) {
    case 'A':
      return 10;
    case '3':
      return 9;
    case 'K':
      return 8;
    case 'Q':
      return 7;
    case 'J':
      return 6;
    case '7':
      return 5;
    case '6':
      return 4;
    case '5':
      return 3;
    case '4':
      return 2;
    default:
      return 1;
  }
}

export const BRISCOLA_META: GameMeta = {
  id: 'briscola',
  name: { en: 'Briscola', fa: 'بریسکولا' },
  tagline: {
    en: 'No follow-suit restriction. Guard your Aces and Threes!',
    fa: 'بدون اجبار پیروی از خال؛ مراقب آس‌ها و سه‌های ۱۰ امتیازی باش!',
  },
  description: {
    en: 'Italy’s beloved 40-card trump game. Aces (11 pts) and Threes (10 pts) hold the lion’s share of the 120 deck points, and players are never forced to follow suit — hold your trumps for the decisive ambush!',
    fa: 'بازی محبوب ۴۰ کارتی ایتالیایی. آس (۱۱ امتیاز) و سه (۱۰ امتیاز) باارزش‌ترین کارت‌های میدان هستند و هیچ اجباری برای پیروی از خال وجود ندارد!',
  },
  rules: {
    en: [
      '40-card deck (2–7, J, Q, K, A); total of 120 points per deal.',
      'Rank & point order: A (11 pts) > 3 (10 pts) > K (4 pts) > Q (3 pts) > J (2 pts) > 7 > 6 > 5 > 4 > 2 (0 pts).',
      'Each player holds 3 cards; the face-up card at the bottom of the stock sets the Briscola (trump) suit.',
      'Players may play ANY card in hand — following the led suit is never required.',
      'After each trick, players draw 1 card each from the stock starting with the trick winner. Highest point total out of 120 wins!',
    ],
    fa: [
      'دسته ۴۰ کارتی (۲ تا ۷، سرباز، بی‌بی، شاه و آس) با مجموع ۱۲۰ امتیاز.',
      'ترتیب قدرت و امتیاز: آس (۱۱) > سه (۱۰) > شاه (۴) > بی‌بی (۳) > سرباز (۲) > ۷ > ۶ > ۵ > ۴ > ۲ (۰ امتیاز).',
      'هر بازیکن ۳ کارت در دست دارد و کارت رو شده زیر دسته خال بریسکولا (حکم) را تعیین می‌کند.',
      'هیچ اجباری برای پیروی از خال زمینه وجود ندارد و هر کارتی را می‌توان بازی کرد.',
      'پس از هر دست، بازیکنان به نوبت از برنده دست یک کارت از دسته می‌کشند. بیشترین امتیاز از ۱۲۰ برنده است.',
    ],
  },
  minPlayers: 2,
  maxPlayers: 4,
  teamPlay: false,
  offline: true,
  online: true,
  difficulty: 2,
  accent: '#386641',
  minutes: 7,
  order: 15,
};

export interface BriscolaPlay {
  readonly seat: number;
  readonly card: Card;
}

export interface BriscolaState {
  readonly version: number;
  readonly players: readonly PlayerSpec[];
  readonly phase: 'playing' | 'matchOver';
  readonly trumpSuit: Suit;
  readonly trumpCard: Card;
  readonly turn: number;
  readonly stock: readonly Card[];
  readonly hands: readonly (readonly Card[])[];
  readonly trick: readonly BriscolaPlay[];
  readonly lastTrick: { readonly plays: readonly BriscolaPlay[]; readonly winner: number } | null;
  readonly scores: readonly number[];
  readonly seed: number | null;
}

export interface BriscolaView extends BaseView {
  readonly trumpSuit: Suit;
  readonly trumpCard: Card;
  readonly stockCount: number;
  readonly trick: readonly BriscolaPlay[];
  readonly lastTrick: { readonly plays: readonly BriscolaPlay[]; readonly winner: number } | null;
}

function resolveBriscolaTrick(plays: readonly BriscolaPlay[], trump: Suit): number {
  const led = plays[0]!.card.suit;
  let best = plays[0]!;
  for (let i = 1; i < plays.length; i += 1) {
    const cand = plays[i]!;
    const bTrump = best.card.suit === trump;
    const cTrump = cand.card.suit === trump;
    if (cTrump && !bTrump) best = cand;
    else if (cTrump && bTrump && briscolaRankPower(cand.card) > briscolaRankPower(best.card)) best = cand;
    else if (!bTrump && cand.card.suit === led && briscolaRankPower(cand.card) > briscolaRankPower(best.card)) best = cand;
  }
  return best.seat;
}

export const briscolaGame: GameDefinition<BriscolaState, BriscolaView> = {
  meta: BRISCOLA_META,

  create(options: CreateOptions): BriscolaState {
    const count = options.players.length;
    if (count < 2 || count > 4) throw new Error('Briscola requires 2 to 4 players');
    const full = buildDeck(options.seed ?? null, options.deck);
    let deck40 = full.filter((c) => BRISCOLA_RANKS.has(c.rank));
    if (count === 3) {
      // Remove 2♣ so 39 cards divide evenly by 3 players
      deck40 = deck40.filter((c) => c.id !== 'c_2');
    }
    const hands: Card[][] = options.players.map(() => []);
    let cursor = 0;
    for (let r = 0; r < 3; r += 1) {
      for (let s = 0; s < count; s += 1) {
        hands[s]!.push(deck40[cursor++]!);
      }
    }
    const stock = deck40.slice(cursor);
    const trumpCard = stock[stock.length - 1]!;
    return {
      version: 1,
      players: options.players,
      phase: 'playing',
      trumpSuit: trumpCard.suit,
      trumpCard,
      turn: 0,
      stock,
      hands,
      trick: [],
      lastTrick: null,
      scores: options.players.map(() => 0),
      seed: options.seed ?? null,
    };
  },

  legalActions(state: BriscolaState, seat: number): readonly GameAction[] {
    if (seat < 0 || seat >= state.players.length || state.phase !== 'playing' || state.turn !== seat) return [];
    return state.hands[seat]!.map((c) => ({ type: 'playCard', cardId: c.id }));
  },

  act(state: BriscolaState, seat: number, action: GameAction): ApplyResult<BriscolaState> {
    if (seat < 0 || seat >= state.players.length) return fail('INVALID_SEAT', 'Invalid seat index');
    if (state.phase === 'matchOver') return fail('GAME_OVER', 'The match has already finished');
    if (state.turn !== seat) return fail('NOT_YOUR_TURN', 'It is not your turn');
    if (action.type !== 'playCard' && action.type !== 'play') {
      return fail('UNKNOWN_ACTION', `Unknown Briscola action "${action.type}"`);
    }

    const cardId = String(action.cardId ?? '');
    const hand = state.hands[seat]!;
    if (!hasCard(hand, cardId)) return fail('CARD_NOT_IN_HAND', 'That card is not in your hand');
    const card = hand.find((c) => c.id === cardId)!;

    const hands = state.hands.map((h, idx) => (idx === seat ? removeCard(h, cardId) : h.slice()));
    const trick = [...state.trick, { seat, card }];
    const count = state.players.length;

    if (trick.length < count) {
      return ok(
        {
          ...state,
          version: state.version + 1,
          hands,
          trick,
          turn: (seat + 1) % count,
        },
        [{ type: 'briscola.cardPlayed', seat, cardId }],
      );
    }

    const winner = resolveBriscolaTrick(trick, state.trumpSuit);
    const pts = trick.reduce((acc, p) => acc + briscolaPoints(p.card), 0);
    const scores = state.scores.map((sc, idx) => (idx === winner ? sc + pts : sc));

    const stock = state.stock.slice();
    if (stock.length >= count) {
      for (let offset = 0; offset < count; offset += 1) {
        const s = (winner + offset) % count;
        hands[s]!.push(stock.shift()!);
      }
    }

    const remainingCards = hands.reduce((acc, h) => acc + h.length, 0);
    const phase: BriscolaState['phase'] = remainingCards === 0 ? 'matchOver' : 'playing';

    return ok(
      {
        ...state,
        version: state.version + 1,
        phase,
        stock,
        hands,
        trick: [],
        lastTrick: { plays: trick, winner },
        scores,
        turn: winner,
      },
      [{ type: 'briscola.trickWon', winner, points: pts }],
    );
  },

  outcome(state: BriscolaState): Outcome | null {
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
        en: `${names} wins Briscola with ${maxScore} points!`,
        fa: `${names} با ${maxScore} امتیاز برنده بریسکولا شد!`,
      },
    };
  },

  view(state: BriscolaState, seat: number): BriscolaView {
    const hand = seat >= 0 && seat < state.players.length ? state.hands[seat] : [];
    const legal = this.legalActions(state, seat);
    const sym = suitSymbol(state.trumpSuit);
    const status =
      state.phase === 'matchOver'
        ? this.outcome(state)!.summary
        : {
            en: `Briscola ${sym} · Stock ${state.stock.length} · ${state.players[state.turn]?.name ?? ''}'s turn`,
            fa: `بریسکولا ${sym} · دسته ${state.stock.length} · نوبت ${state.players[state.turn]?.name ?? ''}`,
          };

    return {
      gameId: 'briscola',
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
          en: `${state.scores[idx]} pts`,
          fa: `${state.scores[idx]} امتیاز`,
        },
      })),
      hand,
      legal,
      status,
      outcome: this.outcome(state),
      scores: state.scores,
      canAct: legal.length > 0,
      trumpSuit: state.trumpSuit,
      trumpCard: state.trumpCard,
      stockCount: state.stock.length,
      trick: state.trick,
      lastTrick: state.lastTrick,
    };
  },

  ai(state: BriscolaState, seat: number, difficulty: Difficulty, rng: () => number): GameAction | null {
    const view = this.view(state, seat);
    if (view.legal.length === 0) return null;
    if (difficulty === 'easy') {
      return view.legal[Math.floor(rng() * view.legal.length)]!;
    }
    const cards = [...view.hand].sort(
      (a, b) =>
        (a.suit === view.trumpSuit ? 20 : 0) +
        briscolaPoints(a) -
        ((b.suit === view.trumpSuit ? 20 : 0) + briscolaPoints(b)),
    );
    if (view.trick.length === 0) {
      return { type: 'playCard', cardId: cards[0]!.id };
    }
    const potPoints = view.trick.reduce((acc, p) => acc + briscolaPoints(p.card), 0);
    if (potPoints >= 10) {
      for (const c of cards) {
        if (resolveBriscolaTrick([...view.trick, { seat, card: c }], view.trumpSuit) === seat) {
          return { type: 'playCard', cardId: c.id };
        }
      }
    }
    return { type: 'playCard', cardId: cards[0]!.id };
  },

  serialize(state: BriscolaState): unknown {
    return clone(state);
  },

  deserialize(data: unknown): BriscolaState {
    return clone(data as BriscolaState);
  },
};
