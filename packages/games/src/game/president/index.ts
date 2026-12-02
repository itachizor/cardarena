/** President with equal-rank groups and a house rule that twos clear the pile. */
import type { Card } from '@cardarena/rules-engine';
import { buildDeck, clone, sortHand } from '../../shared/cards.js';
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

export function presidentRankPower(card: Card): number {
  if (card.rank === '2') return 15;
  return card.value;
}

export const PRESIDENT_META: GameMeta = {
  id: 'president',
  name: { en: 'President (Daifugo)', fa: 'رئیس‌جمهور (دایفوگو)' },
  tagline: {
    en: 'Climb the ranks, drop a Two to clear the table, and become President!',
    fa: 'با کارت‌های بالاتر صعود کن، با کارت ۲ میز را جارو کن و رئیس‌جمهور شو!',
  },
  description: {
    en: 'The worldwide climbing sensation known as President in the West and Daifugo in Japan. Twos are the highest cards in the deck and instantly sweep the pile; shed your hand first to claim the Presidency!',
    fa: 'بازی پرطرفدار صعودی که در غرب به نام «پرزیدنت» و در ژاپن به نام «دایفوگو» شناخته می‌شود. کارت ۲ قوی‌ترین کارت بازی است و بلافاصله میز را پاک می‌کند!',
  },
  rules: {
    en: [
      '3 to 4 players; deal the 52 cards clockwise, with at most one extra card per player.',
      'Rank hierarchy from lowest to highest: 3 < 4 < 5 < 6 < 7 < 8 < 9 < 10 < J < Q < K < A < 2.',
      'Play one to four equal-rank cards; beat the pile with the same number at a higher rank, or pass.',
      'Playing a 2 immediately clears the pile and gives you a fresh lead!',
      'When all opponents pass, the pile clears and the last player to play leads next. First to empty their hand wins!',
    ],
    fa: [
      'سه یا چهار نفر بازی می‌کنند و اختلاف تعداد کارت‌های آغازین حداکثر یکی است.',
      'ترتیب قدرت از سه تا آس و سپس دو است.',
      'یک تا چهار کارت هم‌رتبه بازی کن. برای زدن گروه روی میز، همان تعداد کارت با رتبهٔ بالاتر لازم است.',
      'دو، میز را خالی می‌کند و همان بازیکن دوباره شروع می‌کند.',
      'اگر همه رد شوند، آخرین نفر که کارت گذاشت شروع می‌کند. اولین نفر که دستش خالی شود برنده است.',
    ],
  },
  minPlayers: 3,
  maxPlayers: 4,
  teamPlay: false,
  offline: true,
  online: true,
  difficulty: 2,
  accent: '#fca311',
  minutes: 7,
  order: 22,
};

export interface PresidentState {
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

export interface PresidentView extends BaseView {
  readonly discardTop: Card | null;
  readonly lastPlaySeat: number;
  readonly lastCombo: { seat: number; cards: readonly Card[] } | null;
}

export const presidentGame: GameDefinition<PresidentState, PresidentView> = {
  meta: PRESIDENT_META,

  create(options: CreateOptions): PresidentState {
    const count = options.players.length;
    if (count < 3 || count > 4) throw new Error('President requires 3 or 4 players');
    const deck = buildDeck(options.seed ?? null, options.deck);
    const hands: Card[][] = options.players.map(() => []);
    for (let i = 0; i < deck.length; i += 1) {
      hands[i % count]!.push(deck[i]!);
    }
    return {
      version: 1,
      players: options.players,
      phase: 'playing',
      turn: 0,
      lastPlaySeat: 0,
      passesInRow: 0,
      discardTop: null,
      hands: hands.map((h) => sortHand(h)),
      scores: options.players.map(() => 0),
      winnerSeat: null,
      seed: options.seed ?? null,
    };
  },

  legalActions(state: PresidentState, seat: number): readonly GameAction[] {
    if (seat < 0 || seat >= state.players.length || state.phase !== 'playing' || state.turn !== seat) return [];
    const hand = state.hands[seat]!;
    const top = state.discardTop;
    const groupSize = top ? (state.discardGroup?.length ?? 1) : null;
    const byRank = new Map<Card['rank'], Card[]>();
    for (const card of hand) {
      if (top && presidentRankPower(card) <= presidentRankPower(top)) continue;
      const group = byRank.get(card.rank) ?? [];
      group.push(card);
      byRank.set(card.rank, group);
    }
    const actions: GameAction[] = [];
    for (const group of byRank.values()) {
      for (let mask = 1; mask < 2 ** group.length; mask += 1) {
        const cards = group.filter((_, index) => (mask & (1 << index)) !== 0);
        if (groupSize !== null && cards.length !== groupSize) continue;
        actions.push(cards.length === 1
          ? { type: 'playCard', cardId: cards[0]!.id }
          : { type: 'playCombo', cardIds: cards.map((card) => card.id) });
      }
    }
    if (top) actions.push({ type: 'pass' });
    return actions;
  },

  act(state: PresidentState, seat: number, action: GameAction): ApplyResult<PresidentState> {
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
          [{ type: 'president.pileCleared', leader: state.lastPlaySeat }],
        );
      }
      return ok(
        {
          ...state,
          version: state.version + 1,
          passesInRow,
          turn: (seat + 1) % count,
        },
        [{ type: 'president.passed', seat }],
      );
    }

    if (action.type !== 'playCard' && action.type !== 'play' && action.type !== 'playCombo') {
      return fail('UNKNOWN_ACTION', `Unknown President action "${action.type}"`);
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
    const card = cards[0];
    if (!card || cards.length > 4 || cards.some((entry) => entry.rank !== card.rank)) {
      return fail('INVALID_COMBINATION', 'Choose one to four cards of the same rank');
    }
    const top = state.discardTop;
    if (top && (cards.length !== (state.discardGroup?.length ?? 1) ||
        presidentRankPower(card) <= presidentRankPower(top))) {
      return fail('CARD_TOO_LOW', 'Play a higher group with the same number of cards');
    }
    const hands = state.hands.map((h, i) => (i === seat ? h.filter((entry) => !ids.includes(entry.id)) : h));
    if (hands[seat]!.length === 0) {
      const scores = state.players.map((_, idx) => (idx === seat ? 10 : 0));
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
        [{ type: 'president.won', seat }],
      );
    }

    // Playing a 2 immediately clears the pile and keeps the lead!
    if (card.rank === '2') {
      return ok(
        {
          ...state,
          version: state.version + 1,
          hands,
          discardTop: null,
          discardGroup: [],
          lastPlaySeat: seat,
          passesInRow: 0,
          turn: seat,
        },
        [{ type: 'president.twoCleared', seat, cardId: card.id, cardIds: ids }],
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
      [{ type: 'president.cardPlayed', seat, cardId: card.id, cardIds: ids }],
    );
  },

  outcome(state: PresidentState): Outcome | null {
    if (state.phase !== 'matchOver') return null;
    const winner = state.winnerSeat ?? 0;
    const name = state.players[winner]?.name ?? `#${winner + 1}`;
    return {
      winners: [winner],
      byTeam: false,
      scores: state.scores,
      summary: {
        en: `${name} becomes President!`,
        fa: `${name} رئیس‌جمهور و برنده بازی شد!`,
      },
    };
  },

  view(state: PresidentState, seat: number): PresidentView {
    const hand = seat >= 0 && seat < state.players.length ? state.hands[seat] : [];
    const legal = this.legalActions(state, seat);
    const status =
      state.phase === 'matchOver'
        ? this.outcome(state)!.summary
        : state.discardTop
          ? {
              en: `Pile top: ${state.discardTop.rank} · ${state.players[state.turn]?.name ?? ''} to climb or pass`,
              fa: `کارت رو: ${state.discardTop.rank} · نوبت ${state.players[state.turn]?.name ?? ''} برای بازی بالاتر یا پاس`,
            }
          : {
              en: `Fresh pile · ${state.players[state.turn]?.name ?? ''} leads any card`,
              fa: `میز خالی است · ${state.players[state.turn]?.name ?? ''} هر کارتی می‌تواند بازی کند`,
            };

    return {
      gameId: 'president',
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
      discardTop: state.discardTop,
      lastPlaySeat: state.lastPlaySeat,
      lastCombo: state.discardTop ? { seat: state.lastPlaySeat, cards: state.discardGroup ?? [state.discardTop] } : null,
    };
  },

  ai(state: PresidentState, seat: number, difficulty: Difficulty, rng: () => number): GameAction | null {
    const view = this.view(state, seat);
    if (view.legal.length === 0) return null;
    if (difficulty === 'easy') {
      return view.legal[Math.floor(rng() * view.legal.length)]!;
    }
    const cardMoves = view.legal.filter((a) => a.type === 'playCard');
    if (cardMoves.length > 0) {
      const legalIds = new Set(cardMoves.map((a) => String(a.cardId)));
      const cards = view.hand
        .filter((c) => legalIds.has(c.id))
        .sort((a, b) => presidentRankPower(a) - presidentRankPower(b));
      // Play the lowest sufficient climbing card to conserve 2s and Aces
      return { type: 'playCard', cardId: cards[0]!.id };
    }
    return view.legal[0]!;
  },

  serialize(state: PresidentState): unknown {
    return clone(state);
  },

  deserialize(data: unknown): PresidentState {
    return clone(data as PresidentState);
  },
};
