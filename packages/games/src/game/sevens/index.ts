/**
 * Sevens (Fan Tan / Parliament) — 3–4 player layout-building shedding game.
 *
 * Rules summary:
 *  - All 52 cards are dealt as evenly as possible among 3 or 4 players.
 *  - Four suit lanes sit on the table, each centred on its `7`.
 *  - The player holding the 7 of Diamonds (`d_7`) starts the round and MUST
 *    open with `d_7`.
 *  - Thereafter, on your turn you must play one legal card if you hold any:
 *      • Any `7` opens that suit's lane (`low = 7, high = 7`).
 *      • Once a suit's `7` is on the table, the next card up (`high + 1`,
 *        up to Ace = 14) or the next card down (`low - 1`, down to 2) in that
 *        suit may be played.
 *    Passing (`pass`) is legal ONLY when you hold zero playable cards.
 *  - The first player to shed their last card wins the round and scores 1 point
 *    per card remaining in opponents' hands. First player to `targetScore`
 *    (default 25) wins the match.
 */
import { makeCard, type Card, type Rank, type Suit } from '@cardarena/rules-engine';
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

export const SEVENS_META: GameMeta = {
  id: 'sevens',
  name: { en: 'Sevens (Fan Tan)', fa: 'هفت‌ها (فن‌تن)' },
  tagline: { en: 'Open with the Sevens. Hold back the stoppers.', fa: 'با هفت‌ها راه را باز کن و کارت‌های کلیدی را نگه دار.' },
  description: {
    en: 'Strategic layout shedding for three or four players. Build each suit up to the Ace and down to the Two from its Seven — and starve opponents of legal moves.',
    fa: 'بازی استراتژیک چیدمان برای سه یا چهار نفر. هر خال را از ۷ به بالا تا آس و به پایین تا ۲ کامل کن و راه بازی حریفان را ببند.',
  },
  rules: {
    en: [
      'All 52 cards are dealt to 3 or 4 players.',
      'The holder of 7♦ begins by placing 7♦ in the centre.',
      'Any 7 opens its suit; open suits build up (8 → A) and down (6 → 2).',
      'You must play a legal card if you have one; you may pass only when blocked.',
      'First player to empty their hand wins 1 point per card left in opponents’ hands.',
      'First player to 25 points wins the match.',
    ],
    fa: [
      'هر ۵۲ کارت بین ۳ یا ۴ بازیکن پخش می‌شود.',
      'دارنده ۷ خشت بازی را با گذاشتن ۷ خشت در وسط شروع می‌کند.',
      'هر ۷ خالِ خود را باز می‌کند؛ خال‌های باز به بالا (۸ تا آس) و به پایین (۶ تا ۲) ادامه می‌یابند.',
      'اگر کارت قانونی دارید باید بازی کنید؛ فقط وقتی راهی ندارید می‌توانید رد کنید.',
      'اولین بازیکنی که دستش خالی شود به‌ازای هر کارت باقی‌مانده در دست حریفان ۱ امتیاز می‌گیرد.',
      'اولین بازیکن به ۲۵ امتیاز برنده مسابقه است.',
    ],
  },
  minPlayers: 3,
  maxPlayers: 4,
  teamPlay: false,
  offline: true,
  online: true,
  difficulty: 2,
  accent: '#9b6fe0',
  minutes: 8,
  order: 8,
};

export interface SuitLane {
  /** Lowest value placed so far (2..7), or null if the 7 has not been played. */
  readonly low: number | null;
  /** Highest value placed so far (7..14), or null if the 7 has not been played. */
  readonly high: number | null;
}

export interface SevensState {
  readonly version: number;
  readonly players: readonly PlayerSpec[];
  readonly targetScore: number;
  readonly round: number;
  readonly phase: 'playing' | 'roundOver' | 'matchOver';
  readonly turn: number;
  readonly firstMove: boolean;
  readonly lanes: Readonly<Record<Suit, SuitLane>>;
  readonly hands: readonly (readonly Card[])[];
  readonly scores: readonly number[];
  readonly lastWinner: number | null;
  readonly lastPoints: number;
  readonly seed: number | null;
}

export interface SevensView extends BaseView {
  readonly lanes: Readonly<Record<Suit, SuitLane>>;
  readonly firstMove: boolean;
  readonly lastWinner: number | null;
  readonly lastPoints: number;
  readonly targetScore: number;
  readonly legalCardIds: readonly string[];
}

export function isPlayableOnLanes(card: Card, lanes: Readonly<Record<Suit, SuitLane>>, firstMove: boolean): boolean {
  if (firstMove) return card.id === 'd_7';
  const lane = lanes[card.suit];
  if (card.value === 7) return lane.low === null;
  if (lane.low === null || lane.high === null) return false;
  return card.value === lane.low - 1 || card.value === lane.high + 1;
}

function dealSevensRound(
  players: readonly PlayerSpec[],
  round: number,
  scores: readonly number[],
  targetScore: number,
  seed: number | null,
  explicitDeck?: readonly Card[],
): SevensState {
  const deck = buildDeck(deriveRoundSeed(seed, round * 239), explicitDeck);
  const count = players.length;
  const hands: Card[][] = Array.from({ length: count }, () => []);
  deck.forEach((card, idx) => hands[idx % count].push(card));
  const sorted = hands.map((h) => sortHand(h));
  const starter = Math.max(
    0,
    sorted.findIndex((h) => h.some((c) => c.id === 'd_7')),
  );
  return {
    version: 1,
    players,
    targetScore,
    round,
    phase: 'playing',
    turn: starter,
    firstMove: true,
    lanes: {
      spades: { low: null, high: null },
      hearts: { low: null, high: null },
      diamonds: { low: null, high: null },
      clubs: { low: null, high: null },
    },
    hands: sorted,
    scores,
    lastWinner: null,
    lastPoints: 0,
    seed,
  };
}

export function legalSevensCards(state: SevensState, seat: number): Card[] {
  if (state.phase !== 'playing' || state.turn !== seat) return [];
  return state.hands[seat].filter((c) => isPlayableOnLanes(c, state.lanes, state.firstMove));
}

const VALUE_TO_RANK: Record<number, Rank> = {
  2: '2',
  3: '3',
  4: '4',
  5: '5',
  6: '6',
  7: '7',
  8: '8',
  9: '9',
  10: '10',
  11: 'J',
  12: 'Q',
  13: 'K',
  14: 'A',
};

export function laneExtremeCards(suit: Suit, lane: SuitLane): { low: Card | null; seven: Card | null; high: Card | null } {
  if (lane.low === null || lane.high === null) return { low: null, seven: null, high: null };
  return {
    low: lane.low < 7 ? makeCard(suit, VALUE_TO_RANK[lane.low]) : null,
    seven: makeCard(suit, '7'),
    high: lane.high > 7 ? makeCard(suit, VALUE_TO_RANK[lane.high]) : null,
  };
}

export const sevensGame: GameDefinition<SevensState, SevensView> = {
  meta: SEVENS_META,

  create(options: CreateOptions): SevensState {
    const count = options.players.length;
    if (count < 3 || count > 4) throw new Error('Sevens supports 3 or 4 players');
    return dealSevensRound(
      options.players,
      1,
      options.players.map(() => 0),
      options.targetScore ?? 25,
      options.seed ?? null,
      options.deck,
    );
  },

  legalActions(state: SevensState, seat: number): readonly GameAction[] {
    if (state.phase === 'matchOver') return [];
    if (state.phase === 'roundOver') return [{ type: 'nextRound' }];
    if (state.turn !== seat) return [];
    const cards = legalSevensCards(state, seat);
    if (cards.length === 0) return [{ type: 'pass' }];
    return cards.map((c) => ({ type: 'play', cardId: c.id }));
  },

  act(state: SevensState, seat: number, action: GameAction): ApplyResult<SevensState> {
    if (!Number.isInteger(seat) || seat < 0 || seat >= state.players.length) {
      return fail('INVALID_SEAT', 'Invalid player seat');
    }
    if (state.phase === 'matchOver') return fail('GAME_OVER', 'Match is already over');

    if (action.type === 'nextRound') {
      if (state.phase !== 'roundOver') return fail('WRONG_PHASE', 'Round is still active');
      const next = dealSevensRound(state.players, state.round + 1, state.scores, state.targetScore, state.seed);
      return ok({ ...next, version: state.version + 1 });
    }

    if (state.phase !== 'playing') return fail('WRONG_PHASE', 'Round is not active');
    if (state.turn !== seat) return fail('NOT_YOUR_TURN', 'Wait for your turn');

    const playable = legalSevensCards(state, seat);

    if (action.type === 'pass') {
      if (playable.length > 0) {
        return fail('CANNOT_PASS', 'You must play a legal card when you have one');
      }
      return ok({
        ...state,
        version: state.version + 1,
        turn: (seat + 1) % state.players.length,
      });
    }

    if (action.type === 'play') {
      const cardId = String(action.cardId ?? '');
      const hand = state.hands[seat];
      if (!hasCard(hand, cardId)) return fail('CARD_NOT_IN_HAND', 'Card is not in your hand');
      if (!playable.some((c) => c.id === cardId)) {
        return fail(
          state.firstMove ? 'MUST_OPEN_SEVEN_DIAMONDS' : 'ILLEGAL_PLAY',
          state.firstMove ? 'Open the round with the 7 of Diamonds' : 'That card does not connect to an open lane',
        );
      }
      const card = hand.find((c) => c.id === cardId)!;
      const lane = state.lanes[card.suit];
      const nextLane: SuitLane =
        card.value === 7
          ? { low: 7, high: 7 }
          : card.value < (lane.low ?? 7)
            ? { low: card.value, high: lane.high }
            : { low: lane.low, high: card.value };
      const lanes = { ...state.lanes, [card.suit]: nextLane };
      const hands = state.hands.map((h, i) => (i === seat ? removeCard(h, card.id) : h));

      if (hands[seat].length === 0) {
        let points = 0;
        hands.forEach((h, idx) => {
          if (idx !== seat) points += h.length;
        });
        const scores = state.scores.map((s, idx) => (idx === seat ? s + points : s));
        const phase: SevensState['phase'] = scores[seat] >= state.targetScore ? 'matchOver' : 'roundOver';
        return ok({
          ...state,
          version: state.version + 1,
          phase,
          firstMove: false,
          lanes,
          hands,
          scores,
          lastWinner: seat,
          lastPoints: points,
        });
      }

      return ok({
        ...state,
        version: state.version + 1,
        firstMove: false,
        lanes,
        hands,
        turn: (seat + 1) % state.players.length,
      });
    }

    return fail('INVALID_ACTION', `Unknown Sevens action "${action.type}"`);
  },

  view(state: SevensState, seat: number): SevensView {
    const hand = seat >= 0 && seat < state.hands.length ? state.hands[seat] : [];
    const legalCards = seat >= 0 ? legalSevensCards(state, seat) : [];
    const legal = seat >= 0 ? this.legalActions(state, seat) : [];
    const seats = state.players.map((p, idx) => ({
      seat: idx,
      name: p.name,
      isBot: p.isBot,
      handCount: state.hands[idx].length,
      active: state.turn === idx && state.phase === 'playing',
      label: { en: `${state.scores[idx]} pts`, fa: `${state.scores[idx]} امتیاز` },
    }));
    const who = state.players[state.turn]?.name ?? '';
    const status =
      state.phase === 'matchOver'
        ? this.outcome(state)!.summary
        : state.phase === 'roundOver'
          ? {
              en: `${state.players[state.lastWinner ?? 0]?.name ?? ''} went out (+${state.lastPoints})`,
              fa: `${state.players[state.lastWinner ?? 0]?.name ?? ''} برنده دور شد (+${state.lastPoints})`,
            }
          : state.turn === seat
            ? legalCards.length > 0
              ? { en: 'Your turn — extend a suit or play a 7', fa: 'نوبت شما — یک خال را ادامه دهید یا ۷ بازی کنید' }
              : { en: 'No legal moves — pass your turn', fa: 'حرکتی ندارید — نوبت را رد کنید' }
            : { en: `${who}'s turn`, fa: `نوبت ${who}` };

    return {
      gameId: 'sevens',
      version: state.version,
      you: seat,
      turn: state.phase === 'playing' ? state.turn : null,
      phase: state.phase,
      seats,
      hand,
      legal,
      status,
      outcome: this.outcome(state),
      scores: state.scores,
      scoresBySeat: state.scores,
      canAct: legal.length > 0,
      lanes: state.lanes,
      firstMove: state.firstMove,
      lastWinner: state.lastWinner,
      lastPoints: state.lastPoints,
      targetScore: state.targetScore,
      legalCardIds: legalCards.map((c) => c.id),
    };
  },

  outcome(state: SevensState): Outcome | null {
    if (state.phase !== 'matchOver') return null;
    const max = Math.max(...state.scores);
    const winners = state.scores.map((s, i) => (s === max ? i : -1)).filter((i) => i >= 0);
    const names = winners.map((i) => state.players[i]?.name ?? 'Player').join(' & ');
    return {
      winners,
      byTeam: false,
      scores: state.scores,
      summary: { en: `${names} wins (${max} pts)`, fa: `${names} با ${max} امتیاز برنده شد` },
    };
  },

  ai(state: SevensState, seat: number, difficulty: Difficulty, rng: () => number): GameAction | null {
    const v = this.view(state, seat);
    if (v.phase === 'roundOver') return { type: 'nextRound' };
    if (v.phase !== 'playing' || v.turn !== seat) return null;
    const hand = v.hand;
    const legalIds = new Set(v.legalCardIds);
    const playable = hand.filter((c) => legalIds.has(c.id));
    if (playable.length === 0) return { type: 'pass' };
    if (difficulty === 'easy') {
      return { type: 'play', cardId: playable[Math.floor(rng() * playable.length)].id };
    }
    // Prefer playing a card that unlocks more of OUR own cards down the same side of the lane.
    let best = playable[0];
    let bestScore = -Infinity;
    for (const c of playable) {
      let ownBeyond = 0;
      for (const h of hand) {
        if (h.suit !== c.suit || h.id === c.id) continue;
        if (c.value === 7 || (c.value > 7 && h.value > c.value) || (c.value < 7 && h.value < c.value)) {
          ownBeyond += 1;
        }
      }
      const distFromEdge = Math.min(c.value - 2, 14 - c.value);
      const score = ownBeyond * 10 - distFromEdge + rng() * 0.2;
      if (score > bestScore) {
        bestScore = score;
        best = c;
      }
    }
    return { type: 'play', cardId: best.id };
  },

  serialize: (state) => clone(state),
  deserialize: (data) => data as SevensState,
};
