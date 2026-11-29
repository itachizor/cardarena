/**
 * Mau-Mau — classic European action-card shedding game (`7` draw-2, `8` skip, `J` wild).
 *
 * Rules:
 *  - 2 to 4 players, 7 cards dealt to each player, 1 upturned starter card.
 *  - On your turn, play a card matching `activeSuit` or `discardTop.rank`, or
 *    play any Jack (`J`), which acts as a wild suit-changer (`play` with `suit`).
 *  - Special Action Cards:
 *      • `7`: Next player automatically draws 2 cards from the stock!
 *      • `8`: Next player is skipped!
 *      • `J`: Wild suit switcher — player chooses the new `activeSuit`!
 *  - If a player cannot or chooses not to play, they `draw` 1 card from the stock.
 *  - First player to shed all cards wins the round and scores the point value
 *    of all opponents' remaining cards (`J = 20`, `A = 11`, `10/K/Q = 10`, `2..9 = face value`).
 */
import type { Card, Suit } from '@cardarena/rules-engine';
import { SUITS, suitSymbol } from '@cardarena/rules-engine';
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

export function mauMauCardPenalty(card: Card): number {
  if (card.rank === 'J') return 20;
  if (card.rank === 'A') return 11;
  if (card.rank === 'K' || card.rank === 'Q' || card.rank === '10') return 10;
  return card.value;
}

export const MAU_MAU_META: GameMeta = {
  id: 'mau-mau',
  name: { en: 'Mau-Mau', fa: 'مائومائو' },
  tagline: {
    en: 'European action shedding: 7 draws two, 8 skips, Jack switches suit!',
    fa: 'بازی سرعتی اروپایی؛ ۷ دو کارت جریمه، ۸ پرش نوبت و سرباز تغییر خال!',
  },
  description: {
    en: 'Europe’s beloved ancestor of UNO. Match suit or rank to shed your hand; unleash Sevens to force a 2-card draw, Eights to skip the next seat, and Jacks as wild suit-changers!',
    fa: 'نیای اروپایی بازی اونو (UNO) و هفت‌خبیث. هم‌خال یا هم‌رتبه بازی کنید؛ کارت ۷ نفر بعدی را ۲ کارت جریمه می‌کند، کارت ۸ نوبت او را می‌سوزاند و سرباز خال بازی را تغییر می‌دهد!',
  },
  rules: {
    en: [
      '2 to 4 players, 7 cards dealt to each player plus 1 face-up starter card.',
      'Match the active suit or the top card rank, or play a Jack (J) to change the active suit.',
      'Playing a 7 forces the next player to draw 2 cards from the stock.',
      'Playing an 8 skips the next player’s turn.',
      'If you have no playable card, draw 1 card from the stock. First player to empty their hand wins!',
    ],
    fa: [
      '۲ تا ۴ بازیکن، هر نفر ۷ کارت اولیه به‌علاوه ۱ کارت رو روی میز.',
      'کارت هم‌خال یا هم‌رتبه بازی کنید، یا با سرباز (J) خال فعال میز را تغییر دهید.',
      'بازی کردن کارت ۷ بازیکن بعدی را مجبور به کشیدن ۲ کارت جریمه می‌کند.',
      'بازی کردن کارت ۸ نوبت بازیکن بعدی را می‌سوزاند.',
      'در صورت نداشتن کارت مناسب یک کارت از دسته بکشید. اولین نفر که دستش خالی شود برنده است!',
    ],
  },
  minPlayers: 2,
  maxPlayers: 4,
  teamPlay: false,
  offline: true,
  online: true,
  difficulty: 1,
  accent: '#e63946',
  minutes: 6,
  order: 25,
};

export interface MauMauState {
  readonly version: number;
  readonly players: readonly PlayerSpec[];
  readonly phase: 'playing' | 'matchOver';
  readonly turn: number;
  readonly activeSuit: Suit;
  readonly discardTop: Card;
  readonly stock: readonly Card[];
  readonly hands: readonly (readonly Card[])[];
  readonly scores: readonly number[];
  readonly winnerSeat: number | null;
  readonly seed: number | null;
}

export interface MauMauView extends BaseView {
  readonly activeSuit: Suit;
  readonly discardTop: Card;
  readonly stockCount: number;
}

export const mauMauGame: GameDefinition<MauMauState, MauMauView> = {
  meta: MAU_MAU_META,

  create(options: CreateOptions): MauMauState {
    const count = options.players.length;
    if (count < 2 || count > 4) throw new Error('Mau-Mau requires 2 to 4 players');
    const deck = buildDeck(options.seed ?? null, options.deck);
    let cursor = 0;
    const hands: Card[][] = options.players.map(() => []);
    for (let r = 0; r < 7; r += 1) {
      for (let s = 0; s < count; s += 1) {
        hands[s]!.push(deck[cursor++]!);
      }
    }
    const discardTop = deck[cursor++]!;
    const stock = deck.slice(cursor);
    return {
      version: 1,
      players: options.players,
      phase: 'playing',
      turn: 0,
      activeSuit: discardTop.suit,
      discardTop,
      stock,
      hands: hands.map((h) => sortHand(h)),
      scores: options.players.map(() => 0),
      winnerSeat: null,
      seed: options.seed ?? null,
    };
  },

  legalActions(state: MauMauState, seat: number): readonly GameAction[] {
    if (seat < 0 || seat >= state.players.length || state.phase !== 'playing' || state.turn !== seat) return [];
    const hand = state.hands[seat]!;
    const actions: GameAction[] = [];
    for (const c of hand) {
      if (c.rank === 'J') {
        for (const s of SUITS) {
          actions.push({ type: 'play', cardId: c.id, suit: s });
        }
      } else if (c.suit === state.activeSuit || c.rank === state.discardTop.rank) {
        actions.push({ type: 'play', cardId: c.id });
      }
    }
    if (state.stock.length > 0) {
      actions.push({ type: 'draw' });
    } else if (actions.length === 0) {
      actions.push({ type: 'pass' });
    }
    return actions;
  },

  act(state: MauMauState, seat: number, action: GameAction): ApplyResult<MauMauState> {
    if (seat < 0 || seat >= state.players.length) return fail('INVALID_SEAT', 'Invalid seat index');
    if (state.phase === 'matchOver') return fail('GAME_OVER', 'The match has already finished');
    if (state.turn !== seat) return fail('NOT_YOUR_TURN', 'It is not your turn');

    const count = state.players.length;

    if (action.type === 'draw') {
      if (state.stock.length === 0) return fail('EMPTY_STOCK', 'Stock is empty');
      const drawn = state.stock[0]!;
      const stock = state.stock.slice(1);
      const hands = state.hands.map((h, i) => (i === seat ? sortHand([...h, drawn]) : h));
      return ok(
        {
          ...state,
          version: state.version + 1,
          stock,
          hands,
          turn: (seat + 1) % count,
        },
        [{ type: 'mauMau.drew', seat }],
      );
    }

    if (action.type === 'pass') {
      const legal = this.legalActions(state, seat);
      if (!legal.some((a) => a.type === 'pass')) {
        return fail('CANNOT_PASS', 'You have a playable card or cards in stock');
      }
      // If stock is empty and player has no move, score by lowest penalty hand
      const penalties = state.hands.map((h) => h.reduce((acc, c) => acc + mauMauCardPenalty(c), 0));
      const minPenalty = Math.min(...penalties);
      const winner = penalties.indexOf(minPenalty);
      const scores = state.players.map((_, idx) => (idx === winner ? 25 : 0));
      return ok(
        {
          ...state,
          version: state.version + 1,
          phase: 'matchOver',
          scores,
          winnerSeat: winner,
        },
        [{ type: 'mauMau.blockedResolved', winner }],
      );
    }

    if (action.type !== 'play' && action.type !== 'playCard') {
      return fail('UNKNOWN_ACTION', `Unknown Mau-Mau action "${action.type}"`);
    }

    const cardId = String(action.cardId ?? '');
    const hand = state.hands[seat]!;
    if (!hasCard(hand, cardId)) return fail('CARD_NOT_IN_HAND', 'Card is not in your hand');
    const card = hand.find((c) => c.id === cardId)!;

    let nextSuit = card.suit;
    if (card.rank === 'J') {
      const chosen = (action.suit as Suit | undefined) ?? card.suit;
      if (!SUITS.includes(chosen)) return fail('INVALID_SUIT', 'Invalid suit for Jack');
      nextSuit = chosen;
    } else if (card.suit !== state.activeSuit && card.rank !== state.discardTop.rank) {
      return fail('ILLEGAL_PLAY', 'Card must match active suit or top rank');
    }

    const hands = state.hands.map((h, i) => (i === seat ? removeCard(h, cardId) : h.slice()));
    const stock = state.stock.slice();

    if (hands[seat]!.length === 0) {
      const totalPts = hands.reduce(
        (acc, h) => acc + h.reduce((s, c) => s + mauMauCardPenalty(c), 0),
        0,
      );
      const scores = state.players.map((_, idx) => (idx === seat ? Math.max(10, totalPts) : 0));
      return ok(
        {
          ...state,
          version: state.version + 1,
          phase: 'matchOver',
          hands,
          discardTop: card,
          activeSuit: nextSuit,
          scores,
          winnerSeat: seat,
        },
        [{ type: 'mauMau.won', seat, scores }],
      );
    }

    const nextSeat = (seat + 1) % count;
    // 7 forces next player to draw up to 2 cards
    if (card.rank === '7') {
      for (let d = 0; d < 2 && stock.length > 0; d += 1) {
        hands[nextSeat]!.push(stock.shift()!);
      }
      hands[nextSeat] = sortHand(hands[nextSeat]!);
    }

    // 8 skips the next player
    const nextTurn = card.rank === '8' ? (seat + 2) % count : nextSeat;

    return ok(
      {
        ...state,
        version: state.version + 1,
        stock,
        hands,
        discardTop: card,
        activeSuit: nextSuit,
        turn: nextTurn,
      },
      [{ type: 'mauMau.played', seat, cardId, activeSuit: nextSuit }],
    );
  },

  outcome(state: MauMauState): Outcome | null {
    if (state.phase !== 'matchOver') return null;
    const winner = state.winnerSeat ?? 0;
    const name = state.players[winner]?.name ?? `#${winner + 1}`;
    return {
      winners: [winner],
      byTeam: false,
      scores: state.scores,
      summary: {
        en: `${name} wins Mau-Mau with ${state.scores[winner]} points!`,
        fa: `${name} با ${state.scores[winner]} امتیاز برنده مائومائو شد!`,
      },
    };
  },

  view(state: MauMauState, seat: number): MauMauView {
    const hand = seat >= 0 && seat < state.players.length ? state.hands[seat] : [];
    const legal = this.legalActions(state, seat);
    const sym = suitSymbol(state.activeSuit);
    const status =
      state.phase === 'matchOver'
        ? this.outcome(state)!.summary
        : {
            en: `Top: ${state.discardTop.rank}${suitSymbol(state.discardTop.suit)} (Suit ${sym}) · Stock ${state.stock.length} · ${state.players[state.turn]?.name ?? ''}'s turn`,
            fa: `کارت رو: ${state.discardTop.rank}${suitSymbol(state.discardTop.suit)} (خال ${sym}) · دسته ${state.stock.length} · نوبت ${state.players[state.turn]?.name ?? ''}`,
          };

    return {
      gameId: 'mau-mau',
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
      activeSuit: state.activeSuit,
      discardTop: state.discardTop,
      stockCount: state.stock.length,
    };
  },

  ai(state: MauMauState, seat: number, difficulty: Difficulty, rng: () => number): GameAction | null {
    const view = this.view(state, seat);
    if (view.legal.length === 0) return null;
    if (difficulty === 'easy') {
      return view.legal[Math.floor(rng() * view.legal.length)]!;
    }
    const playMoves = view.legal.filter((a) => a.type === 'play');
    if (playMoves.length > 0) {
      // Prefer non-Jack plays first, or pick suit we hold most of on a Jack
      const nonJack = playMoves.find((a) => !a.suit);
      if (nonJack) return nonJack;
      const suitCounts = new Map<Suit, number>();
      for (const s of SUITS) suitCounts.set(s, 0);
      for (const c of view.hand) {
        if (c.rank !== 'J') {
          suitCounts.set(c.suit, (suitCounts.get(c.suit) ?? 0) + 1);
        }
      }
      let bestSuit: Suit = 'spades';
      let maxCount = -1;
      for (const [s, cnt] of suitCounts) {
        if (cnt > maxCount) {
          maxCount = cnt;
          bestSuit = s;
        }
      }
      return playMoves.find((a) => a.suit === bestSuit) ?? playMoves[0]!;
    }
    return view.legal[0]!;
  },

  serialize(state: MauMauState): unknown {
    return clone(state);
  },

  deserialize(data: unknown): MauMauState {
    return clone(data as MauMauState);
  },
};
