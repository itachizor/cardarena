/**
 * Cassino — classic 2-player 52-card Anglo-American fishing game.
 *
 * Rules:
 *  - 52-card deck: 4 cards dealt face-up to the table, 4 cards to each player
 *    per sub-deal (6 sub-deals across the 48 remaining cards).
 *  - Capture values: `A = 1`, `2..10 = face value`, `J = 11`, `Q = 12`, `K = 13`.
 *  - On your turn, play 1 card from your hand to capture a matching rank or a
 *    subset of table cards summing to your card's value, or trail it onto the table.
 *  - End-of-deal 11-point breakdown:
 *      • Most cards (> 26): `+3` pts
 *      • Most Spades (> 6): `+1` pt
 *      • Big Cassino (`10♦` / `d_10`): `+2` pts
 *      • Little Cassino (`2♠` / `s_2`): `+1` pt
 *      • Each Ace (`A♠, A♥, A♦, A♣`): `+1` pt each (4 pts total)
 *      • Plus `+1` pt for every Sweep (clearing the table)!
 */
import type { Card } from '@cardarena/rules-engine';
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

export function cassinoCaptureValue(card: Card): number {
  if (card.rank === 'A') return 1;
  if (card.rank === 'J') return 11;
  if (card.rank === 'Q') return 12;
  if (card.rank === 'K') return 13;
  return Number(card.rank);
}

export function cassinoValidCaptures(played: Card, table: readonly Card[]): readonly (readonly Card[])[] {
  const val = cassinoCaptureValue(played);
  const results: Card[][] = [];
  const n = table.length;
  for (let mask = 1; mask < 1 << n; mask += 1) {
    const subset: Card[] = [];
    let sum = 0;
    for (let i = 0; i < n; i += 1) {
      if (mask & (1 << i)) {
        subset.push(table[i]!);
        sum += cassinoCaptureValue(table[i]!);
      }
    }
    if (sum === val) {
      results.push(subset);
    }
  }
  return results;
}

export function scoreCassinoPile(cards: readonly Card[], sweeps: number): number {
  let pts = sweeps;
  for (const c of cards) {
    if (c.id === 'd_10') pts += 2; // Big Cassino
    if (c.id === 's_2') pts += 1; // Little Cassino
    if (c.rank === 'A') pts += 1; // Aces
  }
  return pts;
}

export const CASSINO_META: GameMeta = {
  id: 'cassino',
  name: { en: 'Cassino', fa: 'کاسینو' },
  tagline: {
    en: 'Hunt Big Cassino (10♦), Little Cassino (2♠), Spades, and Aces!',
    fa: 'شکار ۱۰ خشت (کاسینوی بزرگ)، ۲ پیک (کاسینوی کوچک)، پیک‌ها و آس‌ها!',
  },
  description: {
    en: 'The classic 52-card Anglo-American fishing game. Capture cards by matching rank or sum (A=1..10, J=11, Q=12, K=13) and compete for the 11 deck points plus table sweeps!',
    fa: 'بازی کلاسیک ۵۲ کارتی شکار ورق انگلیسی-آمریکایی. با کارت هم‌ارزش یا جمع اعداد، کارت‌های روی زمین را جمع کنید و امتیاز ۱۰ خشت، ۲ پیک، آس‌ها و پیک‌ها را ببرید!',
  },
  rules: {
    en: [
      '52-card deck; 4 cards start on the table and 4 cards are dealt to each player per sub-deal.',
      'Capture values: A = 1, 2–10 = face value, J = 11, Q = 12, K = 13.',
      'Play a card to capture any table card or subset summing to its value, or trail it onto the table.',
      'Clearing the table awards +1 Sweep point.',
      'Deck points (11 total): Most Cards (+3), Most Spades (+1), Big Cassino 10♦ (+2), Little Cassino 2♠ (+1), each Ace (+1).',
    ],
    fa: [
      'دسته ۵۲ کارتی؛ ۴ کارت روی زمین و در هر دست پخش ۴ کارت به هر بازیکن داده می‌شود.',
      'ارزش شکار کارت‌ها: آس=۱، ۲ تا ۱۰=عدد کارت، سرباز=۱۱، بی‌بی=۱۲، شاه=۱۳.',
      'کارت خود را برای گرفتن کارت هم‌ارزش یا جمع کارت‌های زمین بازی کنید، یا روی زمین بگذارید.',
      'خالی کردن کامل زمین ۱ امتیاز جارو (Sweep) دارد.',
      'امتیازات پایانی (۱۱ امتیاز پایه): بیشترین کارت (+۳)، بیشترین پیک (+۱)، ۱۰ خشت (+۲)، ۲ پیک (+۱) و هر آس (+۱).',
    ],
  },
  minPlayers: 2,
  maxPlayers: 2,
  teamPlay: false,
  offline: true,
  online: true,
  difficulty: 2,
  accent: '#4a4e69',
  minutes: 8,
  order: 27,
};

export interface CassinoState {
  readonly version: number;
  readonly players: readonly PlayerSpec[];
  readonly phase: 'playing' | 'matchOver';
  readonly turn: number;
  readonly stock: readonly Card[];
  readonly table: readonly Card[];
  readonly hands: readonly [readonly Card[], readonly Card[]];
  readonly captured: readonly [readonly Card[], readonly Card[]];
  readonly sweeps: readonly [number, number];
  readonly lastCapturer: number;
  readonly scores: readonly [number, number];
  readonly seed: number | null;
}

export interface CassinoView extends BaseView {
  readonly stockCount: number;
  readonly table: readonly Card[];
  readonly sweeps: readonly [number, number];
}

export const cassinoGame: GameDefinition<CassinoState, CassinoView> = {
  meta: CASSINO_META,

  create(options: CreateOptions): CassinoState {
    if (options.players.length !== 2) throw new Error('Cassino requires 2 players');
    const deck = buildDeck(options.seed ?? null, options.deck);
    const table = deck.slice(0, 4);
    const hand0 = deck.slice(4, 8);
    const hand1 = deck.slice(8, 12);
    const stock = deck.slice(12);
    return {
      version: 1,
      players: options.players,
      phase: 'playing',
      turn: 0,
      stock,
      table,
      hands: [hand0, hand1],
      captured: [[], []],
      sweeps: [0, 0],
      lastCapturer: 0,
      scores: [0, 0],
      seed: options.seed ?? null,
    };
  },

  legalActions(state: CassinoState, seat: number): readonly GameAction[] {
    if (seat < 0 || seat >= 2 || state.phase !== 'playing' || state.turn !== seat) return [];
    const actions: GameAction[] = [];
    for (const card of state.hands[seat]) {
      const caps = cassinoValidCaptures(card, state.table);
      for (const cap of caps) {
        actions.push({ type: 'play', cardId: card.id, captureIds: cap.map((c) => c.id) });
      }
      actions.push({ type: 'play', cardId: card.id, captureIds: [] });
    }
    return actions;
  },

  act(state: CassinoState, seat: number, action: GameAction): ApplyResult<CassinoState> {
    if (seat < 0 || seat >= 2) return fail('INVALID_SEAT', 'Invalid seat index');
    if (state.phase === 'matchOver') return fail('GAME_OVER', 'The match has already finished');
    if (state.turn !== seat) return fail('NOT_YOUR_TURN', 'It is not your turn');
    if (action.type !== 'play' && action.type !== 'playCard') {
      return fail('UNKNOWN_ACTION', `Unknown Cassino action "${action.type}"`);
    }

    const cardId = String(action.cardId ?? '');
    const hand = state.hands[seat];
    if (!hasCard(hand, cardId)) return fail('CARD_NOT_IN_HAND', 'Card is not in your hand');
    const card = hand.find((c) => c.id === cardId)!;

    const reqIds = Array.isArray(action.captureIds) ? (action.captureIds as readonly string[]) : [];
    if (reqIds.length > 0) {
      const possible = cassinoValidCaptures(card, state.table);
      const sortedReq = [...reqIds].sort().join(',');
      const valid = possible.some((cap) => cap.map((c) => c.id).sort().join(',') === sortedReq);
      if (!valid) return fail('INVALID_CAPTURE', 'Selected cards do not sum to played card value');
    }

    const nextHands: [Card[], Card[]] = [
      seat === 0 ? removeCard(state.hands[0], cardId) : state.hands[0].slice(),
      seat === 1 ? removeCard(state.hands[1], cardId) : state.hands[1].slice(),
    ];
    let table = state.table.slice();
    const captured: [Card[], Card[]] = [state.captured[0].slice(), state.captured[1].slice()];
    const sweeps: [number, number] = [state.sweeps[0], state.sweeps[1]];
    let lastCapturer = state.lastCapturer;

    if (reqIds.length > 0) {
      const capSet = new Set(reqIds);
      const taken = table.filter((c) => capSet.has(c.id));
      table = table.filter((c) => !capSet.has(c.id));
      captured[seat].push(card, ...taken);
      lastCapturer = seat;
      if (table.length === 0) {
        sweeps[seat] += 1;
      }
    } else {
      table.push(card);
    }

    const stock = state.stock.slice();
    if (nextHands[0].length === 0 && nextHands[1].length === 0 && stock.length >= 8) {
      nextHands[0] = stock.splice(0, 4);
      nextHands[1] = stock.splice(0, 4);
    }

    const dealFinished = stock.length === 0 && nextHands[0].length === 0 && nextHands[1].length === 0;
    if (dealFinished) {
      if (table.length > 0) {
        captured[lastCapturer].push(...table);
        table = [];
      }
      const scores: [number, number] = [
        scoreCassinoPile(captured[0], sweeps[0]),
        scoreCassinoPile(captured[1], sweeps[1]),
      ];
      if (captured[0].length > captured[1].length) scores[0] += 3;
      else if (captured[1].length > captured[0].length) scores[1] += 3;

      const sp0 = captured[0].filter((c) => c.suit === 'spades').length;
      const sp1 = captured[1].filter((c) => c.suit === 'spades').length;
      if (sp0 > sp1) scores[0] += 1;
      else if (sp1 > sp0) scores[1] += 1;

      return ok(
        {
          ...state,
          version: state.version + 1,
          phase: 'matchOver',
          stock,
          table,
          hands: nextHands,
          captured,
          sweeps,
          lastCapturer,
          scores,
          turn: 1 - seat,
        },
        [{ type: 'cassino.matchEnded', scores }],
      );
    }

    return ok(
      {
        ...state,
        version: state.version + 1,
        stock,
        table,
        hands: nextHands,
        captured,
        sweeps,
        lastCapturer,
        scores: [scoreCassinoPile(captured[0], sweeps[0]), scoreCassinoPile(captured[1], sweeps[1])],
        turn: 1 - seat,
      },
      [{ type: 'cassino.played', seat, cardId }],
    );
  },

  outcome(state: CassinoState): Outcome | null {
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
        en: `${names} wins Cassino (${state.scores[0]}–${state.scores[1]})!`,
        fa: `${names} با امتیاز ${state.scores[0]}–${state.scores[1]} برنده کاسینو شد!`,
      },
    };
  },

  view(state: CassinoState, seat: number): CassinoView {
    const hand = seat >= 0 && seat < 2 ? state.hands[seat] : [];
    const legal = this.legalActions(state, seat);
    const status =
      state.phase === 'matchOver'
        ? this.outcome(state)!.summary
        : {
            en: `Table (${state.table.length}) · Stock (${state.stock.length}) · Sweeps ${state.sweeps[0]}–${state.sweeps[1]} · ${state.players[state.turn]?.name ?? ''}'s turn`,
            fa: `زمین (${state.table.length}) · دسته (${state.stock.length}) · جارو ${state.sweeps[0]}–${state.sweeps[1]} · نوبت ${state.players[state.turn]?.name ?? ''}`,
          };

    return {
      gameId: 'cassino',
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
          en: `${state.captured[idx].length} cards · ${state.sweeps[idx]} sweeps`,
          fa: `${state.captured[idx].length} کارت · ${state.sweeps[idx]} جارو`,
        },
      })),
      hand,
      legal,
      status,
      outcome: this.outcome(state),
      scores: state.scores,
      canAct: legal.length > 0,
      stockCount: state.stock.length,
      table: state.table,
      sweeps: state.sweeps,
    };
  },

  ai(state: CassinoState, seat: number, difficulty: Difficulty, rng: () => number): GameAction | null {
    const view = this.view(state, seat);
    if (view.legal.length === 0) return null;
    if (difficulty === 'easy') {
      return view.legal[Math.floor(rng() * view.legal.length)]!;
    }
    let best = view.legal[0]!;
    let bestScore = -1;
    for (const act of view.legal) {
      const ids = (act.captureIds as readonly string[]) ?? [];
      let sc = ids.length * 2;
      if (ids.includes('d_10')) sc += 15;
      if (ids.includes('s_2')) sc += 10;
      if (sc > bestScore) {
        bestScore = sc;
        best = act;
      }
    }
    return best;
  },

  serialize(state: CassinoState): unknown {
    return clone(state);
  },

  deserialize(data: unknown): CassinoState {
    return clone(data as CassinoState);
  },
};
