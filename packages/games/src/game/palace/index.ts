/**
 * Palace (Shithead) — 2–4 player 3-tier shedding game with power cards (`2` reset, `10` burn).
 *
 * Rules:
 *  - Each player is dealt:
 *      • 3 face-down Palace cards (played blind only after hand and face-up Palace are empty)
 *      • 3 face-up Palace cards (moved into hand once the stock and hand are empty)
 *      • 3 hand cards, plus the remaining stock.
 *  - On your turn, you must play a card of rank `>=` the current pile top (`discardTop`),
 *    OR play a special power card:
 *      • `2`: Wild reset — can be played on anything and resets the pile requirement.
 *      • `10`: Burn — can be played on anything, permanently burns the discard pile,
 *        and grants another turn!
 *  - If you hold no playable card, you must `take` the entire discard pile into your hand!
 *  - While the stock has cards, players replenish their hand back up to 3 cards.
 *  - First player to shed their hand, face-up Palace, and face-down Palace wins!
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

export function canPlayOnPalacePile(card: Card, top: Card | null): boolean {
  if (!top) return true;
  if (card.rank === '2' || card.rank === '10') return true;
  if (top.rank === '2') return true;
  return card.value >= top.value;
}

export const PALACE_META: GameMeta = {
  id: 'palace',
  name: { en: 'Palace', fa: 'قصر (پالاس)' },
  tagline: {
    en: 'Shed your hand, face-up guards, and blind Palace cards!',
    fa: 'کارت‌های دست، کارت‌های رو و کارت‌های مخفی قصر را خالی کن!',
  },
  description: {
    en: 'The beloved 3-tier backpacker shedding game. Use Twos to reset the pile and Tens to burn it completely; if you cannot match or beat the top rank, you must swallow the entire pile!',
    fa: 'بازی محبوب سه‌مرحله‌ای. با کارت ۲ محدودیت رتبه را صفر کنید و با کارت ۱۰ کل دسته وسط را بسوزانید؛ اگر نتوانید کارت مساوی یا بالاتر بازی کنید باید کل کارت‌های وسط را بردارید!',
  },
  rules: {
    en: [
      '2 to 4 players; each player gets 3 face-down Palace cards, 3 face-up Palace cards, and a 3-card hand.',
      'Play a card with rank >= the pile top, or play a 2 (resets pile) or 10 (burns pile and plays again).',
      'If no card in your hand is playable, you must Take the entire discard pile into your hand.',
      'Draw back up to 3 hand cards while the stock lasts; then shed your face-up and face-down Palace cards.',
      'First player to clear all three tiers wins!',
    ],
    fa: [
      '۲ تا ۴ بازیکن؛ هر نفر ۳ کارت مخفی قصر، ۳ کارت رو و ۳ کارت در دست دارد.',
      'کارتی با رتبه مساوی یا بالاتر از کارت رو بازی کنید، یا با ۲ میز را ریست و با ۱۰ میز را بسوزانید.',
      'اگر هیچ کارت مجازی ندارید باید تمام کارت‌های وسط را به دست خود اضافه کنید.',
      'پس از اتمام دسته و کارت‌های دست، نوبت به ۳ کارت رو و سپس ۳ کارت مخفی قصر می‌رسد.',
      'اولین بازیکنی که هر سه لایه کارت‌هایش تمام شود برنده است!',
    ],
  },
  minPlayers: 2,
  maxPlayers: 4,
  teamPlay: false,
  offline: true,
  online: true,
  difficulty: 2,
  accent: '#bc6c25',
  minutes: 8,
  order: 24,
};

export interface PalaceState {
  readonly version: number;
  readonly players: readonly PlayerSpec[];
  readonly phase: 'playing' | 'matchOver';
  readonly turn: number;
  readonly stock: readonly Card[];
  readonly pile: readonly Card[];
  readonly hands: readonly (readonly Card[])[];
  readonly faceUp: readonly (readonly Card[])[];
  readonly faceDown: readonly (readonly Card[])[];
  readonly scores: readonly number[];
  readonly winnerSeat: number | null;
  readonly seed: number | null;
}

export interface PalaceView extends BaseView {
  readonly stockCount: number;
  readonly discardTop: Card | null;
  readonly pileCount: number;
  readonly faceUp: readonly (readonly Card[])[];
  readonly faceDownCounts: readonly number[];
}

function promotePalaceTierIfNeeded(
  seat: number,
  hands: Card[][],
  faceUp: Card[][],
  faceDown: Card[][],
  stock: Card[],
): void {
  if (hands[seat]!.length === 0 && stock.length === 0) {
    if (faceUp[seat]!.length > 0) {
      hands[seat] = sortHand(faceUp[seat]!);
      faceUp[seat] = [];
    } else if (faceDown[seat]!.length > 0) {
      // Promote 1 blind card at a time into hand so player can play it
      hands[seat] = [faceDown[seat]!.shift()!];
    }
  }
}

export const palaceGame: GameDefinition<PalaceState, PalaceView> = {
  meta: PALACE_META,

  create(options: CreateOptions): PalaceState {
    const count = options.players.length;
    if (count < 2 || count > 4) throw new Error('Palace requires 2 to 4 players');
    const deck = buildDeck(options.seed ?? null, options.deck);
    let cursor = 0;
    const faceDown: Card[][] = options.players.map(() => [deck[cursor++]!, deck[cursor++]!, deck[cursor++]!]);
    const faceUp: Card[][] = options.players.map(() => [deck[cursor++]!, deck[cursor++]!, deck[cursor++]!]);
    const hands: Card[][] = options.players.map(() =>
      sortHand([deck[cursor++]!, deck[cursor++]!, deck[cursor++]!]),
    );
    const stock = deck.slice(cursor);
    return {
      version: 1,
      players: options.players,
      phase: 'playing',
      turn: 0,
      stock,
      pile: [],
      hands,
      faceUp,
      faceDown,
      scores: options.players.map(() => 0),
      winnerSeat: null,
      seed: options.seed ?? null,
    };
  },

  legalActions(state: PalaceState, seat: number): readonly GameAction[] {
    if (seat < 0 || seat >= state.players.length || state.phase !== 'playing' || state.turn !== seat) return [];
    const hand = state.hands[seat]!;
    const top = state.pile.length > 0 ? state.pile[state.pile.length - 1]! : null;
    const playable = hand.filter((c) => canPlayOnPalacePile(c, top));
    if (playable.length > 0) {
      return playable.map((c) => ({ type: 'playCard', cardId: c.id }));
    }
    return [{ type: 'take' }];
  },

  act(state: PalaceState, seat: number, action: GameAction): ApplyResult<PalaceState> {
    if (seat < 0 || seat >= state.players.length) return fail('INVALID_SEAT', 'Invalid seat index');
    if (state.phase === 'matchOver') return fail('GAME_OVER', 'The match has already finished');
    if (state.turn !== seat) return fail('NOT_YOUR_TURN', 'It is not your turn');

    const count = state.players.length;
    const top = state.pile.length > 0 ? state.pile[state.pile.length - 1]! : null;

    if (action.type === 'take') {
      if (state.pile.length === 0) return fail('EMPTY_PILE', 'Pile is empty');
      const hands = state.hands.map((h, i) => (i === seat ? sortHand([...h, ...state.pile]) : h.slice()));
      return ok(
        {
          ...state,
          version: state.version + 1,
          pile: [],
          hands,
          turn: (seat + 1) % count,
        },
        [{ type: 'palace.pileTaken', seat }],
      );
    }

    if (action.type !== 'playCard' && action.type !== 'play') {
      return fail('UNKNOWN_ACTION', `Unknown Palace action "${action.type}"`);
    }

    const cardId = String(action.cardId ?? '');
    const hand = state.hands[seat]!;
    if (!hasCard(hand, cardId)) return fail('CARD_NOT_IN_HAND', 'Card is not in your hand');
    const card = hand.find((c) => c.id === cardId)!;
    if (!canPlayOnPalacePile(card, top)) {
      return fail('ILLEGAL_PLAY', 'Card must be >= pile top or be a 2 or 10');
    }

    const hands = state.hands.map((h, i) => (i === seat ? removeCard(h, cardId) : h.slice()));
    const faceUp = state.faceUp.map((h) => h.slice());
    const faceDown = state.faceDown.map((h) => h.slice());
    const stock = state.stock.slice();

    while (hands[seat]!.length < 3 && stock.length > 0) {
      hands[seat]!.push(stock.shift()!);
    }
    hands[seat] = sortHand(hands[seat]!);
    promotePalaceTierIfNeeded(seat, hands, faceUp, faceDown, stock);

    if (hands[seat]!.length === 0 && faceUp[seat]!.length === 0 && faceDown[seat]!.length === 0) {
      const scores = state.players.map((_, idx) => (idx === seat ? 1 : 0));
      return ok(
        {
          ...state,
          version: state.version + 1,
          phase: 'matchOver',
          stock,
          pile: [...state.pile, card],
          hands,
          faceUp,
          faceDown,
          scores,
          winnerSeat: seat,
        },
        [{ type: 'palace.won', seat }],
      );
    }

    const nextPile = [...state.pile, card];
    const top4SameRank =
      nextPile.length >= 4 &&
      nextPile.slice(-4).every((c) => c.rank === card.rank);
    const pairBurnAfterStockEmpty =
      stock.length === 0 &&
      nextPile.length >= 5 &&
      top !== null &&
      top.rank === card.rank;

    // Playing a 10, completing 4-of-a-kind, or matching the top rank on a 5+ pile after stock is empty burns the pile and grants another turn!
    if (card.rank === '10' || top4SameRank || pairBurnAfterStockEmpty) {
      return ok(
        {
          ...state,
          version: state.version + 1,
          stock,
          pile: [],
          hands,
          faceUp,
          faceDown,
          turn: seat,
        },
        [{ type: 'palace.burned', seat, cardId }],
      );
    }

    return ok(
      {
        ...state,
        version: state.version + 1,
        stock,
        pile: nextPile,
        hands,
        faceUp,
        faceDown,
        turn: (seat + 1) % count,
      },
      [{ type: 'palace.cardPlayed', seat, cardId }],
    );
  },

  outcome(state: PalaceState): Outcome | null {
    if (state.phase !== 'matchOver') return null;
    const winner = state.winnerSeat ?? 0;
    const name = state.players[winner]?.name ?? `#${winner + 1}`;
    return {
      winners: [winner],
      byTeam: false,
      scores: state.scores,
      summary: {
        en: `${name} clears all three tiers and wins Palace!`,
        fa: `${name} تمام کارت‌های دست و قصر را خالی کرد و برنده شد!`,
      },
    };
  },

  view(state: PalaceState, seat: number): PalaceView {
    const hand = seat >= 0 && seat < state.players.length ? state.hands[seat] : [];
    const legal = this.legalActions(state, seat);
    const discardTop = state.pile.length > 0 ? state.pile[state.pile.length - 1]! : null;
    const status =
      state.phase === 'matchOver'
        ? this.outcome(state)!.summary
        : {
            en: `Pile: ${discardTop ? discardTop.rank : 'Empty'} (${state.pile.length}) · Stock: ${state.stock.length} · ${state.players[state.turn]?.name ?? ''}'s turn`,
            fa: `کارت رو: ${discardTop ? discardTop.rank : 'خالی'} (${state.pile.length}) · دسته: ${state.stock.length} · نوبت ${state.players[state.turn]?.name ?? ''}`,
          };

    return {
      gameId: 'palace',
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
          en: `Up ${state.faceUp[idx].length} · Blind ${state.faceDown[idx].length}`,
          fa: `رو ${state.faceUp[idx].length} · مخفی ${state.faceDown[idx].length}`,
        },
      })),
      hand,
      legal,
      status,
      outcome: this.outcome(state),
      scores: state.scores,
      canAct: legal.length > 0,
      stockCount: state.stock.length,
      discardTop,
      pileCount: state.pile.length,
      faceUp: state.faceUp,
      faceDownCounts: state.faceDown.map((d) => d.length),
    };
  },

  ai(state: PalaceState, seat: number, difficulty: Difficulty, rng: () => number): GameAction | null {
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
        .sort((a, b) => {
          const pa = a.rank === '10' ? 100 : a.rank === '2' ? 90 : a.value;
          const pb = b.rank === '10' ? 100 : b.rank === '2' ? 90 : b.value;
          return pa - pb;
        });
      return { type: 'playCard', cardId: cards[0]!.id };
    }
    return view.legal[0]!;
  },

  serialize(state: PalaceState): unknown {
    return clone(state);
  },

  deserialize(data: unknown): PalaceState {
    return clone(data as PalaceState);
  },
};
