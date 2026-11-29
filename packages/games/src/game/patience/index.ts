import type { Card } from '@cardarena/rules-engine';
import { buildDeck, clone } from '../../shared/cards.js';
import { fail, ok, type BaseView, type GameAction, type GameDefinition, type GameMeta } from '../../shared/types.js';

const ids = ['aces-up', 'accordion', 'monte-carlo', 'golf-solitaire'] as const;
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
] as const;

const columns = [4, 13, 5, 7] as const;

function makePatience(id: PatienceId, index: number): GameDefinition<PatienceState, PatienceView> {
  const entry = catalog[index]!;
  const meta: GameMeta = {
    id, ...entry, tagline: entry.description,
    rules: {
      en: ['Use one standard 52-card deck.', ...entry.description.en.split('. ').map((line) => line.replace(/\.$/, '') + '.'), 'There is no redeal.', 'If no moves remain, the deal ends.'],
      fa: ['با یک دستهٔ ۵۲ کارتی بازی کن.', ...entry.description.fa.split('. ').map((line) => line.replace(/\.$/, '') + '.'), 'پخش دوباره وجود ندارد.', 'با تمام شدن حرکت‌های مجاز، دست پایان می‌یابد.'],
    },
    minPlayers: 1, maxPlayers: 1, teamPlay: false, online: false, offline: true,
    difficulty: 2, accent: '#8b735c', minutes: 5, order: 50 + index,
  };
  const won = (state: PatienceState) => {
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
    } else if (state.stock.length) actions.push({ type: 'draw' });
    return actions;
  }
  const settle = (state: PatienceState): PatienceState => ({
    ...state, phase: moves(state).length ? 'playing' : 'matchOver',
  });
  return {
    meta,
    create({ players, seed, deck }) {
      if (players.length !== 1) throw new Error(meta.name.en + ' requires one player');
      const stock = buildDeck(seed ?? null, deck);
      const count = id === 'accordion' ? 52 : id === 'monte-carlo' ? 25 : columns[index]!;
      const width = id === 'golf-solitaire' ? 5 : 1;
      const piles = Array.from({ length: count }, () => stock.splice(0, width));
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
          piles[from] = [];
          piles[to] = [];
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
