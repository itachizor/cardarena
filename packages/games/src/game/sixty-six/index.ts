/**
 * Sixty-Six (Schnapsen) — 2-player 20-card Austrian/German point-trick & marriage game.
 *
 * Rules:
 *  - 20-card deck (`10, J, Q, K, A` in all 4 suits).
 *  - Card point values & rank order:
 *      `A = 11`, `10 = 10`, `K = 4`, `Q = 3`, `J = 2` (`A > 10 > K > Q > J`).
 *  - 5 cards dealt to each player; 1 face-up trump card at the bottom of the
 *    10-card talon.
 *  - While the talon is non-empty, players may play any card in hand (no
 *    obligation to follow suit), and after each trick the winner draws 1 card
 *    from the talon followed by the loser.
 *  - Once the talon is exhausted, players MUST follow the led suit if able.
 *  - Royal / Common Marriage: leading a `K` or `Q` while also holding the
 *    matching `Q` or `K` of the same suit automatically scores `+40` points
 *    in the trump suit or `+20` points in a non-trump suit!
 *  - The first player to reach `>= 66` points (or win the final trick) wins the deal.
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

const SIXTY_SIX_RANKS = new Set(['10', 'J', 'Q', 'K', 'A']);

export function sixtySixPoints(card: Card): number {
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

export const SIXTY_SIX_META: GameMeta = {
  id: 'sixty-six',
  name: { en: 'Sixty-Six (Schnapsen)', fa: 'شصت‌وشش (اشناپسن)' },
  tagline: {
    en: 'Score marriages and race to 66 card points.',
    fa: 'امتیاز ازدواج شاه و بی‌بی را بگیر و زودتر به ۶۶ برس.',
  },
  description: {
    en: 'The celebrated Central European 20-card duel (A=11, 10=10, K=4, Q=3, J=2). Free play applies while the talon lasts; Pair a King and Queen for a 20- or 40-point marriage and race to 66!',
    fa: 'دوئل مشهور ۲۰ کارتی اروپای مرکزی (آس=۱۱، ده=۱۰، شاه=۴، بی‌بی=۳، سرباز=۲). با جفت شاه و بی‌بی هم‌خال ۲۰ یا ۴۰ امتیاز ازدواج بگیرید و زودتر به ۶۶ برسید!',
  },
  rules: {
    en: [
      '20-card deck (10, J, Q, K, A in all four suits); rank order is A (11) > 10 (10) > K (4) > Q (3) > J (2).',
      'Each player holds 5 cards; a face-up card at the bottom of the talon sets the trump suit.',
      'While the talon has cards, there is no obligation to follow suit; once the talon is empty, following suit is mandatory.',
      'Leading a King or Queen while holding its mate of the same suit scores a Marriage (+40 in trump, +20 in non-trump).',
      'First player to reach 66 points (or win the final trick) wins the match.',
    ],
    fa: [
      'دسته ۲۰ کارتی (۱۰، سرباز، بی‌بی، شاه و آس)؛ ترتیب قدرت: آس (۱۱) > ۱۰ (۱۰) > شاه (۴) > بی‌بی (۳) > سرباز (۲).',
      'هر بازیکن ۵ کارت دارد و کارت رو شده زیر دسته خال حکم را مشخص می‌کند.',
      'تا زمانی که در دسته کارت باقی است پیروی از خال الزامی نیست؛ پس از اتمام دسته، پیروی از خال اجباری می‌شود.',
      'شروع دست با شاه یا بی‌بی در حالی که جفت هم‌خال آن را در دست دارید ۲۰ امتیاز (و در خال حکم ۴۰ امتیاز) ازدواج دارد.',
      'اولین بازیکنی که به ۶۶ امتیاز برسد یا آخرین دست را ببرد برنده است.',
    ],
  },
  minPlayers: 2,
  maxPlayers: 2,
  teamPlay: false,
  offline: true,
  online: true,
  difficulty: 2,
  accent: '#d4a373',
  minutes: 6,
  order: 14,
};

export interface SixtySixPlay {
  readonly seat: number;
  readonly card: Card;
}

export interface SixtySixState {
  readonly version: number;
  readonly players: readonly PlayerSpec[];
  readonly phase: 'playing' | 'matchOver';
  readonly trumpSuit: Suit;
  readonly trumpCard: Card;
  readonly turn: number;
  readonly ledSuit: Suit | null;
  readonly talon: readonly Card[];
  readonly hands: readonly [readonly Card[], readonly Card[]];
  readonly trick: readonly SixtySixPlay[];
  readonly lastTrick: { readonly plays: readonly SixtySixPlay[]; readonly winner: number } | null;
  readonly scores: readonly [number, number];
  readonly winnerSeat: number | null;
  readonly seed: number | null;
}

export interface SixtySixView extends BaseView {
  readonly trumpSuit: Suit;
  readonly trumpCard: Card;
  readonly talonCount: number;
  readonly trick: readonly SixtySixPlay[];
  readonly lastTrick: { readonly plays: readonly SixtySixPlay[]; readonly winner: number } | null;
}

function resolveSixtySixTrick(plays: readonly SixtySixPlay[], trump: Suit): number {
  const first = plays[0]!;
  const second = plays[1]!;
  if (second.card.suit === first.card.suit) {
    return sixtySixPoints(second.card) > sixtySixPoints(first.card) ? second.seat : first.seat;
  }
  if (second.card.suit === trump) return second.seat;
  return first.seat;
}

export const sixtySixGame: GameDefinition<SixtySixState, SixtySixView> = {
  meta: SIXTY_SIX_META,

  create(options: CreateOptions): SixtySixState {
    if (options.players.length !== 2) throw new Error('Sixty-Six requires exactly 2 players');
    const full = buildDeck(options.seed ?? null, options.deck);
    const deck20 = full.filter((c) => SIXTY_SIX_RANKS.has(c.rank));
    const hand0 = deck20.slice(0, 5);
    const hand1 = deck20.slice(5, 10);
    const talon = deck20.slice(10);
    const trumpCard = talon[talon.length - 1]!;
    return {
      version: 1,
      players: options.players,
      phase: 'playing',
      trumpSuit: trumpCard.suit,
      trumpCard,
      turn: 0,
      ledSuit: null,
      talon,
      hands: [hand0, hand1],
      trick: [],
      lastTrick: null,
      scores: [0, 0],
      winnerSeat: null,
      seed: options.seed ?? null,
    };
  },

  legalActions(state: SixtySixState, seat: number): readonly GameAction[] {
    if (seat < 0 || seat >= 2 || state.phase !== 'playing' || state.turn !== seat) return [];
    const hand = state.hands[seat];
    if (state.talon.length === 0 && state.ledSuit) {
      const suited = hand.filter((c) => c.suit === state.ledSuit);
      if (suited.length > 0) {
        return suited.map((c) => ({ type: 'playCard', cardId: c.id }));
      }
    }
    return hand.map((c) => ({ type: 'playCard', cardId: c.id }));
  },

  act(state: SixtySixState, seat: number, action: GameAction): ApplyResult<SixtySixState> {
    if (seat < 0 || seat >= 2) return fail('INVALID_SEAT', 'Invalid seat index');
    if (state.phase === 'matchOver') return fail('GAME_OVER', 'The match has already finished');
    if (state.turn !== seat) return fail('NOT_YOUR_TURN', 'It is not your turn');
    if (action.type !== 'playCard' && action.type !== 'play') {
      return fail('UNKNOWN_ACTION', `Unknown Sixty-Six action "${action.type}"`);
    }

    const cardId = String(action.cardId ?? '');
    const hand = state.hands[seat];
    if (!hasCard(hand, cardId)) return fail('CARD_NOT_IN_HAND', 'That card is not in your hand');
    const legal = this.legalActions(state, seat);
    if (!legal.some((a) => a.cardId === cardId)) {
      return fail('MUST_FOLLOW_SUIT', `Talon is empty; you must follow ${state.ledSuit}`);
    }

    const card = hand.find((c) => c.id === cardId)!;
    const scores: [number, number] = [state.scores[0], state.scores[1]];

    // Check Marriage bonus when leading K or Q and holding its mate of the same suit
    if (state.trick.length === 0 && (card.rank === 'K' || card.rank === 'Q')) {
      const mateRank = card.rank === 'K' ? 'Q' : 'K';
      if (hand.some((c) => c.suit === card.suit && c.rank === mateRank)) {
        scores[seat] += card.suit === state.trumpSuit ? 40 : 20;
      }
    }

    const nextHands: [Card[], Card[]] = [
      seat === 0 ? removeCard(state.hands[0], cardId) : state.hands[0].slice(),
      seat === 1 ? removeCard(state.hands[1], cardId) : state.hands[1].slice(),
    ];

    if (scores[seat] >= 66) {
      return ok(
        {
          ...state,
          version: state.version + 1,
          phase: 'matchOver',
          hands: nextHands,
          scores,
          winnerSeat: seat,
        },
        [{ type: 'sixtySix.marriageWon', seat, scores }],
      );
    }

    const trick = [...state.trick, { seat, card }];
    if (trick.length < 2) {
      return ok(
        {
          ...state,
          version: state.version + 1,
          hands: nextHands,
          trick,
          ledSuit: card.suit,
          scores,
          turn: 1 - seat,
        },
        [{ type: 'sixtySix.cardPlayed', seat, cardId }],
      );
    }

    const winner = resolveSixtySixTrick(trick, state.trumpSuit);
    const loser = 1 - winner;
    const trickPoints = sixtySixPoints(trick[0]!.card) + sixtySixPoints(trick[1]!.card);
    scores[winner] += trickPoints;

    const talon = state.talon.slice();
    if (talon.length >= 2) {
      nextHands[winner].push(talon.shift()!);
      nextHands[loser].push(talon.shift()!);
    }

    const cardsRemaining = nextHands[0].length + nextHands[1].length;
    if (scores[winner] >= 66 || cardsRemaining === 0) {
      if (cardsRemaining === 0 && scores[winner] < 66 && scores[loser] < 66) {
        scores[winner] += 10; // Last trick bonus
      }
      const finalWinner = scores[0] === scores[1] ? winner : scores[0] > scores[1] ? 0 : 1;
      return ok(
        {
          ...state,
          version: state.version + 1,
          phase: 'matchOver',
          talon,
          hands: nextHands,
          trick: [],
          ledSuit: null,
          lastTrick: { plays: trick, winner },
          scores,
          winnerSeat: finalWinner,
          turn: winner,
        },
        [{ type: 'sixtySix.matchEnded', winner: finalWinner, scores }],
      );
    }

    return ok(
      {
        ...state,
        version: state.version + 1,
        talon,
        hands: nextHands,
        trick: [],
        ledSuit: null,
        lastTrick: { plays: trick, winner },
        scores,
        turn: winner,
      },
      [{ type: 'sixtySix.trickWon', winner, scores }],
    );
  },

  outcome(state: SixtySixState): Outcome | null {
    if (state.phase !== 'matchOver') return null;
    const winner = state.winnerSeat ?? (state.scores[0] >= state.scores[1] ? 0 : 1);
    const name = state.players[winner]?.name ?? `#${winner + 1}`;
    return {
      winners: [winner],
      byTeam: false,
      scores: state.scores,
      summary: {
        en: `${name} wins Sixty-Six (${state.scores[0]}–${state.scores[1]})!`,
        fa: `${name} با امتیاز ${state.scores[0]}–${state.scores[1]} برنده شصت‌وشش شد!`,
      },
    };
  },

  view(state: SixtySixState, seat: number): SixtySixView {
    const hand = seat >= 0 && seat < 2 ? state.hands[seat] : [];
    const legal = this.legalActions(state, seat);
    const sym = suitSymbol(state.trumpSuit);
    const status =
      state.phase === 'matchOver'
        ? this.outcome(state)!.summary
        : {
            en: `Trump ${sym} · Talon ${state.talon.length} · ${state.players[state.turn]?.name ?? ''}'s turn (${state.scores[0]}–${state.scores[1]} / 66)`,
            fa: `حکم ${sym} · دسته ${state.talon.length} · نوبت ${state.players[state.turn]?.name ?? ''} (${state.scores[0]}–${state.scores[1]} از ۶۶)`,
          };

    return {
      gameId: 'sixty-six',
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
          en: `${state.scores[idx]} / 66 pts`,
          fa: `${state.scores[idx]} از ۶۶ امتیاز`,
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
      talonCount: state.talon.length,
      trick: state.trick,
      lastTrick: state.lastTrick,
    };
  },

  ai(state: SixtySixState, seat: number, difficulty: Difficulty, rng: () => number): GameAction | null {
    const view = this.view(state, seat);
    if (view.legal.length === 0) return null;
    if (difficulty === 'easy') {
      return view.legal[Math.floor(rng() * view.legal.length)]!;
    }
    const legalIds = new Set(view.legal.map((a) => String(a.cardId)));
    const cards = view.hand.filter((c) => legalIds.has(c.id));
    if (cards.length === 0) return view.legal[0]!;

    // If leading, check if we can score a marriage
    if (view.trick.length === 0) {
      for (const c of cards) {
        if (c.rank === 'K' || c.rank === 'Q') {
          const mate = c.rank === 'K' ? 'Q' : 'K';
          if (view.hand.some((h) => h.suit === c.suit && h.rank === mate)) {
            return { type: 'playCard', cardId: c.id };
          }
        }
      }
    }

    const sorted = [...cards].sort((a, b) => sixtySixPoints(a) - sixtySixPoints(b));
    if (view.trick.length === 1) {
      for (const c of sorted) {
        if (resolveSixtySixTrick([...view.trick, { seat, card: c }], view.trumpSuit) === seat) {
          return { type: 'playCard', cardId: c.id };
        }
      }
    }
    return { type: 'playCard', cardId: sorted[0]!.id };
  },

  serialize(state: SixtySixState): unknown {
    return clone(state);
  },

  deserialize(data: unknown): SixtySixState {
    return clone(data as SixtySixState);
  },
};
