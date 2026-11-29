import type { Card } from '@cardarena/rules-engine';
import { buildDeck, clone } from '../../shared/cards.js';
import { fail, ok, type BaseView, type GameAction, type GameDefinition, type GameMeta } from '../../shared/types.js';

const ids = ['aces-up', 'accordion', 'monte-carlo', 'golf-solitaire', 'simple-pairs', 'block-ten', 'take-fourteen', 'doublets', 'the-wish', 'nestor'] as const;
type PatienceId = typeof ids[number];

interface PatienceState {
  version: number;
  phase: 'playing' | 'matchOver';
  seed: number | null;
  piles: readonly (readonly Card[])[];
  stock: readonly Card[];
  waste: Card | null;
}

export interface PatienceView extends BaseView {
  columns: number;
  stockCount: number;
  waste: Card | null;
  piles: readonly { top: Card | null; count: number; below: readonly Card[] }[];
}

const catalog = [
  { name: { en: 'Aces Up', fa: 'چهار آس' }, description: { en: 'Remove exposed lower cards of the same suit. Move any exposed card to an empty column or deal four more. Finish with only the four aces.', fa: 'کارت پایین‌تر هم‌خال را حذف کن. کارت رویی را به ستون خالی ببر یا چهار کارت تازه پخش کن. در پایان فقط چهار آس بمانند.' } },
  { name: { en: 'Accordion', fa: 'آکاردئون' }, description: { en: 'Move a pile onto the pile one or three places to its left if their top cards share a suit or rank. Compress the row into one pile.', fa: 'اگر کارت‌های رویی هم‌خال یا هم‌رتبه‌اند، دسته را یک یا سه خانه به چپ ببر. همهٔ دسته‌ها را به یک دسته تبدیل کن.' } },
  { name: { en: 'Monte Carlo', fa: 'مونت کارلو' }, description: { en: 'Remove adjacent pairs of the same rank, including diagonals. Compact and refill the grid to expose new pairs. Clear the entire deck.', fa: 'جفت‌های هم‌رتبهٔ مجاور، حتی مورب، را حذف کن. جدول را فشرده و پر کن تا جفت‌های تازه پیدا شوند. همهٔ کارت‌ها را پاک کن.' } },
  { name: { en: 'Golf Solitaire', fa: 'گلف تک‌نفره' }, description: { en: 'Clear seven columns onto one waste pile. An exposed card must be one rank higher or lower, with ace and king adjacent. Draw from stock when needed.', fa: 'هفت ستون را روی دستهٔ خروجی خالی کن. کارت رویی باید یک رتبه بالاتر یا پایین‌تر باشد. آس و شاه مجاورند. در صورت نیاز کارت بکش.' } },
  { name: { en: "Simple Pairs", fa: "جفت‌های ساده" }, description: { en: "Match exposed cards of equal rank. Each cleared slot is refilled from the stock. Remove the whole deck.", fa: "کارت‌های هم‌رتبه را جفت کن. خانهٔ خالی با کارت ذخیره پر می‌شود. همهٔ کارت‌ها را حذف کن." } },
  { name: { en: "Block Ten", fa: "دهِ مسدود" }, description: { en: "Remove pairs totaling ten, or matching jacks, queens or kings. Tens stay on the board. Clear all other cards.", fa: "جفت‌های با مجموع ده یا دو سرباز، دو بی‌بی یا دو شاه را بردار. ده‌ها در بازی می‌مانند. بقیهٔ کارت‌ها را حذف کن." } },
  { name: { en: "Take Fourteen", fa: "چهارده‌بردار" }, description: { en: "Pair exposed cards totaling fourteen, counting an ace as one, a jack as eleven, a queen as twelve and a king as thirteen. Clear all twelve piles.", fa: "دو کارت رویی با مجموع چهارده را بردار. آس یک، سرباز یازده، بی‌بی دوازده و شاه سیزده است. هر دوازده دسته را خالی کن." } },
  { name: { en: "Doublets", fa: "دوتایی‌ها" }, description: { en: "Pair matching ranks across the twelve stacks. Once a stack empties, replace it from the reserve if possible. Remove every card.", fa: "کارت‌های هم‌رتبهٔ روی دوازده دسته را جفت کن. دستهٔ خالی تا جای ممکن از ذخیره پر می‌شود. همهٔ کارت‌ها را حذف کن." } },
  { name: { en: "The Wish", fa: "آرزو" }, description: { en: "Use a 32-card deck from seven through ace. Pair equal ranks at the tops of eight piles. Empty piles stay empty.", fa: "با ۳۲ کارت از هفت تا آس بازی کن. کارت‌های هم‌رتبهٔ روی هشت دسته را جفت کن. دستهٔ خالی دوباره پر نمی‌شود." } },
  { name: { en: "Nestor", fa: "نستور" }, description: { en: "Eight six-card stacks contain no duplicate ranks within a stack. Match exposed equal ranks, including four individual reserve cards. Remove every card.", fa: "در هر یک از هشت دستهٔ شش‌کارتی، رتبهٔ تکراری وجود ندارد. کارت‌های رویی و چهار کارت ذخیره را با هم‌رتبه‌هایشان جفت کن. همه را حذف کن." } },
] as const;

const columns = [4, 13, 5, 7, 3, 3, 6, 6, 4, 4] as const;
const pairLayouts = [
  {
    "count": 9,
    "depth": 1,
    "match": "equal",
    "refill": true
  },
  {
    "count": 9,
    "depth": 1,
    "match": "block-ten",
    "refill": true
  },
  {
    "count": 12,
    "depth": 4,
    "match": "fourteen",
    "refill": false
  },
  {
    "count": 12,
    "depth": 4,
    "match": "equal",
    "refill": true
  },
  {
    "count": 8,
    "depth": 4,
    "match": "equal",
    "refill": false
  },
  {
    "count": 12,
    "depth": 6,
    "match": "equal",
    "refill": false
  }
] as const;

const lowRank = (card: Card): number => card.rank === 'A' ? 1 : card.value;

function makePatience(id: PatienceId, index: number): GameDefinition<PatienceState, PatienceView> {
  const entry = catalog[index]!;
  const pairLayout = pairLayouts[index - 4];
  const meta: GameMeta = {
    id, ...entry, tagline: entry.description,
    rules: {
      en: [id === 'the-wish' ? 'Remove ranks two through six from a standard deck.' : 'Use one standard 52-card deck.', ...entry.description.en.split('. ').map((line) => line.replace(/\.$/, '') + '.'), 'There is no redeal.', 'If no moves remain, the deal ends.'],
      fa: [id === 'the-wish' ? 'رتبه‌های دو تا شش را از دستهٔ استاندارد حذف کن.' : 'با یک دستهٔ ۵۲ کارتی بازی کن.', ...entry.description.fa.split('. ').map((line) => line.replace(/\.$/, '') + '.'), 'پخش دوباره وجود ندارد.', 'با تمام شدن حرکت‌های مجاز، دست پایان می‌یابد.'],
    },
    minPlayers: 1, maxPlayers: 1, teamPlay: false, online: false, offline: true,
    difficulty: 2, accent: '#8b735c', minutes: 5, order: 50 + index,
  };
  const won = (state: PatienceState) => {
    if (id === 'block-ten') return !state.stock.length && state.piles.flat().every((card) => card.rank === '10');
    if (id === 'accordion') return state.piles.length === 1;
    if (id === 'aces-up') return !state.stock.length &&
      state.piles.every((pile) => pile.length === 1 && pile[0]?.rank === 'A');
    return state.piles.every((pile) => !pile.length) && (id === 'golf-solitaire' || !state.stock.length);
  };
  function moves(state: PatienceState): GameAction[] {
    if (won(state)) return [];
    const actions: GameAction[] = [];
    const tops = state.piles.map((pile) => pile.at(-1));
    tops.forEach((card, from) => {
      if (!card) return;
      if (id === 'golf-solitaire') {
        const difference = Math.abs(card.value - state.waste!.value);
        if (difference === 1 || difference === 12) actions.push({ type: 'takeCard', from });
      } else if (id === 'aces-up') {
        if (tops.some((other) => other?.suit === card.suit && other.value > card.value))
          actions.push({ type: 'takeCard', from });
        if (state.piles[from]!.length > 1) {
          tops.forEach((other, to) => { if (!other) actions.push({ type: 'movePile', from, to }); });
        }
      } else if (id === 'accordion') {
        for (const to of [from - 1, from - 3]) {
          const target = tops[to];
          if (target && (target.rank === card.rank || target.suit === card.suit))
            actions.push({ type: 'movePile', from, to });
        }
      } else if (pairLayout) {
        for (let to = from + 1; to < tops.length; to += 1) {
          const other = tops[to];
          if (!other) continue;
          const match = pairLayout.match === 'fourteen'
            ? lowRank(card) + lowRank(other) === 14
            : pairLayout.match === 'block-ten'
              ? lowRank(card) + lowRank(other) === 10 || (card.value >= 11 && card.value <= 13 && card.rank === other.rank)
              : card.rank === other.rank;
          if (match && (id !== 'nestor' || from < 8 || to < 8)) actions.push({ type: 'removePair', from, to });
        }
      } else {
        for (let to = from + 1; to < tops.length; to += 1) {
          if (tops[to]?.rank === card.rank && Math.abs(from % 5 - to % 5) <= 1 &&
              Math.abs(Math.floor(from / 5) - Math.floor(to / 5)) <= 1)
            actions.push({ type: 'removePair', from, to });
        }
      }
    });
    if (id === 'monte-carlo') {
      const firstHole = tops.indexOf(undefined);
      if (firstHole >= 0 && (state.stock.length || tops.slice(firstHole + 1).some(Boolean)))
        actions.push({ type: 'compact' });
    } else if (!pairLayout && state.stock.length) actions.push({ type: 'draw' });
    return actions;
  }
  const settle = (state: PatienceState): PatienceState => ({
    ...state, phase: moves(state).length ? 'playing' : 'matchOver',
  });
  return {
    meta,
    create({ players, seed, deck }) {
      if (players.length !== 1) throw new Error(meta.name.en + ' requires one player');
      const stock = buildDeck(seed ?? null, deck).filter((card) => id !== 'the-wish' || card.value >= 7);
      const count = id === 'accordion' ? 52 : id === 'monte-carlo' ? 25 : columns[index]!;
      const width = id === 'golf-solitaire' ? 5 : 1;
      let piles: Card[][];
      if (id === 'nestor') {
        const reserve = stock.splice(0, 4);
        const ranks = new Map<string, Card[]>();
        for (const card of stock) {
          const group = ranks.get(card.rank) ?? [];
          group.push(card);
          ranks.set(card.rank, group);
        }
        const order = new Map(stock.map((card, position) => [card.id, position]));
        piles = Array.from({ length: 8 }, () => []);
        [...ranks.values()].flat().forEach((card, position) => piles[position % 8]!.push(card));
        for (const pile of piles) pile.sort((a, b) => order.get(a.id)! - order.get(b.id)!);
        piles.push(...reserve.map((card) => [card]));
        stock.length = 0;
      } else {
        piles = Array.from({ length: pairLayout?.count ?? count }, (_, position) =>
          stock.splice(0, id === 'take-fourteen' && position < 4 ? 5 : pairLayout?.depth ?? width));
      }
      return settle({ version: 1, phase: 'playing', seed: seed ?? null, piles, stock, waste: id === 'golf-solitaire' ? stock.shift()! : null });
    },
    legalActions: (state, seat) => seat === 0 ? moves(state) : [],
    act(state, seat, action) {
      const move = this.legalActions(state, seat).find((candidate) =>
        candidate.type === action.type && candidate.from === action.from && candidate.to === action.to);
      if (!move) return fail('ILLEGAL_MOVE', 'This move is unavailable');
      const piles = state.piles.map((pile) => [...pile]);
      const stock = [...state.stock];
      let waste = state.waste;
      const from = Number(move.from);
      const to = Number(move.to);
      switch (move.type) {
        case 'draw':
          if (id === 'aces-up') for (const pile of piles) pile.push(stock.shift()!);
          else waste = stock.shift()!;
          break;
        case 'takeCard': {
          const card = piles[from]!.pop()!;
          if (id === 'golf-solitaire') waste = card;
          break;
        }
        case 'movePile':
          if (id === 'accordion') piles[to]!.push(...piles.splice(from, 1)[0]!);
          else piles[to]!.push(piles[from]!.pop()!);
          break;
        case 'removePair':
          for (const index of [from, to]) {
            const pile = piles[index]!;
            pile.pop();
            if (!pile.length && pairLayout?.refill && stock.length) pile.push(stock.shift()!);
          }
          break;
        case 'compact': {
          const remaining = piles.filter((pile) => pile.length);
          while (remaining.length < 25) remaining.push(stock.splice(0, 1));
          return ok(settle({ ...state, version: state.version + 1, piles: remaining, stock }));
        }
      }
      return ok(settle({ ...state, version: state.version + 1, piles, stock, waste }));
    },
    outcome(state) {
      const solved = won(state);
      if (!solved && moves(state).length) return null;
      return {
        winners: solved ? [0] : [], byTeam: false, scores: [],
        summary: solved ? { en: 'You solved the deal.', fa: 'دست را حل کردی.' }
          : { en: 'No legal moves remain.', fa: 'هیچ حرکت مجازی باقی نمانده است.' },
      };
    },
    view(state, seat) {
      const outcome = this.outcome(state);
      const legal = this.legalActions(state, seat);
      const piles = state.piles.map((pile) => ({ top: pile.at(-1) ?? null, count: pile.length, below: id === 'golf-solitaire' ? pile.slice(0, -1) : [] }));
      return {
        gameId: id, version: state.version, you: seat, turn: outcome ? null : 0,
        phase: outcome ? 'matchOver' : 'playing', seats: [{ seat: 0, name: 'You', isBot: false, handCount: 0 }],
        hand: [], legal, canAct: legal.length > 0, outcome, scores: [], piles,
        columns: columns[index]!, stockCount: state.stock.length, waste: state.waste,
        status: outcome?.summary ?? { en: 'Choose a highlighted card or draw.', fa: 'یک کارت مشخص‌شده را انتخاب کن یا کارت بکش.' },
      };
    },
    ai(state, seat) { return this.view(state, seat).legal[0] ?? null; },
    serialize: (state) => clone(state),
    deserialize: (data) => data as PatienceState,
  };
}

export const patienceGames = ids.map(makePatience);
