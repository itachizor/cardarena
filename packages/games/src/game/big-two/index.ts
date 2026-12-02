/** Big Two with singles, pairs, triples and ranked five-card combinations. */
import type { Card, Suit } from '@cardarena/rules-engine';
import { suitSymbol } from '@cardarena/rules-engine';
import { buildDeck, clone } from '../../shared/cards.js';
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

const SUIT_WEIGHT: Record<Suit, number> = {
  diamonds: 0,
  clubs: 1,
  hearts: 2,
  spades: 3,
};

export function bigTwoCardPower(card: Card): number {
  const rankVal = card.rank === '2' ? 15 : card.value; // 3..15
  return (rankVal - 3) * 4 + SUIT_WEIGHT[card.suit];
}

function combinationPower(cards: readonly Card[]): number | null {
  const descending = [...cards].sort((a, b) => bigTwoCardPower(b) - bigTwoCardPower(a));
  const highest = descending[0];
  if (!highest) return null;
  const ranks = new Map<Card['rank'], number>();
  for (const card of cards) ranks.set(card.rank, (ranks.get(card.rank) ?? 0) + 1);
  if (cards.length <= 3) return ranks.size === 1 ? bigTwoCardPower(highest) : null;
  if (cards.length !== 5) return null;

  const flush = cards.every((card) => card.suit === highest.suit);
  const lowAce = ranks.has('A') && ranks.has('2') && ranks.has('3') && ranks.has('4') && ranks.has('5');
  const straightCards = [...cards].sort((a, b) => a.value - b.value);
  const straightTop = lowAce
    ? straightCards.find((card) => card.rank === '5')
    : straightCards.every((card, index) => index === 0 || card.value === straightCards[index - 1]!.value + 1)
      ? straightCards[4] : undefined;
  const straightPower = straightTop ? straightTop.value * 4 + SUIT_WEIGHT[straightTop.suit] : 0;
  if (flush && straightTop) return 500 + straightPower;

  const four = descending.find((card) => ranks.get(card.rank) === 4);
  if (four) return 400 + bigTwoCardPower(four);
  const three = descending.find((card) => ranks.get(card.rank) === 3);
  if (three && ranks.size === 2) return 300 + bigTwoCardPower(three);
  if (flush) return 200 + 16 * SUIT_WEIGHT[highest.suit] + (highest.rank === '2' ? 15 : highest.value);
  return straightTop ? 100 + straightPower : null;
}

function* cardGroups(cards: readonly Card[], size: number, start = 0): Generator<Card[]> {
  if (!size) {
    yield [];
    return;
  }
  for (let i = start; i <= cards.length - size; i += 1) {
    for (const rest of cardGroups(cards, size - 1, i + 1)) yield [cards[i]!, ...rest];
  }
}

function activeGroup(state: BigTwoState): readonly Card[] {
  return state.discardTop ? (state.discardGroup ?? [state.discardTop]) : [];
}

function openingCard(state: BigTwoState): string | undefined {
  return state.version === 1 ? state.hands[state.turn]?.[0]?.id : undefined;
}

export const BIG_TWO_META: GameMeta = {
  id: 'big-two',
  name: { en: 'Big Two (Choh Dai Di)', fa: 'بیگ تو (دو بزرگ)' },
  tagline: {
    en: 'Every card has a rank and suit power up to the 2♠.',
    fa: 'رقابت صعودی آسیای شرقی؛ از ۳♦ تا قدرتمندترین کارت یعنی ۲♠!',
  },
  description: {
    en: 'East Asia’s fast-paced climbing classic. Both rank (3 up to 2) and suit (♦ < ♣ < ♥ < ♠) determine power, so you can beat a same-rank card with a superior suit — and the 2♠ rules them all!',
    fa: 'بازی پرسرعت و تاکتیکی شرق آسیا. هم رتبه کارت (۳ تا ۲) و هم خال آن (♦ < ♣ < ♥ < ♠) در قدرت کارت مؤثرند؛ یعنی می‌توانید کارت هم‌رتبه را با خال قوی‌تر بزنید و ۲♠ پادشاه میز است!',
  },
  rules: {
    en: [
      '2 to 4 players, 13 cards dealt to each player.',
      'Rank order: 3 < 4 < 5 < 6 < 7 < 8 < 9 < 10 < J < Q < K < A < 2.',
      'Suit order: Diamonds (♦) < Clubs (♣) < Hearts (♥) < Spades (♠); 2♠ is the unbeatable Big Two.',
      'Open with a group containing the lowest dealt card (the three of diamonds at a four-player table).',
      'Play a single, equal-rank pair or triple, or a five-card straight, flush, full house, four of a kind with a kicker, or straight flush.',
      'Beat the current group with a stronger group of the same size, or pass.',
      'When all other players pass, the pile clears and you lead any legal group. First to empty their hand wins!',
    ],
    fa: [
      'دو تا چهار بازیکن، هر نفر سیزده کارت.',
      'ترتیب رتبه‌ها از سه تا آس و سپس دو است. خشت، گشنیز، دل و پیک به ترتیب از ضعیف به قوی هستند.',
      'گروه آغازین باید پایین‌ترین کارت پخش‌شده را داشته باشد. در میز چهارنفره این کارت سه خشت است.',
      'تک‌کارت، جفت یا سه‌تایی هم‌رتبه، و ترکیب پنج‌کارتی استریت، فلاش، فول‌هاوس، چهارتایی با یک کارت اضافه یا استریت‌فلاش مجازند.',
      'ترکیبی قوی‌تر با همان تعداد کارت بازی کن یا رد شو. اولین نفر که دستش خالی شود برنده است.',
    ],
  },
  minPlayers: 2,
  maxPlayers: 4,
  teamPlay: false,
  offline: true,
  online: true,
  difficulty: 2,
  accent: '#1d3557',
  minutes: 7,
  order: 23,
};

export interface BigTwoState {
  readonly version: number;
  readonly players: readonly PlayerSpec[];
  readonly phase: 'playing' | 'matchOver';
  readonly turn: number;
  readonly lastPlaySeat: number;
  readonly passesInRow: number;
  readonly discardTop: Card | null;
  readonly discardGroup?: readonly Card[];
  readonly hands: readonly (readonly Card[])[];
  readonly scores: readonly number[];
  readonly winnerSeat: number | null;
  readonly seed: number | null;
}

export interface BigTwoView extends BaseView {
  readonly discardTop: Card | null;
  readonly lastPlaySeat: number;
  readonly lastCombo: { seat: number; cards: readonly Card[] } | null;
}

export const bigTwoGame: GameDefinition<BigTwoState, BigTwoView> = {
  meta: BIG_TWO_META,

  create(options: CreateOptions): BigTwoState {
    const count = options.players.length;
    if (count < 2 || count > 4) throw new Error('Big Two requires 2 to 4 players');
    const deck = buildDeck(options.seed ?? null, options.deck);
    const hands: Card[][] = options.players.map((_, idx) =>
      deck.slice(idx * 13, (idx + 1) * 13).sort((a, b) => bigTwoCardPower(a) - bigTwoCardPower(b)),
    );
    const openingSeat = hands.reduce((lowest, hand, seat) =>
      bigTwoCardPower(hand[0]!) < bigTwoCardPower(hands[lowest]![0]!) ? seat : lowest, 0);
    return {
      version: 1,
      players: options.players,
      phase: 'playing',
      turn: openingSeat,
      lastPlaySeat: openingSeat,
      passesInRow: 0,
      discardTop: null,
      hands,
      scores: options.players.map(() => 0),
      winnerSeat: null,
      seed: options.seed ?? null,
    };
  },

  legalActions(state: BigTwoState, seat: number): readonly GameAction[] {
    if (seat < 0 || seat >= state.players.length || state.phase !== 'playing' || state.turn !== seat) return [];
    const hand = state.hands[seat]!;
    const group = activeGroup(state);
    const current = combinationPower(group);
    const opening = openingCard(state);
    const actions: GameAction[] = [];
    for (const size of group.length ? [group.length] : [1, 2, 3, 5]) {
      for (const cards of cardGroups(hand, size)) {
        if (opening && !cards.some((card) => card.id === opening)) continue;
        const power = combinationPower(cards);
        if (power === null || (current !== null && power <= current)) continue;
        actions.push(size === 1
          ? { type: 'playCard', cardId: cards[0]!.id }
          : { type: 'playCombo', cardIds: cards.map((card) => card.id) });
      }
    }
    if (group.length) actions.push({ type: 'pass' });
    return actions;
  },

  act(state: BigTwoState, seat: number, action: GameAction): ApplyResult<BigTwoState> {
    if (seat < 0 || seat >= state.players.length) return fail('INVALID_SEAT', 'Invalid seat index');
    if (state.phase === 'matchOver') return fail('GAME_OVER', 'The match has already finished');
    if (state.turn !== seat) return fail('NOT_YOUR_TURN', 'It is not your turn');

    const count = state.players.length;

    if (action.type === 'pass') {
      if (!state.discardTop) return fail('CANNOT_PASS_LEAD', 'Leader of an empty pile must play a card');
      const passesInRow = state.passesInRow + 1;
      if (passesInRow >= count - 1) {
        return ok(
          {
            ...state,
            version: state.version + 1,
            discardTop: null,
            discardGroup: [],
            passesInRow: 0,
            turn: state.lastPlaySeat,
          },
          [{ type: 'bigTwo.pileCleared', leader: state.lastPlaySeat }],
        );
      }
      return ok(
        {
          ...state,
          version: state.version + 1,
          passesInRow,
          turn: (seat + 1) % count,
        },
        [{ type: 'bigTwo.passed', seat }],
      );
    }

    if (action.type !== 'playCard' && action.type !== 'play' && action.type !== 'playCombo') {
      return fail('UNKNOWN_ACTION', `Unknown Big Two action "${action.type}"`);
    }

    const isCombo = action.type === 'playCombo';
    if (isCombo ? !Array.isArray(action.cardIds) || action.cardId !== undefined
      : typeof action.cardId !== 'string' || action.cardIds !== undefined) {
      return fail('INVALID_CARD_SELECTION', 'Use a single card ID or a combination of card IDs');
    }
    const ids: readonly unknown[] = isCombo ? action.cardIds as readonly unknown[] : [action.cardId];
    const hand = state.hands[seat]!;
    const cards = hand.filter((card) => ids.includes(card.id));
    if (cards.length !== ids.length) return fail('CARD_NOT_IN_HAND', 'Choose distinct cards from your hand');
    const power = combinationPower(cards);
    if (power === null) return fail('INVALID_COMBINATION', 'The selected cards do not make a Big Two combination');
    const opening = openingCard(state);
    if (opening && !ids.includes(opening)) return fail('OPENING_CARD_REQUIRED', 'Include the lowest dealt card');
    const group = activeGroup(state);
    const current = combinationPower(group);
    if (group.length && (group.length !== cards.length || (current !== null && power <= current))) {
      return fail('CARD_TOO_LOW', 'Play a stronger combination of the same size');
    }

    const card = cards[cards.length - 1]!;
    const hands = state.hands.map((h, i) => (i === seat ? h.filter((entry) => !ids.includes(entry.id)) : h));
    if (hands[seat]!.length === 0) {
      const scores = state.players.map((_, idx) =>
        idx === seat ? hands.reduce((acc, h) => acc + h.length, 0) : 0,
      );
      return ok(
        {
          ...state,
          version: state.version + 1,
          phase: 'matchOver',
          hands,
          discardTop: card,
          discardGroup: cards,
          lastPlaySeat: seat,
          scores,
          winnerSeat: seat,
        },
        [{ type: 'bigTwo.won', seat, scores }],
      );
    }

    return ok(
      {
        ...state,
        version: state.version + 1,
        hands,
        discardTop: card,
        discardGroup: cards,
        lastPlaySeat: seat,
        passesInRow: 0,
        turn: (seat + 1) % count,
      },
      [{ type: 'bigTwo.cardPlayed', seat, cardId: card.id, cardIds: ids }],
    );
  },

  outcome(state: BigTwoState): Outcome | null {
    if (state.phase !== 'matchOver') return null;
    const winner = state.winnerSeat ?? 0;
    const name = state.players[winner]?.name ?? `#${winner + 1}`;
    return {
      winners: [winner],
      byTeam: false,
      scores: state.scores,
      summary: {
        en: `${name} wins Big Two!`,
        fa: `${name} برنده بیگ تو شد!`,
      },
    };
  },

  view(state: BigTwoState, seat: number): BigTwoView {
    const hand = seat >= 0 && seat < state.players.length ? state.hands[seat] : [];
    const legal = this.legalActions(state, seat);
    const status =
      state.phase === 'matchOver'
        ? this.outcome(state)!.summary
        : state.discardTop
          ? {
              en: `Top: ${state.discardTop.rank}${suitSymbol(state.discardTop.suit)} · ${state.players[state.turn]?.name ?? ''} to beat or pass`,
              fa: `کارت رو: ${state.discardTop.rank}${suitSymbol(state.discardTop.suit)} · نوبت ${state.players[state.turn]?.name ?? ''}`,
            }
          : {
              en: `Open table · ${state.players[state.turn]?.name ?? ''} leads any card`,
              fa: `میز خالی است · نوبت ${state.players[state.turn]?.name ?? ''}`,
            };

    return {
      gameId: 'big-two',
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
          en: `${state.hands[idx].length} cards left`,
          fa: `${state.hands[idx].length} کارت باقی‌مانده`,
        },
      })),
      hand,
      legal,
      status,
      outcome: this.outcome(state),
      scores: state.scores,
      canAct: legal.length > 0,
      discardTop: state.discardTop,
      lastPlaySeat: state.lastPlaySeat,
      lastCombo: state.discardTop ? { seat: state.lastPlaySeat, cards: activeGroup(state) } : null,
    };
  },

  ai(state: BigTwoState, seat: number, difficulty: Difficulty, rng: () => number): GameAction | null {
    const view = this.view(state, seat);
    if (view.legal.length === 0) return null;
    if (difficulty === 'easy') {
      return view.legal[Math.floor(rng() * view.legal.length)]!;
    }
    return view.legal.find((move) => Array.isArray(move.cardIds) && move.cardIds.length === view.hand.length)
      ?? view.legal.find((move) => move.type === 'playCombo')
      ?? view.legal[0]!;
  },

  serialize(state: BigTwoState): unknown {
    return clone(state);
  },

  deserialize(data: unknown): BigTwoState {
    return clone(data as BigTwoState);
  },
};
