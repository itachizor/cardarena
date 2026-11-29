/**
 * Casino War — 2-player high-card battle with "Go to War" tie-breakers.
 *
 * Rules:
 *  - 52-card deck split evenly into two 26-card hands (`hands[0]`, `hands[1]`).
 *  - Each bout: Seat 0 flips their top card (`playCard`), then Seat 1 flips
 *    their top card (`playCard`).
 *  - Higher card (`A > K > Q > J > 10..2`) wins all cards in the pot!
 *  - Tie ("Go to War"): if both cards have the SAME rank, each player automatically
 *    adds up to 3 face-down cards to the war pot and plays the next face-up
 *    card to break the tie!
 *  - Once the initial 26-card stacks are played through, the player who captured
 *    the most cards wins!
 */
import type { Card } from '@cardarena/rules-engine';
import { buildDeck, clone, hasCard, removeCard } from '../../shared/cards.js';
import type {
  ApplyResult,
  BaseView,
  CreateOptions,
  GameAction,
  GameDefinition,
  GameMeta,
  Outcome,
  PlayerSpec,
} from '../../shared/types.js';
import { fail, ok } from '../../shared/types.js';

export const WAR_META: GameMeta = {
  id: 'war',
  name: { en: 'Casino War', fa: 'جنگ ورق (وار)' },
  tagline: {
    en: 'Flip high cards head-to-head and Go to War on ties!',
    fa: 'نبرد مستقیم کارت‌های بالا؛ در صورت مساوی شدن، وارد «جنگ» تمام‌عیار شو!',
  },
  description: {
    en: 'The fast-paced head-to-head battle of ranks. Each player flips a card into the arena; the higher rank captures the pot, and equal ranks trigger a high-stakes War with three face-down spoils!',
    fa: 'سریع‌ترین نبرد رو در روی کارت‌ها. هر بازیکن یک کارت رو می‌کند؛ رتبه بالاتر کارت‌ها را می‌برد و در صورت تساوی رتبه، هر دو بازیکن ۳ کارت به پشت گذاشته و وارد «جنگ» می‌شوند!',
  },
  rules: {
    en: [
      '2 players; the 52-card deck is split evenly (26 cards per player).',
      'Rank order from highest to lowest: A > K > Q > J > 10 > 9 > 8 > 7 > 6 > 5 > 4 > 3 > 2.',
      'Each bout, both players play a card face-up; the higher rank wins both cards.',
      'If both cards have the same rank, War is declared: up to 3 cards from each stack enter the pot and the next battle decides the entire pot!',
      'When all cards have been battled, the player with the most captured cards wins!',
    ],
    fa: [
      '۲ بازیکن؛ دسته ۵۲ کارتی به طور مساوی (۲۶ کارت برای هر نفر) تقسیم می‌شود.',
      'ترتیب قدرت کارت‌ها: آس > شاه > بی‌بی > سرباز > ۱۰ تا ۲.',
      'در هر نبرد هر دو بازیکن یک کارت بازی می‌کنند و کارت بالاتر برنده می‌شود.',
      'اگر دو کارت هم‌رتبه باشند «جنگ» اعلام می‌شود: ۳ کارت دیگر وسط گذاشته شده و نبرد بعدی برنده کل غنیمت را تعیین می‌کند!',
      'در پایان، بازیکنی که بیشترین کارت را شکار کرده برنده است!',
    ],
  },
  minPlayers: 2,
  maxPlayers: 2,
  teamPlay: false,
  offline: true,
  online: true,
  difficulty: 1,
  accent: '#d90429',
  minutes: 4,
  order: 32,
};

export interface WarPlay {
  readonly seat: number;
  readonly card: Card;
}

export interface WarState {
  readonly version: number;
  readonly players: readonly PlayerSpec[];
  readonly phase: 'playing' | 'matchOver';
  readonly turn: number;
  readonly hands: readonly [readonly Card[], readonly Card[]];
  readonly trick: readonly WarPlay[];
  readonly warPot: readonly Card[];
  readonly lastTrick: { readonly plays: readonly WarPlay[]; readonly winner: number } | null;
  readonly scores: readonly [number, number];
  readonly seed: number | null;
}

export interface WarView extends BaseView {
  readonly trick: readonly WarPlay[];
  readonly warPotCount: number;
  readonly lastTrick: { readonly plays: readonly WarPlay[]; readonly winner: number } | null;
}

export const warGame: GameDefinition<WarState, WarView> = {
  meta: WAR_META,

  create(options: CreateOptions): WarState {
    if (options.players.length !== 2) throw new Error('Casino War requires 2 players');
    const deck = buildDeck(options.seed ?? null, options.deck);
    return {
      version: 1,
      players: options.players,
      phase: 'playing',
      turn: 0,
      hands: [deck.slice(0, 26), deck.slice(26, 52)],
      trick: [],
      warPot: [],
      lastTrick: null,
      scores: [0, 0],
      seed: options.seed ?? null,
    };
  },

  legalActions(state: WarState, seat: number): readonly GameAction[] {
    if (seat < 0 || seat >= 2 || state.phase !== 'playing' || state.turn !== seat) return [];
    const top = state.hands[seat][0];
    return top ? [{ type: 'playCard', cardId: top.id }] : [];
  },

  act(state: WarState, seat: number, action: GameAction): ApplyResult<WarState> {
    if (seat < 0 || seat >= 2) return fail('INVALID_SEAT', 'Invalid seat index');
    if (state.phase === 'matchOver') return fail('GAME_OVER', 'The match has already finished');
    if (state.turn !== seat) return fail('NOT_YOUR_TURN', 'It is not your turn');
    if (action.type !== 'playCard' && action.type !== 'play') {
      return fail('UNKNOWN_ACTION', `Unknown War action "${action.type}"`);
    }

    const cardId = String(action.cardId ?? '');
    const hand = state.hands[seat];
    if (!hasCard(hand, cardId)) return fail('CARD_NOT_IN_HAND', 'Card is not in your hand');
    const card = hand.find((c) => c.id === cardId)!;

    const hands: [Card[], Card[]] = [
      seat === 0 ? removeCard(state.hands[0], cardId) : state.hands[0].slice(),
      seat === 1 ? removeCard(state.hands[1], cardId) : state.hands[1].slice(),
    ];
    const trick = [...state.trick, { seat, card }];

    if (trick.length < 2) {
      return ok(
        {
          ...state,
          version: state.version + 1,
          hands,
          trick,
          turn: 1 - seat,
        },
        [{ type: 'war.flipped', seat, cardId }],
      );
    }

    const c0 = trick[0]!.card;
    const c1 = trick[1]!.card;
    const warPot = [...state.warPot, c0, c1];

    if (c0.value === c1.value && hands[0].length > 0 && hands[1].length > 0) {
      // Tie -> Go to War! Burn up to 3 cards from each player (leaving at least 1 to battle)
      const burnCount = Math.min(3, hands[0].length - 1, hands[1].length - 1);
      for (let b = 0; b < burnCount; b += 1) {
        warPot.push(hands[0].shift()!, hands[1].shift()!);
      }
      return ok(
        {
          ...state,
          version: state.version + 1,
          hands,
          trick: [],
          warPot,
          turn: 0,
        },
        [{ type: 'war.declared', potSize: warPot.length }],
      );
    }

    const winner = c0.value >= c1.value ? trick[0]!.seat : trick[1]!.seat;
    const scores: [number, number] = [state.scores[0], state.scores[1]];
    scores[winner] += warPot.length;

    const matchOver = hands[0].length === 0 || hands[1].length === 0;
    return ok(
      {
        ...state,
        version: state.version + 1,
        phase: matchOver ? 'matchOver' : 'playing',
        hands,
        trick: [],
        warPot: [],
        lastTrick: { plays: trick, winner },
        scores,
        turn: 0,
      },
      [{ type: 'war.boutWon', winner, scores }],
    );
  },

  outcome(state: WarState): Outcome | null {
    if (state.phase !== 'matchOver') return null;
    const maxScore = Math.max(...state.scores);
    const winners = state.scores
      .map((s, idx) => (s === maxScore ? idx : -1))
      .filter((idx) => idx >= 0);
    const names = winners.map((w) => state.players[w]?.name ?? `#${w + 1}`).join(', ');
    return {
      winners,
      byTeam: false,
      scores: state.scores,
      summary: {
        en: `${names} wins Casino War (${state.scores[0]}–${state.scores[1]} cards)!`,
        fa: `${names} با امتیاز ${state.scores[0]}–${state.scores[1]} برنده جنگ ورق شد!`,
      },
    };
  },

  view(state: WarState, seat: number): WarView {
    // Expose only the top playable card of the viewer's war deck in `hand`
    const fullHand = seat >= 0 && seat < 2 ? state.hands[seat] : [];
    const hand = fullHand.length > 0 ? [fullHand[0]!] : [];
    const legal = this.legalActions(state, seat);
    const status =
      state.phase === 'matchOver'
        ? this.outcome(state)!.summary
        : state.warPot.length > 0
          ? {
              en: `WAR! ${state.warPot.length} cards at stake · ${state.players[state.turn]?.name ?? ''} flips next!`,
              fa: `جنگ! ${state.warPot.length} کارت وسط است · نوبت ${state.players[state.turn]?.name ?? ''}!`,
            }
          : {
              en: `Captured: ${state.scores[0]}–${state.scores[1]} · Deck left: ${state.hands[0].length} · ${state.players[state.turn]?.name ?? ''} to flip`,
              fa: `کارت‌های برده: ${state.scores[0]}–${state.scores[1]} · باقی‌مانده: ${state.hands[0].length} · نوبت ${state.players[state.turn]?.name ?? ''}`,
            };

    return {
      gameId: 'war',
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
          en: `${state.scores[idx]} won · ${state.hands[idx].length} left`,
          fa: `${state.scores[idx]} برده · ${state.hands[idx].length} مانده`,
        },
      })),
      hand,
      legal,
      status,
      outcome: this.outcome(state),
      scores: state.scores,
      canAct: legal.length > 0,
      trick: state.trick,
      warPotCount: state.warPot.length,
      lastTrick: state.lastTrick,
    };
  },

  ai(state: WarState, seat: number): GameAction | null {
    const view = this.view(state, seat);
    return view.legal[0] ?? null;
  },

  serialize(state: WarState): unknown {
    return clone(state);
  },

  deserialize(data: unknown): WarState {
    return clone(data as WarState);
  },
};
