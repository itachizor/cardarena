/**
 * Go Fish — standard 2–4 player set-collection game.
 *
 * Rules summary:
 *  - 7 cards each for 2–3 players; 5 cards each for 4 players. Remaining cards
 *    form the face-down stock ("the ocean"). Any four-of-a-kind dealt initially
 *    is immediately placed face-up as a book.
 *  - If the active player's hand is empty at the start of their turn and the
 *    stock is non-empty, they automatically draw one card so they have a rank
 *    to ask for.
 *  - On your turn you choose an opponent (`targetSeat`) who has at least one
 *    card and a `rank` that YOU hold at least one of (`ask`).
 *      • Hit: the opponent gives you ALL cards of that rank. Any completed book
 *        (4 of a rank) is laid down immediately, and you take another turn.
 *      • Miss ("Go Fish!"): you draw the top card of the stock (if any). If the
 *        drawn card matches the rank you asked for, you keep your turn;
 *        otherwise the turn passes to the next player who still has cards (or
 *        can draw).
 *  - The game ends as soon as all 13 books have been collected. The player with
 *    the most books wins.
 */
import { RANKS, type Card, type Rank } from '@cardarena/rules-engine';
import { buildDeck, clone, groupByRank, sortHand } from '../../shared/cards.js';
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

export const GO_FISH_META: GameMeta = {
  id: 'go-fish',
  name: { en: 'Go Fish', fa: 'گو فیش (ماهی‌گیری)' },
  tagline: { en: 'Remember who asked for what. Collect the books.', fa: 'بپرس، حافظه‌ات را محک بزن و دسته‌های چهارتایی بساز.' },
  description: {
    en: 'Deduction and memory for two to four players. Ask opponents for ranks you hold, string together bonus turns on every catch, and complete the most four-of-a-kind books.',
    fa: 'بازی حافظه و استنتاج برای دو تا چهار نفر. رتبه‌هایی را که در دست داری از حریفان بخواه، با هر صید موفق نوبت جایزه بگیر و بیشترین دسته چهارتایی را جمع کن.',
  },
  rules: {
    en: [
      '7 cards each for 2–3 players; 5 cards each for 4 players.',
      'Ask one opponent for a rank that you already hold at least one of.',
      'If they have any, they hand over all of them and you go again.',
      'If they have none — "Go Fish!" — draw a card from the stock (keep your turn if you catch your rank).',
      'Four of a kind forms a book and is placed on the table automatically.',
      'When all 13 books are made, the player with the most books wins.',
    ],
    fa: [
      'در بازی ۲ یا ۳ نفره هر کس ۷ کارت و در ۴ نفره هر کس ۵ کارت می‌گیرد.',
      'از یکی از حریفان رتبه‌ای را بخواهید که حداقل یکی از آن در دست خودتان باشد.',
      'اگر داشته باشد همه کارت‌های آن رتبه را به شما می‌دهد و دوباره نوبت شماست.',
      'اگر نداشت («ماهی بگیر!») یک کارت از دریا می‌کشید؛ اگر همان رتبه بود نوبت شما ادامه دارد.',
      'چهار کارت هم‌رتبه یک «کتاب» می‌شود و خودکار روی میز قرار می‌گیرد.',
      'پس از کامل شدن هر ۱۳ کتاب، دارنده بیشترین کتاب برنده است.',
    ],
  },
  minPlayers: 2,
  maxPlayers: 4,
  teamPlay: false,
  offline: true,
  online: true,
  difficulty: 1,
  accent: '#3aa0c8',
  minutes: 7,
  order: 7,
};

export interface GoFishAskRecord {
  readonly asker: number;
  readonly target: number;
  readonly rank: Rank;
  readonly countTaken: number;
  readonly fishedMatch: boolean;
}

export interface GoFishState {
  readonly version: number;
  readonly players: readonly PlayerSpec[];
  readonly phase: 'playing' | 'matchOver';
  readonly turn: number;
  readonly stock: readonly Card[];
  readonly hands: readonly (readonly Card[])[];
  readonly books: readonly (readonly Rank[])[];
  readonly lastAsk: GoFishAskRecord | null;
  /** Public history of recent requests so AI (and players) can remember who holds what. */
  readonly recentAsks: readonly GoFishAskRecord[];
  readonly seed: number | null;
}

export interface GoFishView extends BaseView {
  readonly stockCount: number;
  readonly books: readonly (readonly Rank[])[];
  readonly lastAsk: GoFishAskRecord | null;
  readonly recentAsks: readonly GoFishAskRecord[];
  readonly askableRanks: readonly Rank[];
  readonly askableTargets: readonly number[];
}

function extractBooks(hand: readonly Card[], existing: readonly Rank[]): { hand: Card[]; books: Rank[] } {
  const byRank = groupByRank(hand);
  const completed: Rank[] = [...existing];
  const remaining: Card[] = [];
  for (const [rank, cards] of byRank.entries()) {
    if (cards.length === 4) completed.push(rank);
    else remaining.push(...cards);
  }
  return { hand: sortHand(remaining), books: completed };
}

function refillIfEmpty(
  hands: Card[][],
  books: Rank[][],
  stock: Card[],
  seat: number,
): void {
  if (hands[seat].length === 0 && stock.length > 0) {
    hands[seat] = [stock.shift()!];
    const res = extractBooks(hands[seat], books[seat]);
    hands[seat] = res.hand;
    books[seat] = res.books;
  }
}

function findNextActiveTurn(hands: readonly (readonly Card[])[], stock: readonly Card[], from: number): number {
  const count = hands.length;
  for (let step = 1; step <= count; step += 1) {
    const candidate = (from + step) % count;
    if (hands[candidate].length > 0 || stock.length > 0) return candidate;
  }
  return from;
}

export const goFishGame: GameDefinition<GoFishState, GoFishView> = {
  meta: GO_FISH_META,

  create(options: CreateOptions): GoFishState {
    const count = options.players.length;
    if (count < 2 || count > 4) throw new Error('Go Fish supports 2 to 4 players');
    const seed = options.seed ?? null;
    const deck = buildDeck(seed, options.deck);
    const handSize = count <= 3 ? 7 : 5;
    const hands: Card[][] = Array.from({ length: count }, () => []);
    const books: Rank[][] = Array.from({ length: count }, () => []);
    for (let i = 0; i < handSize; i += 1) {
      for (let s = 0; s < count; s += 1) {
        const c = deck.shift();
        if (c) hands[s].push(c);
      }
    }
    for (let s = 0; s < count; s += 1) {
      const res = extractBooks(hands[s], books[s]);
      hands[s] = res.hand;
      books[s] = res.books;
      refillIfEmpty(hands, books, deck, s);
    }
    const initialTurn = hands[0].length > 0 ? 0 : findNextActiveTurn(hands, deck, 0);
    return {
      version: 1,
      players: options.players,
      phase: 'playing',
      turn: initialTurn,
      stock: deck,
      hands,
      books,
      lastAsk: null,
      recentAsks: [],
      seed,
    };
  },

  legalActions(state: GoFishState, seat: number): readonly GameAction[] {
    if (state.phase === 'matchOver' || state.turn !== seat) return [];
    const ranks = [...new Set(state.hands[seat].map((c) => c.rank))];
    const targets = state.players
      .map((_, idx) => idx)
      .filter((idx) => idx !== seat && state.hands[idx].length > 0);
    if (ranks.length === 0 || targets.length === 0) {
      return state.stock.length > 0 ? [{ type: 'draw' }] : [];
    }
    const actions: GameAction[] = [];
    for (const targetSeat of targets) {
      for (const rank of ranks) {
        actions.push({ type: 'ask', targetSeat, rank });
      }
    }
    return actions;
  },

  act(state: GoFishState, seat: number, action: GameAction): ApplyResult<GoFishState> {
    if (!Number.isInteger(seat) || seat < 0 || seat >= state.players.length) {
      return fail('INVALID_SEAT', 'Invalid player seat');
    }
    if (state.phase === 'matchOver') return fail('GAME_OVER', 'Game is already over');
    if (state.turn !== seat) return fail('NOT_YOUR_TURN', 'Wait for your turn');

    const hands = state.hands.map((h) => h.slice());
    const books = state.books.map((b) => b.slice());
    const stock = state.stock.slice();

    if (action.type === 'draw') {
      if (stock.length === 0) return fail('EMPTY_STOCK', 'The ocean is empty');
      const hasTargets = hands.some((h, idx) => idx !== seat && h.length > 0);
      if (hands[seat].length > 0 && hasTargets) {
        return fail('MUST_ASK', 'You must ask an opponent when both you and an opponent hold cards');
      }
      if (hands[seat].length === 0) {
        refillIfEmpty(hands, books, stock, seat);
      } else {
        const drawn = stock.shift();
        if (drawn) {
          hands[seat].push(drawn);
          const res = extractBooks(hands[seat], books[seat]);
          hands[seat] = res.hand;
          books[seat] = res.books;
        }
      }
      const totalBooks = books.reduce((acc, b) => acc + b.length, 0);
      const nextTurn = findNextActiveTurn(hands, stock, seat);
      refillIfEmpty(hands, books, stock, nextTurn);
      const totalAfterRefill = books.reduce((acc, b) => acc + b.length, 0);
      const anyCardsLeft = hands.some((h) => h.length > 0) || stock.length > 0;
      return ok({
        ...state,
        version: state.version + 1,
        phase: totalBooks >= 13 || totalAfterRefill >= 13 || !anyCardsLeft ? 'matchOver' : 'playing',
        turn: nextTurn,
        stock,
        hands,
        books,
      });
    }

    if (action.type !== 'ask') return fail('INVALID_ACTION', `Unknown Go Fish action "${action.type}"`);

    const target = Number(action.targetSeat);
    const rank = String(action.rank) as Rank;
    if (!Number.isInteger(target) || target < 0 || target >= state.players.length || target === seat) {
      return fail('INVALID_TARGET', 'Choose a valid opponent');
    }
    if (!(RANKS as readonly string[]).includes(rank)) {
      return fail('INVALID_RANK', 'Unknown card rank');
    }
    if (!hands[seat].some((c) => c.rank === rank)) {
      return fail('RANK_NOT_HELD', 'You may only ask for a rank you already hold');
    }
    if (hands[target].length === 0) {
      return fail('TARGET_EMPTY', 'That player has no cards');
    }

    const matching = hands[target].filter((c) => c.rank === rank);
    let fishedMatch = false;
    let nextTurn = seat;

    if (matching.length > 0) {
      hands[target] = hands[target].filter((c) => c.rank !== rank);
      hands[seat] = [...hands[seat], ...matching];
      refillIfEmpty(hands, books, stock, target);
    } else {
      if (stock.length > 0) {
        const drawn = stock.shift()!;
        if (drawn.rank === rank) fishedMatch = true;
        hands[seat] = [...hands[seat], drawn];
      }
      if (!fishedMatch) {
        nextTurn = findNextActiveTurn(hands, stock, seat);
      }
    }

    const extracted = extractBooks(hands[seat], books[seat]);
    hands[seat] = extracted.hand;
    books[seat] = extracted.books;

    refillIfEmpty(hands, books, stock, seat);
    refillIfEmpty(hands, books, stock, nextTurn);
    if (hands[nextTurn].length === 0) {
      nextTurn = findNextActiveTurn(hands, stock, nextTurn);
      refillIfEmpty(hands, books, stock, nextTurn);
    }

    const totalBooks = books.reduce((acc, b) => acc + b.length, 0);
    const allEmpty = hands.every((h) => h.length === 0) && stock.length === 0;
    const phase: GoFishState['phase'] = totalBooks >= 13 || allEmpty ? 'matchOver' : 'playing';

    const record: GoFishAskRecord = {
      asker: seat,
      target,
      rank,
      countTaken: matching.length,
      fishedMatch,
    };

    return ok({
      ...state,
      version: state.version + 1,
      phase,
      turn: nextTurn,
      stock,
      hands,
      books,
      lastAsk: record,
      recentAsks: [...state.recentAsks.slice(-11), record],
    });
  },

  view(state: GoFishState, seat: number): GoFishView {
    const hand = seat >= 0 && seat < state.hands.length ? state.hands[seat] : [];
    const legal = seat >= 0 ? this.legalActions(state, seat) : [];
    const scores = state.books.map((b) => b.length);
    const seats = state.players.map((p, idx) => ({
      seat: idx,
      name: p.name,
      isBot: p.isBot,
      handCount: state.hands[idx].length,
      active: state.turn === idx && state.phase === 'playing',
      label: { en: `${state.books[idx].length} books`, fa: `${state.books[idx].length} کتاب` },
    }));
    const askableRanks = [...new Set(hand.map((c) => c.rank))];
    const askableTargets = state.players
      .map((_, idx) => idx)
      .filter((idx) => idx !== seat && state.hands[idx].length > 0);
    const who = state.players[state.turn]?.name ?? '';
    const status =
      state.phase === 'matchOver'
        ? this.outcome(state)!.summary
        : state.turn === seat
          ? { en: 'Pick a rank in your hand and an opponent to ask', fa: 'یک رتبه از دست خود و یک حریف را برای پرسیدن انتخاب کنید' }
          : { en: `${who} is fishing…`, fa: `نوبت ${who}` };

    return {
      gameId: 'go-fish',
      version: state.version,
      you: seat,
      turn: state.phase === 'playing' ? state.turn : null,
      phase: state.phase,
      seats,
      hand,
      legal,
      status,
      outcome: this.outcome(state),
      scores,
      scoresBySeat: scores,
      canAct: legal.length > 0,
      stockCount: state.stock.length,
      books: state.books,
      lastAsk: state.lastAsk,
      recentAsks: state.recentAsks,
      askableRanks,
      askableTargets,
    };
  },

  outcome(state: GoFishState): Outcome | null {
    if (state.phase !== 'matchOver') return null;
    const scores = state.books.map((b) => b.length);
    const max = Math.max(...scores);
    const winners = scores.map((s, i) => (s === max ? i : -1)).filter((i) => i >= 0);
    const names = winners.map((i) => state.players[i]?.name ?? 'Player').join(' & ');
    return {
      winners,
      byTeam: false,
      scores,
      summary: { en: `${names} wins with ${max} books`, fa: `${names} با ${max} کتاب برنده شد` },
    };
  },

  ai(state: GoFishState, seat: number, difficulty: Difficulty, rng: () => number): GameAction | null {
    const v = this.view(state, seat);
    if (v.phase !== 'playing' || v.turn !== seat) return null;
    const legal = v.legal;
    if (legal.length === 0) return null;
    if (legal[0].type === 'draw') return legal[0];
    if (difficulty === 'easy') return legal[Math.floor(rng() * legal.length)];

    // Remember which opponent most recently asked for a rank that we also hold.
    const myRanks = new Set(v.hand.map((c) => c.rank));
    for (let i = v.recentAsks.length - 1; i >= 0; i -= 1) {
      const rec = v.recentAsks[i];
      if (rec.asker !== seat && myRanks.has(rec.rank) && (v.seats[rec.asker]?.handCount ?? 0) > 0) {
        return { type: 'ask', targetSeat: rec.asker, rank: rec.rank };
      }
    }
    // Otherwise ask the opponent with the largest hand for a rank we hold multiple of.
    const counts = groupByRank(v.hand);
    const ranked = [...counts.entries()].sort((a, b) => b[1].length - a[1].length);
    const targets = v.askableTargets
      .slice()
      .sort((a, b) => (v.seats[b]?.handCount ?? 0) - (v.seats[a]?.handCount ?? 0));
    return { type: 'ask', targetSeat: targets[0], rank: ranked[0][0] };
  },

  serialize: (state) => clone(state),
  deserialize: (data) => data as GoFishState,
};
