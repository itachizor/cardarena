/**
 * Slapjack — real-time & turn-driven reaction card game for 2–4 players.
 *
 * Rules & Gameplay:
 *  - Standard 52-card deck dealt evenly face-down among all players.
 *  - Players flip their top card (`flip`) one at a time into the central pile.
 *  - Whenever a Jack (`J♠, J♥, J♦, J♣`) is on top of the central pile, a valid
 *    slap opportunity is open (`slapWindowOpen === true`).
 *  - Any non-eliminated player may execute `slap` at any time once the central
 *    pile is non-empty (regardless of whose turn it is to flip):
 *    - **Valid Slap (`centerTop.rank === 'J'`)**: The first eligible player to
 *      slap wins the entire central pile (appended to the bottom of their draw
 *      pile), increments `slapsWon`, and leads the next flip.
 *    - **Incorrect Slap (`centerTop.rank !== 'J'`)**: Documented penalty — the
 *      player who slapped falsely forfeits 1 penalty card from the top of their
 *      draw pile to the bottom of the central pile, increments `penalties[seat]`,
 *      and cannot slap the same `pileVersion` again.
 *  - **Empty Hands & Elimination**:
 *    - A player who flips their final card stays alive for one final Jack
 *      opportunity (`awaitingSlapIn`). If a Jack is slapped by another player
 *      first, or if the 0-card player makes a false slap, that player is
 *      eliminated (`eliminated[seat] = true`).
 *  - **Server-Authoritative Resolution**:
 *    - Online slap races are serialized by the authoritative server using
 *      `pileVersion` and `lastSlapWinner`; duplicate or late slaps after the
 *      central pile has been collected are deterministically rejected.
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
  LocalizedText,
  Outcome,
  PlayerSpec,
  SeatView,
} from '../../shared/types.js';
import { fail, ok } from '../../shared/types.js';

export interface SlapjackState {
  readonly version: number;
  readonly phase: 'playing' | 'matchOver';
  readonly players: readonly PlayerSpec[];
  readonly turn: number | null;
  readonly hands: readonly (readonly Card[])[];
  readonly piles: readonly (readonly Card[])[];
  readonly centerPile: readonly Card[];
  readonly pileVersion: number;
  readonly slapWindowOpen: boolean;
  readonly falseSlappedBy: readonly number[];
  readonly eliminated: readonly boolean[];
  readonly slapsWon: readonly number[];
  readonly penalties: readonly number[];
  readonly turnsPlayed: number;
  readonly maxTurns: number;
  readonly lastEventText: LocalizedText | null;
  readonly seed: number | null;
}

export interface SlapjackView extends BaseView {
  readonly centerCount: number;
  readonly centerTop: Card | null;
  readonly pileVersion: number;
  readonly slapWindowOpen: boolean;
  readonly eliminated: readonly boolean[];
  readonly slapsWon: readonly number[];
  readonly penalties: readonly number[];
  readonly personalPileCounts: readonly number[];
}

function nextFlipper(
  from: number,
  piles: readonly (readonly Card[])[],
  eliminated: readonly boolean[],
): number | null {
  const n = piles.length;
  for (let offset = 1; offset <= n; offset += 1) {
    const s = (from + offset) % n;
    if (!eliminated[s] && piles[s]!.length > 0) return s;
  }
  return null;
}

function nextNonEliminated(from: number, eliminated: readonly boolean[]): number | null {
  const n = eliminated.length;
  for (let offset = 1; offset <= n; offset += 1) {
    const s = (from + offset) % n;
    if (!eliminated[s]) return s;
  }
  return null;
}

const meta: GameMeta = {
  id: 'slapjack',
  name: { en: 'Slapjack', fa: 'اسلپ‌جک (سربازکوب)' },
  tagline: {
    en: 'Fast-reaction central pile, instant Jack slaps, false-slap penalties & server tie-breaks.',
    fa: 'واکنش سریع روی دسته وسط، ضربه روی سرباز، جریمه ضربه اشتباه و داوری دقیق سرور.',
  },
  description: {
    en: 'Flip cards into the center pile and watch for a Jack! The first eligible player to slap a Jack claims the entire center stack, while a false slap on a non-Jack costs a penalty card.',
    fa: 'کارت‌ها را یکی‌یکی در وسط رو کنید و منتظر سرباز باشید! اولین بازیکنی که روی سرباز ضربه بزند کل کارت‌های وسط را می‌برد، اما ضربه اشتباه ۱ کارت جریمه دارد.',
  },
  rules: {
    en: [
      'The 52-card deck is dealt evenly into face-down personal draw piles.',
      'Players take turns flipping their top card face-up onto the central pile.',
      'When a Jack appears on top of the central pile, any non-eliminated player may Slap to win the entire central pile!',
      'False Slap Penalty: Slapping when the top card is NOT a Jack costs 1 card from your draw pile (placed at the bottom of the center pile) and 1 penalty point.',
      'A player with 0 cards gets one final chance to slap the next Jack; if someone else slaps it first or they false-slap, they are eliminated.',
    ],
    fa: [
      'دسته ۵۲ کارتی به طور مساوی و به پشت بین بازیکنان تقسیم می‌شود.',
      'بازیکنان به نوبت کارت رویی دسته خود را در وسط میز رو می‌کنند.',
      'به محض ظاهر شدن سرباز (J) روی دسته وسط، هر بازیکن فعال می‌تواند با ضربه (Slap) کل کارت‌های وسط را ببرد!',
      'جریمه ضربه اشتباه: ضربه زدن وقتی کارت رویی سرباز نیست، ۱ کارت از دسته شما کم کرده و به زیر دسته وسط می‌فرستد.',
      'بازیکنی که کارتش تمام شده تا ظاهر شدن سرباز بعدی یک شانس نهایی دارد؛ اگر حریف زودتر ضربه بزند یا او اشتباه بزند، حذف می‌شود.',
    ],
  },
  minPlayers: 2,
  maxPlayers: 4,
  teamPlay: false,
  offline: true,
  online: true,
  difficulty: 1,
  accent: '#e07a5f',
  minutes: 6,
  order: 45,
};

export const slapjackGame: GameDefinition<SlapjackState, SlapjackView> = {
  meta,

  create(options: CreateOptions): SlapjackState {
    const { players } = options;
    if (players.length < 2 || players.length > 4) {
      throw new Error('Slapjack requires 2 to 4 players');
    }
    const n = players.length;
    const deck = buildDeck(options.seed, options.deck);
    const piles: Card[][] = players.map(() => []);
    deck.forEach((card, idx) => {
      piles[idx % n]!.push(card);
    });
    const maxTurns = Number(options.options?.maxTurns ?? 160);

    return {
      version: 1,
      phase: 'playing',
      players,
      turn: 0,
      hands: piles,
      piles,
      centerPile: [],
      pileVersion: 0,
      slapWindowOpen: false,
      falseSlappedBy: [],
      eliminated: new Array<boolean>(n).fill(false),
      slapsWon: new Array<number>(n).fill(0),
      penalties: new Array<number>(n).fill(0),
      turnsPlayed: 0,
      maxTurns,
      lastEventText: null,
      seed: options.seed ?? null,
    };
  },

  legalActions(state: SlapjackState, seat: number): readonly GameAction[] {
    if (seat < 0 || seat >= state.players.length) return [];
    if (state.phase === 'matchOver' || state.eliminated[seat]) return [];

    const actions: GameAction[] = [];
    const canSlapCurrent =
      state.centerPile.length > 0 && !state.falseSlappedBy.includes(seat);

    // If a Jack is exposed, slapping is the primary action for any eligible player
    if (state.slapWindowOpen && canSlapCurrent) {
      actions.push({ type: 'slap' });
    }

    if (state.turn === seat && state.piles[seat]!.length > 0) {
      actions.push({ type: 'flip' });
    }

    if (!state.slapWindowOpen && canSlapCurrent && state.turn === seat) {
      actions.push({ type: 'slap' });
    }

    return actions;
  },

  act(state: SlapjackState, seat: number, action: GameAction): ApplyResult<SlapjackState> {
    if (seat < 0 || seat >= state.players.length) {
      return fail('INVALID_SEAT', 'Invalid seat index');
    }
    if (state.phase === 'matchOver') {
      return fail('GAME_OVER', 'Match is already over');
    }
    if (state.eliminated[seat]) {
      return fail('ILLEGAL_MOVE', 'Eliminated players cannot act');
    }

    // Real-time / reaction slap: ANY non-eliminated player may submit `slap` when centerPile is non-empty
    if (action.type === 'slap') {
      if (state.centerPile.length === 0) {
        return fail('ILLEGAL_MOVE', 'Cannot slap an empty center pile');
      }
      if (state.falseSlappedBy.includes(seat)) {
        return fail('ILLEGAL_MOVE', 'You already slapped this card');
      }

      const top = state.centerPile[state.centerPile.length - 1]!;
      const nextPiles = state.piles.map((p) => [...p]);
      const nextEliminated = [...state.eliminated];
      const nextSlapsWon = [...state.slapsWon];
      const nextPenalties = [...state.penalties];

      if (top.rank === 'J') {
        // Valid Slap! Winner collects the entire central pile
        nextPiles[seat]!.push(...state.centerPile);
        nextSlapsWon[seat]! += 1;

        // Any other player who had 0 cards left failed their final chance to slap in and is now eliminated
        for (let s = 0; s < state.players.length; s += 1) {
          if (s !== seat && nextPiles[s]!.length === 0) {
            nextEliminated[s] = true;
          }
        }

        const aliveCount = nextEliminated.filter((e) => !e).length;
        const hasAllCards = nextPiles[seat]!.length === 52;
        const isOver = aliveCount <= 1 || hasAllCards || state.turnsPlayed + 1 >= state.maxTurns;
        const nextTurn = isOver
          ? null
          : nextPiles[seat]!.length > 0
            ? seat
            : nextFlipper(seat, nextPiles, nextEliminated);

        return ok(
          {
            ...state,
            version: state.version + 1,
            phase: isOver || nextTurn === null ? 'matchOver' : 'playing',
            turn: nextTurn,
            hands: nextPiles,
            piles: nextPiles,
            centerPile: [],
            pileVersion: state.pileVersion + 1,
            slapWindowOpen: false,
            falseSlappedBy: [],
            eliminated: nextEliminated,
            slapsWon: nextSlapsWon,
            turnsPlayed: state.turnsPlayed + 1,
            lastEventText: {
              en: `${state.players[seat]?.name} slapped the Jack and won ${state.centerPile.length} cards!`,
              fa: `${state.players[seat]?.name} روی سرباز ضربه زد و ${state.centerPile.length} کارت برد!`,
            },
          },
          [{ type: 'slapSuccess', seat, wonCount: state.centerPile.length }],
        );
      }

      // Incorrect Slap! Apply penalty
      nextPenalties[seat]! += 1;
      const nextCenter = [...state.centerPile];
      if (nextPiles[seat]!.length > 0) {
        const penaltyCard = nextPiles[seat]!.shift()!;
        nextCenter.unshift(penaltyCard);
      } else {
        // 0-card player who false-slaps is immediately eliminated
        nextEliminated[seat] = true;
      }

      const aliveCount = nextEliminated.filter((e) => !e).length;
      const nextTurn =
        state.turn === seat && (nextEliminated[seat] || nextPiles[seat]!.length === 0)
          ? nextFlipper(seat, nextPiles, nextEliminated)
          : state.turn;
      const isOver = aliveCount <= 1 || nextTurn === null;

      return ok(
        {
          ...state,
          version: state.version + 1,
          phase: isOver ? 'matchOver' : 'playing',
          turn: isOver ? null : nextTurn,
          hands: nextPiles,
          piles: nextPiles,
          centerPile: nextCenter,
          falseSlappedBy: [...state.falseSlappedBy, seat],
          eliminated: nextEliminated,
          penalties: nextPenalties,
          lastEventText: {
            en: `False slap by ${state.players[seat]?.name}! 1 penalty card surrendered.`,
            fa: `ضربه اشتباه توسط ${state.players[seat]?.name}! ۱ کارت جریمه کسر شد.`,
          },
        },
        [{ type: 'slapPenalty', seat }],
      );
    }

    if (action.type === 'flip' || action.type === 'draw') {
      if (state.turn !== seat) {
        return fail('NOT_YOUR_TURN', 'It is not your turn to flip a card');
      }
      if (state.piles[seat]!.length === 0) {
        return fail('ILLEGAL_MOVE', 'Your draw pile is empty');
      }

      const nextPiles = state.piles.map((p) => [...p]);
      const card = nextPiles[seat]!.shift()!;
      const nextCenter = [...state.centerPile, card];
      const isJack = card.rank === 'J';
      const nextTurnsPlayed = state.turnsPlayed + 1;

      // Determine next turn: if Jack is flipped, advance turn to next non-eliminated player so reaction/AI can slap
      const nextTurn = isJack
        ? nextNonEliminated(seat, state.eliminated) ?? seat
        : nextFlipper(seat, nextPiles, state.eliminated);

      // If no one has any cards left in personal piles and top card is not a Jack, end the match
      const anyCardsInPiles = nextPiles.some((p, s) => !state.eliminated[s] && p.length > 0);
      const isOver = (!anyCardsInPiles && !isJack) || nextTurnsPlayed >= state.maxTurns;

      return ok(
        {
          ...state,
          version: state.version + 1,
          phase: isOver ? 'matchOver' : 'playing',
          turn: isOver ? null : nextTurn,
          hands: nextPiles,
          piles: nextPiles,
          centerPile: nextCenter,
          pileVersion: state.pileVersion + 1,
          slapWindowOpen: isJack,
          falseSlappedBy: [],
          turnsPlayed: nextTurnsPlayed,
          lastEventText: {
            en: `${state.players[seat]?.name} flipped ${card.rank}${isJack ? ' — JACK! SLAP NOW!' : ''}`,
            fa: `${state.players[seat]?.name} کارت ${card.rank} رو کرد${isJack ? ' — سرباز! ضربه بزنید!' : ''}`,
          },
        },
        [{ type: 'cardFlipped', seat, card, isJack }],
      );
    }

    return fail('UNKNOWN_ACTION', `Unsupported Slapjack action ${action.type}`);
  },

  view(state: SlapjackState, seat: number): SlapjackView {
    const legal = this.legalActions(state, seat);
    const centerTop =
      state.centerPile.length > 0 ? state.centerPile[state.centerPile.length - 1]! : null;
    const scores = state.piles.map((p, s) => p.length + state.slapsWon[s]! * 5 - state.penalties[s]! * 2);

    const seats: SeatView[] = state.players.map((p, s) => ({
      seat: s,
      name: p.name,
      isBot: p.isBot,
      handCount: state.piles[s]!.length,
      active: state.turn === s && state.phase === 'playing',
      label: state.eliminated[s]
        ? { en: 'Eliminated', fa: 'حذف‌شده' }
        : {
            en: `${state.piles[s]!.length} cards · ${state.slapsWon[s]} slaps`,
            fa: `${state.piles[s]!.length} کارت · ${state.slapsWon[s]} ضربه موفق`,
          },
    }));

    const status: LocalizedText =
      state.lastEventText ?? {
        en: `Center pile: ${state.centerPile.length} cards`,
        fa: `دسته وسط: ${state.centerPile.length} کارت`,
      };

    return {
      gameId: 'slapjack',
      version: state.version,
      you: seat,
      turn: state.turn,
      phase: state.phase,
      seats,
      hand: [],
      legal,
      status,
      outcome: this.outcome(state),
      scores,
      scoresBySeat: scores,
      canAct: legal.length > 0 || (state.phase === 'playing' && seat >= 0 && !state.eliminated[seat] && state.centerPile.length > 0),
      centerCount: state.centerPile.length,
      centerTop,
      pileVersion: state.pileVersion,
      slapWindowOpen: state.slapWindowOpen,
      eliminated: state.eliminated,
      slapsWon: state.slapsWon,
      penalties: state.penalties,
      personalPileCounts: state.piles.map((p) => p.length),
    };
  },

  outcome(state: SlapjackState): Outcome | null {
    if (state.phase !== 'matchOver') return null;
    const scores = state.piles.map((p, s) =>
      state.eliminated[s] ? -1 : p.length * 10 + state.slapsWon[s]! * 5 - state.penalties[s]! * 2,
    );
    const maxScore = Math.max(...scores);
    const winners = scores
      .map((sc, idx) => (sc === maxScore ? idx : -1))
      .filter((idx) => idx >= 0);
    const cardCounts = state.piles.map((p) => p.length);
    const names = winners.map((w) => state.players[w]?.name ?? `P${w + 1}`).join(', ');
    return {
      winners,
      byTeam: false,
      scores: cardCounts,
      summary: {
        en: `${names} won Slapjack with ${cardCounts[winners[0]!]} cards!`,
        fa: `${names} با ${cardCounts[winners[0]!]} کارت برنده اسلپ‌جک شد!`,
      },
    };
  },

  ai(state: SlapjackState, seat: number, _difficulty: Difficulty, _rng: () => number): GameAction | null {
    const view = this.view(state, seat);
    if (view.legal.length === 0) return null;
    // Always slap immediately when a Jack is on top!
    if (view.slapWindowOpen) {
      const slapAct = view.legal.find((a) => a.type === 'slap');
      if (slapAct) return slapAct;
    }
    return view.legal.find((a) => a.type === 'flip') ?? view.legal[0]!;
  },

  serialize(state: SlapjackState): unknown {
    return clone(state);
  },

  deserialize(data: unknown): SlapjackState {
    return clone(data as SlapjackState);
  },
};
