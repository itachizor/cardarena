/**
 * Durak (Дурак) — classic 36-card (`6..A`) Russian attack-and-defense shedding game.
 *
 * Rules:
 *  - 36-card deck (`6, 7, 8, 9, 10, J, Q, K, A` in all 4 suits).
 *  - Each player is dealt 6 cards; the bottom card of the talon is turned
 *    face-up to establish the trump suit (`trumpSuit`).
 *  - Attack & Defense Bouts:
 *      • The attacker (`attacker`) leads an attack card (`playCard`).
 *      • The defender (`defender`, next active player clockwise) must either:
 *          1. Beat the attack card (`playCard`) with a higher card of the SAME
 *             suit or ANY trump card (if the attack card is itself a trump,
 *             only a higher trump beats it), OR
 *          2. Take all cards in the current bout into their hand (`take`),
 *             forfeiting their turn to attack!
 *      • After the defender beats an attack card, the attacker may either throw
 *        in another card matching any rank already present in the bout (up to
 *        6 attacks or the defender's remaining hand count) OR `pass` ("Bitó" —
 *        discarding the bout and advancing the attack to the defender!).
 *  - After every bout, players with fewer than 6 cards replenish from the talon
 *    (attacker first, defender last).
 *  - Once the talon is empty, players shed their remaining cards; the first
 *    player to empty their hand wins!
 */
import type { Card, Suit } from '@cardarena/rules-engine';
import { suitSymbol } from '@cardarena/rules-engine';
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

const DURAK_RANKS = new Set(['6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A']);

export function canBeatDurakCard(attack: Card, defense: Card, trump: Suit): boolean {
  if (defense.suit === attack.suit) {
    return defense.value > attack.value;
  }
  return defense.suit === trump && attack.suit !== trump;
}

export const DURAK_META: GameMeta = {
  id: 'durak',
  name: { en: 'Durak', fa: 'دوراک' },
  tagline: {
    en: 'Attack, defend with trumps, and never be left holding the deck!',
    fa: 'حمله کن، با حکم دفاع کن و آخرین نفری نباش که کارت در دست دارد!',
  },
  description: {
    en: 'Russia’s iconic 36-card attack-and-defense shedding game (6 through Ace). Beat every attack with a higher card of the same suit or a trump, or swallow the entire bout into your hand!',
    fa: 'محبوب‌ترین بازی ورق ۳۶ کارتی روسیه (۶ تا آس). در هر نبرد، مهاجم کارت می‌اندازد و مدافع باید با کارت بالاتر هم‌خال یا حکم دفاع کند وگرنه تمام کارت‌های زمین را برمی‌دارد!',
  },
  rules: {
    en: [
      '36-card deck (6 through Ace), 2 to 4 players, 6 cards dealt to each player.',
      'The bottom card of the talon is turned face-up to set the trump suit.',
      'Attacker leads a card; Defender must beat it with a higher same-suit card or a trump, or Take all bout cards.',
      'If beaten, Attacker may add another card matching any rank in the bout or Pass (Bitó) to end the bout.',
      'Players draw back up to 6 cards after each bout. Once the talon is empty, first player to empty their hand wins!',
    ],
    fa: [
      'دسته ۳۶ کارتی (۶ تا آس)، ۲ تا ۴ بازیکن، هر نفر ۶ کارت اولیه.',
      'کارت زیرین دسته رو می‌شود و خال حکم را مشخص می‌کند.',
      'مهاجم کارت بازی می‌کند؛ مدافع باید با کارت بالاتر هم‌خال یا حکم آن را بزند، یا کل کارت‌های زمین را بردارد.',
      'پس از دفاع موفق، مهاجم می‌تواند کارت هم‌رتبه دیگری اضافه کند یا پاس دهد تا نوبت حمله به مدافع برسد.',
      'پس از هر نبرد بازیکنان تا سقف ۶ کارت از دسته می‌کشند. پس از اتمام دسته، اولین نفر که دستش خالی شود برنده است.',
    ],
  },
  minPlayers: 2,
  maxPlayers: 4,
  teamPlay: false,
  offline: true,
  online: true,
  difficulty: 2,
  accent: '#9e2a2b',
  minutes: 8,
  order: 21,
};

export interface DurakBoutPair {
  readonly attack: Card;
  readonly defense: Card | null;
}

export interface DurakState {
  readonly version: number;
  readonly players: readonly PlayerSpec[];
  readonly phase: 'playing' | 'matchOver';
  readonly trumpSuit: Suit;
  readonly trumpCard: Card;
  readonly attacker: number;
  readonly defender: number;
  readonly turn: number;
  readonly talon: readonly Card[];
  readonly hands: readonly (readonly Card[])[];
  readonly bout: readonly DurakBoutPair[];
  readonly scores: readonly number[];
  readonly winnerSeat: number | null;
  readonly seed: number | null;
}

export interface DurakView extends BaseView {
  readonly trumpSuit: Suit;
  readonly trumpCard: Card;
  readonly attacker: number;
  readonly defender: number;
  readonly talonCount: number;
  readonly bout: readonly DurakBoutPair[];
}

function replenishHands(
  hands: Card[][],
  talon: Card[],
  attacker: number,
  defender: number,
  count: number,
): void {
  const order: number[] = [attacker];
  for (let offset = 1; offset < count; offset += 1) {
    const s = (attacker + offset) % count;
    if (s !== defender) order.push(s);
  }
  order.push(defender);

  for (const seat of order) {
    while (hands[seat]!.length < 6 && talon.length > 0) {
      hands[seat]!.push(talon.shift()!);
    }
    hands[seat] = sortHand(hands[seat]!);
  }
}

export const durakGame: GameDefinition<DurakState, DurakView> = {
  meta: DURAK_META,

  create(options: CreateOptions): DurakState {
    const count = options.players.length;
    if (count < 2 || count > 4) throw new Error('Durak requires 2 to 4 players');
    const full = buildDeck(options.seed ?? null, options.deck);
    const deck36 = full.filter((c) => DURAK_RANKS.has(c.rank));
    const hands: Card[][] = options.players.map(() => []);
    let cursor = 0;
    for (let r = 0; r < 6; r += 1) {
      for (let s = 0; s < count; s += 1) {
        hands[s]!.push(deck36[cursor++]!);
      }
    }
    const talon = deck36.slice(cursor);
    const trumpCard = talon[talon.length - 1]!;
    return {
      version: 1,
      players: options.players,
      phase: 'playing',
      trumpSuit: trumpCard.suit,
      trumpCard,
      attacker: 0,
      defender: 1,
      turn: 0,
      talon,
      hands: hands.map((h) => sortHand(h)),
      bout: [],
      scores: options.players.map(() => 0),
      winnerSeat: null,
      seed: options.seed ?? null,
    };
  },

  legalActions(state: DurakState, seat: number): readonly GameAction[] {
    if (seat < 0 || seat >= state.players.length || state.phase !== 'playing' || state.turn !== seat) return [];
    const hand = state.hands[seat]!;
    const pendingPair = state.bout.find((p) => p.defense === null);

    // Defender's turn to respond to an undefended attack card
    if (seat === state.defender && pendingPair) {
      const actions: GameAction[] = [{ type: 'take' }];
      for (const c of hand) {
        if (canBeatDurakCard(pendingPair.attack, c, state.trumpSuit)) {
          actions.push({ type: 'playCard', cardId: c.id });
        }
      }
      return actions;
    }

    // Attacker's turn
    if (seat === state.attacker && !pendingPair) {
      if (state.bout.length === 0) {
        return hand.map((c) => ({ type: 'playCard', cardId: c.id }));
      }
      const actions: GameAction[] = [{ type: 'pass' }];
      if (state.bout.length < 6 && state.hands[state.defender]!.length > 0) {
        const ranksInBout = new Set<string>();
        for (const p of state.bout) {
          ranksInBout.add(p.attack.rank);
          if (p.defense) ranksInBout.add(p.defense.rank);
        }
        for (const c of hand) {
          if (ranksInBout.has(c.rank)) {
            actions.push({ type: 'playCard', cardId: c.id });
          }
        }
      }
      return actions;
    }

    return [];
  },

  act(state: DurakState, seat: number, action: GameAction): ApplyResult<DurakState> {
    if (seat < 0 || seat >= state.players.length) return fail('INVALID_SEAT', 'Invalid seat index');
    if (state.phase === 'matchOver') return fail('GAME_OVER', 'The match has already finished');
    if (state.turn !== seat) return fail('NOT_YOUR_TURN', 'It is not your turn');

    const count = state.players.length;
    const pendingPair = state.bout.find((p) => p.defense === null);

    // Defender takes all bout cards
    if (action.type === 'take') {
      if (seat !== state.defender || !pendingPair) {
        return fail('ILLEGAL_ACTION', 'Only the defender facing an attack can take the bout');
      }
      const boutCards: Card[] = [];
      for (const p of state.bout) {
        boutCards.push(p.attack);
        if (p.defense) boutCards.push(p.defense);
      }
      const hands = state.hands.map((h, i) => (i === seat ? [...h, ...boutCards] : h.slice()));
      const talon = state.talon.slice();
      replenishHands(hands, talon, state.attacker, state.defender, count);

      const emptySeat = talon.length === 0 ? hands.findIndex((h) => h.length === 0) : -1;
      if (emptySeat >= 0) {
        const scores = state.players.map((_, idx) => (idx === emptySeat ? 1 : 0));
        return ok(
          {
            ...state,
            version: state.version + 1,
            phase: 'matchOver',
            talon,
            hands,
            bout: [],
            scores,
            winnerSeat: emptySeat,
          },
          [{ type: 'durak.matchWon', winner: emptySeat }],
        );
      }

      const nextAttacker = (state.defender + 1) % count;
      const nextDefender = (nextAttacker + 1) % count;
      return ok(
        {
          ...state,
          version: state.version + 1,
          talon,
          hands,
          bout: [],
          attacker: nextAttacker,
          defender: nextDefender,
          turn: nextAttacker,
        },
        [{ type: 'durak.boutTaken', defender: seat }],
      );
    }

    // Attacker passes (Bitó — bout discarded, defender becomes next attacker)
    if (action.type === 'pass') {
      if (seat !== state.attacker || state.bout.length === 0 || pendingPair) {
        return fail('ILLEGAL_ACTION', 'Cannot pass before starting a bout or while an attack is undefended');
      }
      const hands = state.hands.map((h) => h.slice());
      const talon = state.talon.slice();
      replenishHands(hands, talon, state.attacker, state.defender, count);

      const emptySeat = talon.length === 0 ? hands.findIndex((h) => h.length === 0) : -1;
      if (emptySeat >= 0) {
        const scores = state.players.map((_, idx) => (idx === emptySeat ? 1 : 0));
        return ok(
          {
            ...state,
            version: state.version + 1,
            phase: 'matchOver',
            talon,
            hands,
            bout: [],
            scores,
            winnerSeat: emptySeat,
          },
          [{ type: 'durak.matchWon', winner: emptySeat }],
        );
      }

      const nextAttacker = state.defender;
      const nextDefender = (nextAttacker + 1) % count;
      return ok(
        {
          ...state,
          version: state.version + 1,
          talon,
          hands,
          bout: [],
          attacker: nextAttacker,
          defender: nextDefender,
          turn: nextAttacker,
        },
        [{ type: 'durak.boutCleared', nextAttacker }],
      );
    }

    if (action.type !== 'playCard' && action.type !== 'play') {
      return fail('UNKNOWN_ACTION', `Unknown Durak action "${action.type}"`);
    }

    const cardId = String(action.cardId ?? '');
    const hand = state.hands[seat]!;
    if (!hasCard(hand, cardId)) return fail('CARD_NOT_IN_HAND', 'Card is not in your hand');
    const legal = this.legalActions(state, seat);
    if (!legal.some((a) => a.cardId === cardId)) {
      return fail('ILLEGAL_PLAY', 'Card cannot be legally played in this Durak bout');
    }

    const card = hand.find((c) => c.id === cardId)!;
    const hands = state.hands.map((h, i) => (i === seat ? removeCard(h, cardId) : h.slice()));
    const nextBout =
      seat === state.attacker
        ? [...state.bout, { attack: card, defense: null }]
        : state.bout.map((p) => (p.defense === null ? { ...p, defense: card } : p));

    // Check immediate victory if talon is empty and active player just emptied their hand
    if (state.talon.length === 0 && hands[seat]!.length === 0) {
      const scores = state.players.map((_, idx) => (idx === seat ? 1 : 0));
      return ok(
        {
          ...state,
          version: state.version + 1,
          phase: 'matchOver',
          hands,
          bout: nextBout,
          scores,
          winnerSeat: seat,
        },
        [{ type: 'durak.matchWon', winner: seat }],
      );
    }

    if (seat === state.attacker) {
      return ok(
        {
          ...state,
          version: state.version + 1,
          hands,
          bout: nextBout,
          turn: state.defender,
        },
        [{ type: 'durak.attacked', seat, cardId }],
      );
    }

    // Defender beat the pending attack
    return ok(
      {
        ...state,
        version: state.version + 1,
        hands,
        bout: nextBout,
        turn: state.attacker,
      },
      [{ type: 'durak.defended', seat, cardId }],
    );
  },

  outcome(state: DurakState): Outcome | null {
    if (state.phase !== 'matchOver') return null;
    const winner = state.winnerSeat ?? 0;
    const name = state.players[winner]?.name ?? `#${winner + 1}`;
    return {
      winners: [winner],
      byTeam: false,
      scores: state.scores,
      summary: {
        en: `${name} sheds all cards and wins Durak!`,
        fa: `${name} تمام کارت‌های خود را خالی کرد و برنده دوراک شد!`,
      },
    };
  },

  view(state: DurakState, seat: number): DurakView {
    const hand = seat >= 0 && seat < state.players.length ? state.hands[seat] : [];
    const legal = this.legalActions(state, seat);
    const sym = suitSymbol(state.trumpSuit);
    const status =
      state.phase === 'matchOver'
        ? this.outcome(state)!.summary
        : {
            en: `Trump ${sym} · Talon ${state.talon.length} · Attacker: ${state.players[state.attacker]?.name ?? ''} → Defender: ${state.players[state.defender]?.name ?? ''}`,
            fa: `حکم ${sym} · دسته ${state.talon.length} · مهاجم: ${state.players[state.attacker]?.name ?? ''} ← مدافع: ${state.players[state.defender]?.name ?? ''}`,
          };

    return {
      gameId: 'durak',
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
          en: idx === state.attacker ? 'Attacker' : idx === state.defender ? 'Defender' : 'Waiting',
          fa: idx === state.attacker ? 'مهاجم' : idx === state.defender ? 'مدافع' : 'منتظر',
        },
      })),
      hand,
      legal,
      status,
      outcome: this.outcome(state),
      scores: state.scores,
      canAct: legal.length > 0,
      trumpSuit: state.trumpSuit,
      trumpCard: state.trumpCard,
      attacker: state.attacker,
      defender: state.defender,
      talonCount: state.talon.length,
      bout: state.bout,
    };
  },

  ai(state: DurakState, seat: number, difficulty: Difficulty, rng: () => number): GameAction | null {
    const view = this.view(state, seat);
    if (view.legal.length === 0) return null;
    if (difficulty === 'easy') {
      return view.legal[Math.floor(rng() * view.legal.length)]!;
    }
    const cardActions = view.legal.filter((a) => a.type === 'playCard');
    if (cardActions.length > 0) {
      // Prefer lowest non-trump card first, then lowest trump
      const legalIds = new Set(cardActions.map((a) => String(a.cardId)));
      const cards = view.hand
        .filter((c) => legalIds.has(c.id))
        .sort(
          (a, b) =>
            (a.suit === view.trumpSuit ? 100 : 0) +
            a.value -
            ((b.suit === view.trumpSuit ? 100 : 0) + b.value),
        );
      if (cards.length > 0) {
        return { type: 'playCard', cardId: cards[0]!.id };
      }
    }
    return view.legal[0]!;
  },

  serialize(state: DurakState): unknown {
    return clone(state);
  },

  deserialize(data: unknown): DurakState {
    return clone(data as DurakState);
  },
};
