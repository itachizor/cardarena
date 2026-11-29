/**
 * Scopa — classic 2-player 40-card Italian fishing & sweep game.
 *
 * Rules:
 *  - 40-card Italian deck (`A, 2, 3, 4, 5, 6, 7, J, Q, K` in all 4 suits;
 *    capture values: `A=1, 2..7=face, J=8, Q=9, K=10`).
 *  - 4 cards dealt face-up to the table; 3 cards dealt to each player per
 *    sub-deal (6 sub-deals across the remaining 36 cards).
 *  - Capture precedence rule: if a played card matches the value of a SINGLE
 *    table card, it must capture that single card; otherwise it may capture a
 *    subset of table cards whose values sum to the played card's value. If no
 *    capture is possible, the card is trailed onto the table.
 *  - Clearing the table on any non-final play awards `+1` Scopa!
 *  - End-of-deal category points:
 *      • Carte (most cards > 20): `+1`
 *      • Denari (most Diamonds > 5): `+1`
 *      • Settebello (`7♦` / `d_7`): `+1`
 *      • Primiera (highest prime score across suits, where `7=21, 6=18, A=16`): `+1`
 *      • Plus `+1` per Scopa!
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

const SCOPA_RANKS = new Set(['A', '2', '3', '4', '5', '6', '7', 'J', 'Q', 'K']);

export function scopaCaptureValue(card: Card): number {
  switch (card.rank) {
    case 'A':
      return 1;
    case 'J':
      return 8;
    case 'Q':
      return 9;
    case 'K':
      return 10;
    default:
      return Number(card.rank);
  }
}

export function scopaValidCaptures(played: Card, table: readonly Card[]): readonly (readonly Card[])[] {
  const val = scopaCaptureValue(played);
  const singleMatches = table.filter((c) => scopaCaptureValue(c) === val);
  if (singleMatches.length > 0) {
    return singleMatches.map((c) => [c]);
  }
  const results: Card[][] = [];
  const n = table.length;
  for (let mask = 1; mask < 1 << n; mask += 1) {
    const subset: Card[] = [];
    let sum = 0;
    for (let i = 0; i < n; i += 1) {
      if (mask & (1 << i)) {
        subset.push(table[i]!);
        sum += scopaCaptureValue(table[i]!);
      }
    }
    if (subset.length >= 2 && sum === val) {
      results.push(subset);
    }
  }
  return results;
}

export const SCOPA_META: GameMeta = {
  id: 'scopa',
  name: { en: 'Scopa', fa: 'اسکوپا' },
  tagline: {
    en: 'Sweep the Italian table for Scopas, Denari, and Settebello (7♦).',
    fa: 'میز را جارو کن (اسکوپا) و امتیاز خشت‌ها و هفت خشت (Settebello) را بگیر!',
  },
  description: {
    en: 'Italy’s classic 40-card fishing duel. Capture matching ranks or sums (A=1..7, J=8, Q=9, K=10), sweep the table for Scopa bonuses, and compete for Carte, Denari (♦), Settebello (7♦), and Primiera!',
    fa: 'همتای ایتالیایی پاسور با دسته ۴۰ کارتی. با کارت هم‌ارزش یا جمع مقادیر (آس=۱ تا ۷، سرباز=۸، بی‌بی=۹، شاه=۱۰) کارت‌های زمین را جمع کنید و با جارو کردن میز «اسکوپا» بگیرید!',
  },
  rules: {
    en: [
      '40-card deck (A, 2–7, J, Q, K); capture values are A=1, 2–7=face, J=8, Q=9, K=10.',
      '4 cards start on the table; players receive 3 cards at a time until the 40-card deck is exhausted.',
      'Single-card rank match takes priority over multi-card sums; if no capture exists, the card stays on the table.',
      'Clearing all cards from the table (except on the final play of the deal) scores a Scopa (+1 pt).',
      'End-of-deal points: Most Cards (+1), Most Diamonds (+1), 7♦ Settebello (+1), Sevens/Primiera (+1), plus Scopas!',
    ],
    fa: [
      'دسته ۴۰ کارتی (آس، ۲ تا ۷، سرباز، بی‌بی و شاه)؛ ارزش شکار: آس=۱، ۲ تا ۷=عدد کارت، سرباز=۸، بی‌بی=۹، شاه=۱۰.',
      '۴ کارت روی زمین قرار می‌گیرد و در هر نوبت پخش ۳ کارت به هر بازیکن داده می‌شود.',
      'گرفتن تک‌کارت هم‌ارزش بر جمع چند کارت اولویت دارد؛ اگر شکاری نباشد کارت روی زمین می‌ماند.',
      'خالی کردن کامل زمین (به‌جز آخرین کارت بازی) یک امتیاز «اسکوپا» (جارو) دارد.',
      'در پایان، بیشترین کارت (+۱)، بیشترین خشت (+۱)، هفت خشت (+۱)، بیشترین هفت‌ها (+۱) و اسکوپاها محاسبه می‌شوند.',
    ],
  },
  minPlayers: 2,
  maxPlayers: 2,
  teamPlay: false,
  offline: true,
  online: true,
  difficulty: 2,
  accent: '#d62828',
  minutes: 8,
  order: 26,
};

export interface ScopaState {
  readonly version: number;
  readonly players: readonly PlayerSpec[];
  readonly phase: 'playing' | 'matchOver';
  readonly turn: number;
  readonly stock: readonly Card[];
  readonly table: readonly Card[];
  readonly hands: readonly [readonly Card[], readonly Card[]];
  readonly captured: readonly [readonly Card[], readonly Card[]];
  readonly scopas: readonly [number, number];
  readonly lastCapturer: number;
  readonly scores: readonly [number, number];
  readonly seed: number | null;
}

export interface ScopaView extends BaseView {
  readonly stockCount: number;
  readonly table: readonly Card[];
  readonly scopas: readonly [number, number];
}

function finalizeScopaScores(captured: readonly [readonly Card[], readonly Card[]], scopas: readonly [number, number]): [number, number] {
  const s: [number, number] = [scopas[0], scopas[1]];
  if (captured[0].length > captured[1].length) s[0] += 1;
  else if (captured[1].length > captured[0].length) s[1] += 1;

  const d0 = captured[0].filter((c) => c.suit === 'diamonds').length;
  const d1 = captured[1].filter((c) => c.suit === 'diamonds').length;
  if (d0 > d1) s[0] += 1;
  else if (d1 > d0) s[1] += 1;

  if (captured[0].some((c) => c.id === 'd_7')) s[0] += 1;
  else if (captured[1].some((c) => c.id === 'd_7')) s[1] += 1;

  // Primiera (7s & 6s count)
  const p0 = captured[0].filter((c) => c.rank === '7').length * 3 + captured[0].filter((c) => c.rank === '6').length;
  const p1 = captured[1].filter((c) => c.rank === '7').length * 3 + captured[1].filter((c) => c.rank === '6').length;
  if (p0 > p1) s[0] += 1;
  else if (p1 > p0) s[1] += 1;

  return s;
}

export const scopaGame: GameDefinition<ScopaState, ScopaView> = {
  meta: SCOPA_META,

  create(options: CreateOptions): ScopaState {
    if (options.players.length !== 2) throw new Error('Scopa requires 2 players');
    const full = buildDeck(options.seed ?? null, options.deck);
    const deck40 = full.filter((c) => SCOPA_RANKS.has(c.rank));
    const table = deck40.slice(0, 4);
    const hand0 = deck40.slice(4, 7);
    const hand1 = deck40.slice(7, 10);
    const stock = deck40.slice(10);
    return {
      version: 1,
      players: options.players,
      phase: 'playing',
      turn: 0,
      stock,
      table,
      hands: [hand0, hand1],
      captured: [[], []],
      scopas: [0, 0],
      lastCapturer: 0,
      scores: [0, 0],
      seed: options.seed ?? null,
    };
  },

  legalActions(state: ScopaState, seat: number): readonly GameAction[] {
    if (seat < 0 || seat >= 2 || state.phase !== 'playing' || state.turn !== seat) return [];
    const actions: GameAction[] = [];
    for (const card of state.hands[seat]) {
      const caps = scopaValidCaptures(card, state.table);
      if (caps.length === 0) {
        actions.push({ type: 'play', cardId: card.id, captureIds: [] });
      } else {
        for (const cap of caps) {
          actions.push({ type: 'play', cardId: card.id, captureIds: cap.map((c) => c.id) });
        }
      }
    }
    return actions;
  },

  act(state: ScopaState, seat: number, action: GameAction): ApplyResult<ScopaState> {
    if (seat < 0 || seat >= 2) return fail('INVALID_SEAT', 'Invalid seat index');
    if (state.phase === 'matchOver') return fail('GAME_OVER', 'The match has already finished');
    if (state.turn !== seat) return fail('NOT_YOUR_TURN', 'It is not your turn');
    if (action.type !== 'play' && action.type !== 'playCard') {
      return fail('UNKNOWN_ACTION', `Unknown Scopa action "${action.type}"`);
    }

    const cardId = String(action.cardId ?? '');
    const hand = state.hands[seat];
    if (!hasCard(hand, cardId)) return fail('CARD_NOT_IN_HAND', 'Card is not in your hand');
    const card = hand.find((c) => c.id === cardId)!;

    const possible = scopaValidCaptures(card, state.table);
    const reqIds = Array.isArray(action.captureIds)
      ? (action.captureIds as readonly string[])
      : possible[0]?.map((c) => c.id) ?? [];

    if (possible.length === 0 && reqIds.length > 0) {
      return fail('INVALID_CAPTURE', 'No valid capture exists for that card');
    }
    if (possible.length > 0) {
      const sortedReq = [...reqIds].sort().join(',');
      const match = possible.some((cap) => cap.map((c) => c.id).sort().join(',') === sortedReq);
      if (!match) return fail('INVALID_CAPTURE', 'Selected cards do not form a legal Scopa capture');
    }

    const nextHands: [Card[], Card[]] = [
      seat === 0 ? removeCard(state.hands[0], cardId) : state.hands[0].slice(),
      seat === 1 ? removeCard(state.hands[1], cardId) : state.hands[1].slice(),
    ];
    let table = state.table.slice();
    const captured: [Card[], Card[]] = [state.captured[0].slice(), state.captured[1].slice()];
    const scopas: [number, number] = [state.scopas[0], state.scopas[1]];
    let lastCapturer = state.lastCapturer;

    if (reqIds.length > 0) {
      const capSet = new Set(reqIds);
      const taken = table.filter((c) => capSet.has(c.id));
      table = table.filter((c) => !capSet.has(c.id));
      captured[seat].push(card, ...taken);
      lastCapturer = seat;
      const isVeryLastPlay =
        state.stock.length === 0 && nextHands[0].length === 0 && nextHands[1].length === 0;
      if (table.length === 0 && !isVeryLastPlay) {
        scopas[seat] += 1;
      }
    } else {
      table.push(card);
    }

    const stock = state.stock.slice();
    if (nextHands[0].length === 0 && nextHands[1].length === 0 && stock.length >= 6) {
      nextHands[0] = stock.splice(0, 3);
      nextHands[1] = stock.splice(0, 3);
    }

    const dealFinished = stock.length === 0 && nextHands[0].length === 0 && nextHands[1].length === 0;
    if (dealFinished) {
      if (table.length > 0) {
        captured[lastCapturer].push(...table);
        table = [];
      }
      const scores = finalizeScopaScores(captured, scopas);
      return ok(
        {
          ...state,
          version: state.version + 1,
          phase: 'matchOver',
          stock,
          table,
          hands: nextHands,
          captured,
          scopas,
          lastCapturer,
          scores,
          turn: 1 - seat,
        },
        [{ type: 'scopa.matchEnded', scores }],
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
        scopas,
        lastCapturer,
        scores: [scopas[0], scopas[1]],
        turn: 1 - seat,
      },
      [{ type: 'scopa.played', seat, cardId }],
    );
  },

  outcome(state: ScopaState): Outcome | null {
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
        en: `${names} wins Scopa (${state.scores[0]}–${state.scores[1]})!`,
        fa: `${names} با امتیاز ${state.scores[0]}–${state.scores[1]} برنده اسکوپا شد!`,
      },
    };
  },

  view(state: ScopaState, seat: number): ScopaView {
    const hand = seat >= 0 && seat < 2 ? state.hands[seat] : [];
    const legal = this.legalActions(state, seat);
    const status =
      state.phase === 'matchOver'
        ? this.outcome(state)!.summary
        : {
            en: `Table (${state.table.length}) · Stock (${state.stock.length}) · Scopas ${state.scopas[0]}–${state.scopas[1]} · ${state.players[state.turn]?.name ?? ''}'s turn`,
            fa: `زمین (${state.table.length}) · دسته (${state.stock.length}) · اسکوپا ${state.scopas[0]}–${state.scopas[1]} · نوبت ${state.players[state.turn]?.name ?? ''}`,
          };

    return {
      gameId: 'scopa',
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
          en: `${state.captured[idx].length} cards · ${state.scopas[idx]} Scopa`,
          fa: `${state.captured[idx].length} کارت · ${state.scopas[idx]} اسکوپا`,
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
      scopas: state.scopas,
    };
  },

  ai(state: ScopaState, seat: number, difficulty: Difficulty, rng: () => number): GameAction | null {
    const view = this.view(state, seat);
    if (view.legal.length === 0) return null;
    if (difficulty === 'easy') {
      return view.legal[Math.floor(rng() * view.legal.length)]!;
    }
    // Prefer captures that sweep the table or capture 7♦ / diamonds
    let best = view.legal[0]!;
    let bestScore = -1;
    for (const act of view.legal) {
      const ids = (act.captureIds as readonly string[]) ?? [];
      let sc = ids.length * 2;
      if (ids.length === view.table.length && view.table.length > 0) sc += 20;
      if (ids.includes('d_7') || act.cardId === 'd_7') sc += 10;
      if (sc > bestScore) {
        bestScore = sc;
        best = act;
      }
    }
    return best;
  },

  serialize(state: ScopaState): unknown {
    return clone(state);
  },

  deserialize(data: unknown): ScopaState {
    return clone(data as ScopaState);
  },
};
