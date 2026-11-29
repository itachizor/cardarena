/**
 * Old Maid — classic 2–4 player 51-card pairing & blind draw game.
 *
 * Rules:
 *  - 51-card deck (`Q♣` / `c_Q` removed so `Q♠` / `s_Q` has no same-color mate
 *    and is the unpairable Old Maid!).
 *  - All cards are dealt out, and all initial rank pairs in each player's hand
 *    are automatically discarded (leaving at most 1 card per rank, plus the
 *    unpairable `Q♠`).
 *  - On your turn, draw 1 card (`swap` with `slotIndex: 0..targetHand.length-1`)
 *    from the next non-empty player's hand; if the drawn card pairs with a rank
 *    in your hand, both cards are discarded!
 *  - Play continues until only 1 card (`Q♠`) remains; the player left holding
 *    the Old Maid loses, and all other players win!
 */
import type { Card } from '@cardarena/rules-engine';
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

/** Removes all pairs of matching ranks (except `Q♠` which is the unpairable Old Maid if 3 Queens remain). */
export function discardOldMaidPairs(cards: readonly Card[]): {
  readonly remaining: Card[];
  readonly pairsDiscarded: number;
} {
  const byRank = new Map<string, Card[]>();
  for (const c of cards) {
    // Keep s_Q distinct as 'OLD_MAID' so it never pairs!
    const key = c.id === 's_Q' ? 'OLD_MAID' : c.rank;
    const list = byRank.get(key) ?? [];
    list.push(c);
    byRank.set(key, list);
  }
  const remaining: Card[] = [];
  let pairsDiscarded = 0;
  for (const list of byRank.values()) {
    pairsDiscarded += Math.floor(list.length / 2);
    if (list.length % 2 === 1) {
      remaining.push(list[list.length - 1]!);
    }
  }
  return { remaining, pairsDiscarded };
}

export const OLD_MAID_META: GameMeta = {
  id: 'old-maid',
  name: { en: 'Old Maid', fa: 'اُلد مِید (بی‌بی تنها)' },
  tagline: {
    en: 'Pair every rank and avoid being left holding the Queen of Spades!',
    fa: 'تمام کارت‌های هم‌رتبه را جفت کن و مراقب باش بی‌بی پیک در دستت نماند!',
  },
  description: {
    en: 'The timeless 51-card family classic. With one Queen removed, the Queen of Spades (Q♠) has no mate; draw blind from your neighbor’s hand to form pairs and escape before only the Old Maid remains!',
    fa: 'بازی کلاسیک و خاطره انگیز ۵۱ کارتی. با حذف یکی از بی‌بی‌ها، بی‌بی پیک (Q♠) هیچ جفتی ندارد؛ به نوبت از دست نفر کناری کارت بکشید تا جفت بسازید و دست خود را خالی کنید!',
  },
  rules: {
    en: [
      '2 to 4 players; 51-card deck with Q♣ removed so Q♠ is the unpairable Old Maid.',
      'All matching rank pairs in each player’s starting hand are automatically discarded.',
      'On your turn, draw 1 blind card from the next player who still holds cards.',
      'If the drawn card matches a rank in your hand, the pair is immediately discarded.',
      'When only Q♠ remains, the player holding it loses and everyone else wins!',
    ],
    fa: [
      '۲ تا ۴ بازیکن؛ دسته ۵۱ کارتی (با حذف بی‌بی گشنیز) که در آن بی‌بی پیک هیچ جفتی ندارد.',
      'در ابتدای بازی تمام کارت‌های هم‌رتبه هر دست به‌صورت خودکار جفت و خارج می‌شوند.',
      'در نوبت خود یک کارت به انتخاب از دست بازیکن بعدی که هنوز کارت دارد می‌کشید.',
      'اگر کارت کشیده‌شده با یکی از کارت‌های دست شما هم‌رتبه باشد، هر دو خارج می‌شوند.',
      'وقتی فقط بی‌بی پیک باقی بماند، دارنده آن بازنده و سایر بازیکنان برنده می‌شوند!',
    ],
  },
  minPlayers: 2,
  maxPlayers: 4,
  teamPlay: false,
  offline: true,
  online: true,
  difficulty: 1,
  accent: '#9b5de5',
  minutes: 5,
  order: 31,
};

export interface OldMaidState {
  readonly version: number;
  readonly players: readonly PlayerSpec[];
  readonly phase: 'playing' | 'matchOver';
  readonly turn: number;
  readonly hands: readonly (readonly Card[])[];
  readonly scores: readonly number[];
  readonly loserSeat: number | null;
  readonly seed: number | null;
}

export interface OldMaidView extends BaseView {
  readonly targetSeat: number | null;
  readonly targetHandCount: number;
}

function findNextNonEmptySeat(hands: readonly (readonly Card[])[], from: number): number | null {
  const count = hands.length;
  for (let offset = 1; offset < count; offset += 1) {
    const s = (from + offset) % count;
    if (hands[s]!.length > 0) return s;
  }
  return null;
}

export const oldMaidGame: GameDefinition<OldMaidState, OldMaidView> = {
  meta: OLD_MAID_META,

  create(options: CreateOptions): OldMaidState {
    const count = options.players.length;
    if (count < 2 || count > 4) throw new Error('Old Maid requires 2 to 4 players');
    // Remove c_Q and d_Q so h_Q + another rank pair cleanly and s_Q is the lone Old Maid
    const full = buildDeck(options.seed ?? null, options.deck);
    const deck51 = full.filter((c) => c.id !== 'c_Q');
    const rawHands: Card[][] = options.players.map(() => []);
    for (let i = 0; i < deck51.length; i += 1) {
      rawHands[i % count]!.push(deck51[i]!);
    }
    const hands: Card[][] = [];
    const scores: number[] = [];
    for (let s = 0; s < count; s += 1) {
      const { remaining, pairsDiscarded } = discardOldMaidPairs(rawHands[s]!);
      hands.push(remaining);
      scores.push(pairsDiscarded);
    }
    const firstTurn = hands.findIndex((h) => h.length > 0);
    return {
      version: 1,
      players: options.players,
      phase: 'playing',
      turn: firstTurn >= 0 ? firstTurn : 0,
      hands,
      scores,
      loserSeat: null,
      seed: options.seed ?? null,
    };
  },

  legalActions(state: OldMaidState, seat: number): readonly GameAction[] {
    if (seat < 0 || seat >= state.players.length || state.phase !== 'playing' || state.turn !== seat) return [];
    const target = findNextNonEmptySeat(state.hands, seat);
    if (target === null) return [];
    const targetLen = state.hands[target]!.length;
    return Array.from({ length: targetLen }, (_, idx) => ({
      type: 'swap',
      slotIndex: idx,
    }));
  },

  act(state: OldMaidState, seat: number, action: GameAction): ApplyResult<OldMaidState> {
    if (seat < 0 || seat >= state.players.length) return fail('INVALID_SEAT', 'Invalid seat index');
    if (state.phase === 'matchOver') return fail('GAME_OVER', 'The match has already finished');
    if (state.turn !== seat) return fail('NOT_YOUR_TURN', 'It is not your turn');
    if (action.type !== 'swap') return fail('UNKNOWN_ACTION', `Unknown Old Maid action "${action.type}"`);

    const target = findNextNonEmptySeat(state.hands, seat);
    if (target === null) return fail('NO_TARGET', 'No opponent holds cards');
    const slot = Number(action.slotIndex ?? 0);
    if (!Number.isInteger(slot) || slot < 0 || slot >= state.hands[target]!.length) {
      return fail('INVALID_SLOT', 'Invalid card slot index');
    }

    const drawn = state.hands[target]![slot]!;
    const hands = state.hands.map((h) => h.slice());
    hands[target]!.splice(slot, 1);
    const { remaining, pairsDiscarded } = discardOldMaidPairs([...hands[seat]!, drawn]);
    hands[seat] = remaining;

    const scores = state.scores.map((sc, idx) => (idx === seat ? sc + pairsDiscarded : sc));
    const totalCardsRemaining = hands.reduce((acc, h) => acc + h.length, 0);

    if (totalCardsRemaining <= 1) {
      const loser = hands.findIndex((h) => h.length > 0);
      return ok(
        {
          ...state,
          version: state.version + 1,
          phase: 'matchOver',
          hands,
          scores,
          loserSeat: loser >= 0 ? loser : seat,
        },
        [{ type: 'oldMaid.ended', loser }],
      );
    }

    let nextTurn = target;
    if (hands[nextTurn]!.length === 0) {
      nextTurn = findNextNonEmptySeat(hands, nextTurn) ?? seat;
    }

    return ok(
      {
        ...state,
        version: state.version + 1,
        hands,
        scores,
        turn: nextTurn,
      },
      [{ type: 'oldMaid.drew', seat, from: target, paired: pairsDiscarded > 0 }],
    );
  },

  outcome(state: OldMaidState): Outcome | null {
    if (state.phase !== 'matchOver') return null;
    const loser = state.loserSeat ?? 0;
    const winners = state.players.map((_, idx) => idx).filter((idx) => idx !== loser);
    const loserName = state.players[loser]?.name ?? `#${loser + 1}`;
    return {
      winners: winners.length > 0 ? winners : [0],
      byTeam: false,
      scores: state.scores,
      summary: {
        en: `${loserName} is left holding the Old Maid (Q♠)!`,
        fa: `بی‌بی پیک (Q♠) در دست ${loserName} ماند!`,
      },
    };
  },

  view(state: OldMaidState, seat: number): OldMaidView {
    const hand = seat >= 0 && seat < state.players.length ? state.hands[seat] : [];
    const legal = this.legalActions(state, seat);
    const targetSeat = findNextNonEmptySeat(state.hands, state.turn);
    const status =
      state.phase === 'matchOver'
        ? this.outcome(state)!.summary
        : {
            en: `${state.players[state.turn]?.name ?? ''} draws a blind card from ${targetSeat !== null ? state.players[targetSeat]?.name ?? '' : ''}`,
            fa: `${state.players[state.turn]?.name ?? ''} یک کارت از دست ${targetSeat !== null ? state.players[targetSeat]?.name ?? '' : ''} می‌کشد`,
          };

    return {
      gameId: 'old-maid',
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
          en: `${state.hands[idx].length} cards · ${state.scores[idx]} pairs`,
          fa: `${state.hands[idx].length} کارت · ${state.scores[idx]} جفت`,
        },
      })),
      hand,
      legal,
      status,
      outcome: this.outcome(state),
      scores: state.scores,
      canAct: legal.length > 0,
      targetSeat,
      targetHandCount: targetSeat !== null ? state.hands[targetSeat]!.length : 0,
    };
  },

  ai(state: OldMaidState, seat: number, _difficulty: Difficulty, rng: () => number): GameAction | null {
    const view = this.view(state, seat);
    if (view.legal.length === 0) return null;
    return view.legal[Math.floor(rng() * view.legal.length)]!;
  },

  serialize(state: OldMaidState): unknown {
    return clone(state);
  },

  deserialize(data: unknown): OldMaidState {
    return clone(data as OldMaidState);
  },
};
