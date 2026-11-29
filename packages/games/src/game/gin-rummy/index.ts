/**
 * Gin Rummy — classic 2-player 10-card draw-and-discard with Knock, Gin (+25),
 * and Undercut (+25).
 *
 * Rules:
 *  - 2 players, 10 cards each, 1 face-up discard card, 31-card stock.
 *  - Card deadwood values: `A = 1`, `2..10 = face value`, `J/Q/K = 10`.
 *  - Valid melds: 3+ cards of the same rank (set) or 3+ consecutive cards of
 *    the same suit (run, with Ace low `A-2-3`). `computeDeadwood(hand)` finds
 *    the disjoint meld partition that minimizes remaining deadwood points!
 *  - Turn structure:
 *      1. Draw phase: `drawStock` or `drawDiscard`.
 *      2. Discard / Knock phase (with 11 cards in hand):
 *          • `discard` a card to end your turn, OR
 *          • `knock` by discarding `cardId` if the remaining 10-card hand has
 *            `deadwood <= 10`!
 *  - Scoring on Knock / Gin:
 *      • Gin (`knockerDeadwood === 0`): Knocker scores `25 + defenderDeadwood`!
 *      • Standard Knock (`0 < knockerDeadwood <= 10`):
 *          - If `knockerDeadwood < defenderDeadwood`: Knocker scores `defenderDeadwood - knockerDeadwood`.
 *          - If `defenderDeadwood <= knockerDeadwood` (Undercut!): Defender scores
 *            `25 + (knockerDeadwood - defenderDeadwood)`!
 */
import type { Card } from '@cardarena/rules-engine';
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

export function ginCardDeadwood(card: Card): number {
  if (card.rank === 'A') return 1;
  if (card.rank === 'K' || card.rank === 'Q' || card.rank === 'J' || card.rank === '10') return 10;
  return card.value;
}

function ginRankOrder(card: Card): number {
  if (card.rank === 'A') return 1;
  return card.value;
}

/**
 * Computes the minimum deadwood total for a Gin Rummy hand by searching all
 * disjoint sets and runs.
 */
export function computeGinDeadwood(cards: readonly Card[]): number {
  const total = cards.reduce((acc, c) => acc + ginCardDeadwood(c), 0);
  const candidateMelds: Card[][] = [];

  // Sets of 3 or 4 cards of same rank
  const byRank = new Map<string, Card[]>();
  for (const c of cards) {
    const list = byRank.get(c.rank) ?? [];
    list.push(c);
    byRank.set(c.rank, list);
  }
  for (const group of byRank.values()) {
    if (group.length >= 3) candidateMelds.push(group.slice(0, 3));
    if (group.length === 4) {
      candidateMelds.push(group.slice(0, 4));
      for (let skip = 0; skip < 4; skip += 1) {
        candidateMelds.push(group.filter((_, i) => i !== skip));
      }
    }
  }

  // Same-suit runs of length 3..5
  const bySuit = new Map<string, Card[]>();
  for (const c of cards) {
    const list = bySuit.get(c.suit) ?? [];
    list.push(c);
    bySuit.set(c.suit, list);
  }
  for (const group of bySuit.values()) {
    const sorted = [...group].sort((a, b) => ginRankOrder(a) - ginRankOrder(b));
    for (let i = 0; i < sorted.length; i += 1) {
      const run: Card[] = [sorted[i]!];
      for (let j = i + 1; j < sorted.length; j += 1) {
        if (ginRankOrder(sorted[j]!) === ginRankOrder(run[run.length - 1]!) + 1) {
          run.push(sorted[j]!);
          if (run.length >= 3) candidateMelds.push([...run]);
        } else if (ginRankOrder(sorted[j]!) > ginRankOrder(run[run.length - 1]!) + 1) {
          break;
        }
      }
    }
  }

  let bestMeldSum = 0;
  function dfs(idx: number, usedIds: Set<string>, currentSum: number): void {
    if (currentSum > bestMeldSum) bestMeldSum = currentSum;
    for (let i = idx; i < candidateMelds.length; i += 1) {
      const meld = candidateMelds[i]!;
      if (meld.some((c) => usedIds.has(c.id))) continue;
      const meldPts = meld.reduce((acc, c) => acc + ginCardDeadwood(c), 0);
      for (const c of meld) usedIds.add(c.id);
      dfs(i + 1, usedIds, currentSum + meldPts);
      for (const c of meld) usedIds.delete(c.id);
    }
  }
  dfs(0, new Set(), 0);
  return total - bestMeldSum;
}

export const GIN_RUMMY_META: GameMeta = {
  id: 'gin-rummy',
  name: { en: 'Gin Rummy', fa: 'جین رامی' },
  tagline: {
    en: 'Conceal your melds, knock at 10 or under, or declare a 25-point Gin!',
    fa: 'ست‌ها و ردیف‌ها را در دست بساز، زیر ۱۰ امتیاز ناک کن یا با «جین» ۲۵ امتیاز جایزه بگیر!',
  },
  description: {
    en: 'The golden-age Hollywood two-player Rummy duel. Form hidden sets and runs in your 10-card hand; knock as soon as your unmatched deadwood drops to 10 or less, go Gin for a +25 bonus, or undercut a premature knocker for +25!',
    fa: 'نسخه دونفره و تاکتیکی رامی که در آن کارت‌ها تا لحظه ناک در دست پنهان می‌مانند. وقتی مجموع کارت‌های جفت‌نشده (Deadwood) به ۱۰ یا کمتر رسید ناک کنید یا با صفر کردن آن «جین» بزنید!',
  },
  rules: {
    en: [
      '2 players, 10 cards each; Aces count 1 pt, face cards 10 pts, and number cards face value.',
      'Each turn, draw 1 card from the stock or discard pile, then discard 1 card.',
      'Melds are kept secret in hand until someone Knocks (requires unmatched deadwood <= 10 after discarding).',
      'Going Gin (0 deadwood) awards a +25 bonus plus all of the opponent’s deadwood points.',
      'If the defender’s deadwood is <= a non-Gin knocker’s deadwood, the defender scores a +25 Undercut bonus!',
    ],
    fa: [
      '۲ بازیکن، هر نفر ۱۰ کارت؛ آس ۱ امتیاز، عکس‌ها ۱۰ امتیاز و سایر کارت‌ها به ارزش عدد خود هستند.',
      'در هر نوبت یک کارت از دسته یا از رو بکشید و سپس یک کارت بسوزانید.',
      'ردیف‌ها و ست‌ها تا پایان دست مخفی می‌مانند؛ وقتی امتیاز کارت‌های تکی به ۱۰ یا کمتر رسید می‌توانید ناک (Knock) کنید.',
      'جین کامل (صفر بودن کارت‌های تکی) ۲۵ امتیاز پاداش به‌علاوه کل امتیاز کارت‌های تکی حریف دارد.',
      'اگر امتیاز تکی مدافع مساوی یا کمتر از ناک‌کننده باشد، مدافع «آندرکات» کرده و ۲۵ امتیاز پاداش می‌گیرد!',
    ],
  },
  minPlayers: 2,
  maxPlayers: 2,
  teamPlay: false,
  offline: true,
  online: true,
  difficulty: 2,
  accent: '#2a9d8f',
  minutes: 8,
  order: 28,
};

export interface GinRummyState {
  readonly version: number;
  readonly players: readonly PlayerSpec[];
  readonly phase: 'draw' | 'discard' | 'matchOver';
  readonly turn: number;
  readonly stock: readonly Card[];
  readonly discardPile: readonly Card[];
  readonly hands: readonly [readonly Card[], readonly Card[]];
  readonly deadwood: readonly [number, number];
  readonly scores: readonly [number, number];
  readonly winnerSeat: number | null;
  readonly seed: number | null;
}

export interface GinRummyView extends BaseView {
  readonly stockCount: number;
  readonly discardTop: Card | null;
  readonly yourDeadwood: number;
}

export const ginRummyGame: GameDefinition<GinRummyState, GinRummyView> = {
  meta: GIN_RUMMY_META,

  create(options: CreateOptions): GinRummyState {
    if (options.players.length !== 2) throw new Error('Gin Rummy requires 2 players');
    const deck = buildDeck(options.seed ?? null, options.deck);
    const hand0 = sortHand(deck.slice(0, 10));
    const hand1 = sortHand(deck.slice(10, 20));
    const discardPile = [deck[20]!];
    const stock = deck.slice(21);
    return {
      version: 1,
      players: options.players,
      phase: 'draw',
      turn: 0,
      stock,
      discardPile,
      hands: [hand0, hand1],
      deadwood: [computeGinDeadwood(hand0), computeGinDeadwood(hand1)],
      scores: [0, 0],
      winnerSeat: null,
      seed: options.seed ?? null,
    };
  },

  legalActions(state: GinRummyState, seat: number): readonly GameAction[] {
    if (seat < 0 || seat >= 2 || state.phase === 'matchOver' || state.turn !== seat) return [];
    if (state.phase === 'draw') {
      const actions: GameAction[] = [];
      if (state.stock.length > 0) actions.push({ type: 'drawStock' });
      if (state.discardPile.length > 0) actions.push({ type: 'drawDiscard' });
      return actions;
    }

    const hand = state.hands[seat];
    const actions: GameAction[] = [];
    for (const c of hand) {
      const remaining = removeCard(hand, c.id);
      if (computeGinDeadwood(remaining) <= 10) {
        actions.push({ type: 'knock', cardId: c.id });
      }
      actions.push({ type: 'discard', cardId: c.id });
    }
    return actions;
  },

  act(state: GinRummyState, seat: number, action: GameAction): ApplyResult<GinRummyState> {
    if (seat < 0 || seat >= 2) return fail('INVALID_SEAT', 'Invalid seat index');
    if (state.phase === 'matchOver') return fail('GAME_OVER', 'The match has already finished');
    if (state.turn !== seat) return fail('NOT_YOUR_TURN', 'It is not your turn');

    if (state.phase === 'draw') {
      if (action.type === 'drawStock') {
        if (state.stock.length === 0) return fail('EMPTY_STOCK', 'Stock is empty');
        const drawn = state.stock[0]!;
        const stock = state.stock.slice(1);
        const hands: [Card[], Card[]] = [
          seat === 0 ? sortHand([...state.hands[0], drawn]) : state.hands[0].slice(),
          seat === 1 ? sortHand([...state.hands[1], drawn]) : state.hands[1].slice(),
        ];
        return ok(
          {
            ...state,
            version: state.version + 1,
            phase: 'discard',
            stock,
            hands,
          },
          [{ type: 'ginRummy.drewStock', seat }],
        );
      }
      if (action.type === 'drawDiscard') {
        if (state.discardPile.length === 0) return fail('EMPTY_DISCARD', 'Discard pile is empty');
        const drawn = state.discardPile[state.discardPile.length - 1]!;
        const discardPile = state.discardPile.slice(0, -1);
        const hands: [Card[], Card[]] = [
          seat === 0 ? sortHand([...state.hands[0], drawn]) : state.hands[0].slice(),
          seat === 1 ? sortHand([...state.hands[1], drawn]) : state.hands[1].slice(),
        ];
        return ok(
          {
            ...state,
            version: state.version + 1,
            phase: 'discard',
            discardPile,
            hands,
          },
          [{ type: 'ginRummy.drewDiscard', seat }],
        );
      }
      return fail('WRONG_PHASE', 'Must draw from stock or discard pile first');
    }

    if (action.type !== 'discard' && action.type !== 'knock') {
      return fail('UNKNOWN_ACTION', `Unknown Gin Rummy action "${action.type}"`);
    }

    const cardId = String(action.cardId ?? '');
    const hand = state.hands[seat];
    if (!hasCard(hand, cardId)) return fail('CARD_NOT_IN_HAND', 'Card is not in your hand');
    const card = hand.find((c) => c.id === cardId)!;
    const remaining = removeCard(hand, cardId);
    const knockerDw = computeGinDeadwood(remaining);

    if (action.type === 'knock' && knockerDw > 10) {
      return fail('DEADWOOD_TOO_HIGH', `Cannot knock with ${knockerDw} deadwood (must be <= 10)`);
    }

    const nextHands: [Card[], Card[]] = [
      seat === 0 ? remaining : state.hands[0].slice(),
      seat === 1 ? remaining : state.hands[1].slice(),
    ];
    const discardPile = [...state.discardPile, card];
    const deadwood: [number, number] = [
      computeGinDeadwood(nextHands[0]),
      computeGinDeadwood(nextHands[1]),
    ];

    if (action.type === 'knock' || state.stock.length === 0) {
      const other = 1 - seat;
      const defDw = deadwood[other];
      const scores: [number, number] = [0, 0];
      let winner = seat;

      if (action.type === 'knock') {
        if (knockerDw === 0) {
          scores[seat] = 25 + defDw;
          winner = seat;
        } else if (knockerDw < defDw) {
          scores[seat] = defDw - knockerDw;
          winner = seat;
        } else {
          // Undercut!
          scores[other] = 25 + (knockerDw - defDw);
          winner = other;
        }
      } else {
        // Stock exhausted: lower deadwood wins difference
        winner = deadwood[0] <= deadwood[1] ? 0 : 1;
        scores[winner] = Math.max(10, Math.abs(deadwood[0] - deadwood[1]));
      }

      return ok(
        {
          ...state,
          version: state.version + 1,
          phase: 'matchOver',
          discardPile,
          hands: nextHands,
          deadwood,
          scores,
          winnerSeat: winner,
        },
        [{ type: 'ginRummy.ended', winner, scores, deadwood }],
      );
    }

    return ok(
      {
        ...state,
        version: state.version + 1,
        phase: 'draw',
        discardPile,
        hands: nextHands,
        deadwood,
        turn: 1 - seat,
      },
      [{ type: 'ginRummy.discarded', seat, cardId }],
    );
  },

  outcome(state: GinRummyState): Outcome | null {
    if (state.phase !== 'matchOver') return null;
    const winner = state.winnerSeat ?? (state.scores[0] >= state.scores[1] ? 0 : 1);
    const name = state.players[winner]?.name ?? `#${winner + 1}`;
    return {
      winners: [winner],
      byTeam: false,
      scores: state.scores,
      summary: {
        en: `${name} wins Gin Rummy with ${state.scores[winner]} points (Deadwood ${state.deadwood[0]}–${state.deadwood[1]})!`,
        fa: `${name} با ${state.scores[winner]} امتیاز برنده جین رامی شد (امتیاز تکی ${state.deadwood[0]}–${state.deadwood[1]})!`,
      },
    };
  },

  view(state: GinRummyState, seat: number): GinRummyView {
    const hand = seat >= 0 && seat < 2 ? state.hands[seat] : [];
    const legal = this.legalActions(state, seat);
    const yourDeadwood = computeGinDeadwood(hand);
    const discardTop = state.discardPile.length > 0 ? state.discardPile[state.discardPile.length - 1]! : null;
    const status =
      state.phase === 'matchOver'
        ? this.outcome(state)!.summary
        : {
            en: `Your deadwood: ${yourDeadwood} · Stock: ${state.stock.length} · ${state.players[state.turn]?.name ?? ''} (${state.phase})`,
            fa: `امتیاز تکی شما: ${yourDeadwood} · دسته: ${state.stock.length} · نوبت ${state.players[state.turn]?.name ?? ''}`,
          };

    return {
      gameId: 'gin-rummy',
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
          en: `${state.hands[idx].length} cards`,
          fa: `${state.hands[idx].length} کارت`,
        },
      })),
      hand,
      legal,
      status,
      outcome: this.outcome(state),
      scores: state.scores,
      canAct: legal.length > 0,
      stockCount: state.stock.length,
      discardTop,
      yourDeadwood,
    };
  },

  ai(state: GinRummyState, seat: number, difficulty: Difficulty, rng: () => number): GameAction | null {
    const view = this.view(state, seat);
    if (view.legal.length === 0) return null;
    if (difficulty === 'easy') {
      return view.legal[Math.floor(rng() * view.legal.length)]!;
    }
    if (view.phase === 'draw') {
      if (view.discardTop) {
        const currentDw = computeGinDeadwood(view.hand);
        const withDiscard = [...view.hand, view.discardTop];
        for (const c of withDiscard) {
          if (computeGinDeadwood(removeCard(withDiscard, c.id)) < currentDw - 3) {
            return { type: 'drawDiscard' };
          }
        }
      }
      return view.legal.find((a) => a.type === 'drawStock') ?? view.legal[0]!;
    }

    const knockMove = view.legal.find((a) => a.type === 'knock');
    if (knockMove) return knockMove;

    let bestDiscard = view.legal[0]!;
    let bestDw = Infinity;
    for (const act of view.legal) {
      if (act.type === 'discard' && typeof act.cardId === 'string') {
        const dw = computeGinDeadwood(removeCard(view.hand, act.cardId));
        if (dw < bestDw) {
          bestDw = dw;
          bestDiscard = act;
        }
      }
    }
    return bestDiscard;
  },

  serialize(state: GinRummyState): unknown {
    return clone(state);
  },

  deserialize(data: unknown): GinRummyState {
    return clone(data as GinRummyState);
  },
};
