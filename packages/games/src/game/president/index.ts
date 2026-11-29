/**
 * President (Daifugo) — 3–4 player climbing card game where `2` is the highest rank.
 *
 * Rules:
 *  - 52-card deck dealt evenly to all players.
 *  - Climbing rank hierarchy (`3` lowest, `2` highest):
 *      `3 < 4 < 5 < 6 < 7 < 8 < 9 < 10 < J < Q < K < A < 2`
 *  - The lead player starts a bout by playing any single card (`playCard`).
 *  - Subsequent players must either play a strictly higher card (`presidentPower(c) > currentPower`)
 *    or `pass`.
 *  - Playing a `2` (the highest rank) immediately clears the pile and lets that
 *    player lead the next bout!
 *  - If all other players pass, the pile is cleared and the last player to play
 *    leads the next bout.
 *  - First player to shed all cards becomes President and wins!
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
      '3 to 4 players; entire 52-card deck is dealt evenly.',
      'Rank hierarchy from lowest to highest: 3 < 4 < 5 < 6 < 7 < 8 < 9 < 10 < J < Q < K < A < 2.',
      'On your turn, play a card strictly higher in rank than the pile top, or Pass.',
      'Playing a 2 immediately clears the pile and gives you a fresh lead!',
      'When all opponents pass, the pile clears and the last player to play leads next. First to empty their hand wins!',
    ],
    fa: [
      '۳ تا ۴ بازیکن؛ تمام ۵۲ کارت بین بازیکنان تقسیم می‌شود.',
      'ترتیب قدرت از ضعیف به قوی: ۳ < ۴ < ۵ < ۶ < ۷ < ۸ < ۹ < ۱۰ < سرباز < بی‌بی < شاه < آس < ۲.',
      'در نوبت خود باید کارتی با رتبه اکیداً بالاتر از کارت رو بازی کنید یا پاس دهید.',
      'بازی کردن کارت ۲ بلافاصله میز را پاک کرده و نوبت شروع مجدد را به شما می‌دهد!',
      'اولین بازیکنی که تمام کارت‌های دستش را تمام کند «رئیس‌جمهور» و برنده مسابقه است.',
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
  readonly hands: readonly (readonly Card[])[];
  readonly scores: readonly number[];
  readonly winnerSeat: number | null;
  readonly seed: number | null;
}

export interface PresidentView extends BaseView {
  readonly discardTop: Card | null;
  readonly lastPlaySeat: number;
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
    if (!state.discardTop) {
      return hand.map((c) => ({ type: 'playCard', cardId: c.id }));
    }
    const minPower = presidentRankPower(state.discardTop);
    const actions: GameAction[] = hand
      .filter((c) => presidentRankPower(c) > minPower)
      .map((c) => ({ type: 'playCard', cardId: c.id }));
    actions.push({ type: 'pass' });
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

    if (action.type !== 'playCard' && action.type !== 'play') {
      return fail('UNKNOWN_ACTION', `Unknown President action "${action.type}"`);
    }

    const cardId = String(action.cardId ?? '');
    const hand = state.hands[seat]!;
    if (!hasCard(hand, cardId)) return fail('CARD_NOT_IN_HAND', 'Card is not in your hand');
    const card = hand.find((c) => c.id === cardId)!;
    if (state.discardTop && presidentRankPower(card) <= presidentRankPower(state.discardTop)) {
      return fail('CARD_TOO_LOW', 'Must play a card strictly higher than the pile top');
    }

    const hands = state.hands.map((h, i) => (i === seat ? removeCard(h, cardId) : h));
    if (hands[seat]!.length === 0) {
      const scores = state.players.map((_, idx) => (idx === seat ? 10 : 0));
      return ok(
        {
          ...state,
          version: state.version + 1,
          phase: 'matchOver',
          hands,
          discardTop: card,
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
          lastPlaySeat: seat,
          passesInRow: 0,
          turn: seat,
        },
        [{ type: 'president.twoCleared', seat, cardId }],
      );
    }

    return ok(
      {
        ...state,
        version: state.version + 1,
        hands,
        discardTop: card,
        lastPlaySeat: seat,
        passesInRow: 0,
        turn: (seat + 1) % count,
      },
      [{ type: 'president.cardPlayed', seat, cardId }],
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
