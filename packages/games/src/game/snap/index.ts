/**
 * Snap — classic reaction card game for 2–4 players with per-player face-up
 * piles, rank-match detection, false-snap penalty pot, draw-stack recycling,
 * and server-authoritative claim ordering.
 *
 * Selected Documented Ruleset:
 *  - Deck: Standard 52-card deck dealt evenly into face-down personal draw
 *    stacks (`drawStacks[seat]`). Each player also has a face-up personal
 *    discard pile (`exposedPiles[seat]`).
 *  - Turn Flip (`flip`):
 *    - If a player's `drawStack` is empty when it is their turn to flip, their
 *      `exposedPile` is turned over (reversed) to replenish their `drawStack`,
 *      and the top card is flipped face-up.
 *  - Rank Match Detection (`detectSnapMatch`):
 *    - Whenever two or more players' face-up top cards share the same rank,
 *      `snapActive` becomes `true` and `matchedSeats` lists all seats with the
 *      matching top rank.
 *  - Calling Snap (`snap`):
 *    - Any non-eliminated player may call `snap` whenever at least one face-up
 *      card is on the table:
 *      • **Valid Snap (`snapActive === true`)**: The first player to call Snap
 *        collects all matched face-up piles plus the central `snapPot` into the
 *        bottom of their `drawStack`, increments `snapsWon`, and leads next.
 *      • **False Snap (`snapActive === false`)**: The player forfeits 1 card into
 *        the central `snapPot` and receives +1 penalty.
 *  - Server-Authoritative Ordering:
 *    - Client timestamps are never trusted. Online claims are serialized by the
 *      authoritative server and tied to `tableVersion`.
 */
import type { Card, Rank } from '@cardarena/rules-engine';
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

export interface SnapState {
  readonly version: number;
  readonly phase: 'playing' | 'matchOver';
  readonly players: readonly PlayerSpec[];
  readonly turn: number | null;
  readonly hands: readonly (readonly Card[])[];
  readonly drawStacks: readonly (readonly Card[])[];
  readonly exposedPiles: readonly (readonly Card[])[];
  readonly snapPot: readonly Card[];
  readonly tableVersion: number;
  readonly snapActive: boolean;
  readonly matchedRank: Rank | null;
  readonly matchedSeats: readonly number[];
  readonly falseSnappedBy: readonly number[];
  readonly eliminated: readonly boolean[];
  readonly snapsWon: readonly number[];
  readonly penalties: readonly number[];
  readonly turnsPlayed: number;
  readonly maxTurns: number;
  readonly lastEventText: LocalizedText | null;
  readonly seed: number | null;
}

export interface SnapView extends BaseView {
  readonly exposedTops: readonly (Card | null)[];
  readonly exposedCounts: readonly number[];
  readonly drawCounts: readonly number[];
  readonly snapPotCount: number;
  readonly tableVersion: number;
  readonly snapActive: boolean;
  readonly matchedRank: Rank | null;
  readonly matchedSeats: readonly number[];
  readonly eliminated: readonly boolean[];
  readonly snapsWon: readonly number[];
  readonly penalties: readonly number[];
}

export function detectSnapMatch(
  exposedPiles: readonly (readonly Card[])[],
): { snapActive: boolean; matchedRank: Rank | null; matchedSeats: number[] } {
  const seatsByRank = new Map<Rank, number[]>();
  for (let s = 0; s < exposedPiles.length; s += 1) {
    const pile = exposedPiles[s]!;
    if (pile.length === 0) continue;
    const top = pile[pile.length - 1]!;
    const list = seatsByRank.get(top.rank) ?? [];
    list.push(s);
    seatsByRank.set(top.rank, list);
  }
  for (const [rank, seats] of seatsByRank.entries()) {
    if (seats.length >= 2) {
      return { snapActive: true, matchedRank: rank, matchedSeats: seats };
    }
  }
  return { snapActive: false, matchedRank: null, matchedSeats: [] };
}

function totalCardsForSeat(
  seat: number,
  drawStacks: readonly (readonly Card[])[],
  exposedPiles: readonly (readonly Card[])[],
): number {
  return drawStacks[seat]!.length + exposedPiles[seat]!.length;
}

function nextActiveSeat(
  from: number,
  drawStacks: readonly (readonly Card[])[],
  exposedPiles: readonly (readonly Card[])[],
  eliminated: readonly boolean[],
): number | null {
  const n = drawStacks.length;
  for (let offset = 1; offset <= n; offset += 1) {
    const s = (from + offset) % n;
    if (!eliminated[s] && totalCardsForSeat(s, drawStacks, exposedPiles) > 0) {
      return s;
    }
  }
  return null;
}

function nextNonEliminatedSeat(from: number, eliminated: readonly boolean[]): number | null {
  const n = eliminated.length;
  for (let offset = 1; offset <= n; offset += 1) {
    const s = (from + offset) % n;
    if (!eliminated[s]) return s;
  }
  return null;
}

const meta: GameMeta = {
  id: 'snap',
  name: { en: 'Snap', fa: 'اسنپ (جفت‌یاب)' },
  tagline: {
    en: 'Matching exposed ranks, instant Snap calls, penalty pot & server-ordered races.',
    fa: 'تشخیص سریع جفت‌های هم‌رتبه، اعلان اسنپ، پات جریمه و داوری دقیق سرور.',
  },
  description: {
    en: 'Turn over cards onto your personal face-up pile and watch all players’ exposed top cards. Whenever two exposed top cards share the same rank, call SNAP to sweep both piles and the penalty pot!',
    fa: 'کارت‌ها را روی دسته روباز خود برگردانید و کارت‌های رویی همه بازیکنان را زیر نظر بگیرید. هرگاه دو کارت رویی هم‌رتبه شدند، با اعلام «اسنپ» هر دو دسته و پات جریمه را ببرید!',
  },
  rules: {
    en: [
      'Cards are dealt evenly into face-down draw stacks; each player flips onto their own face-up pile in turn.',
      'When your draw stack runs empty, your face-up pile is turned over to form a new draw stack.',
      'Whenever any two players’ exposed top cards share the same rank, SNAP is active!',
      'The first eligible player to call Snap wins all matching face-up piles plus any cards in the penalty pot.',
      'False Snap Penalty: Calling Snap when no exposed top ranks match costs 1 card into the central penalty pot.',
    ],
    fa: [
      'کارت‌ها به طور مساوی در دسته‌های به پشت پخش می‌شوند و هر بازیکن در نوبت خود کارتی را روی دسته روبازش رو می‌کند.',
      'وقتی دسته به پشت شما تمام شود، کارت‌های روبازتان برگردانده می‌شوند تا دسته جدیدی بسازند.',
      'هرگاه کارت روییِ دو بازیکن هم‌رتبه شود، موقعیت «اسنپ» فعال می‌گردد!',
      'اولین بازیکن مجاز که اسنپ بگوید، تمام دسته‌های روبازِ هم‌رتبه به همراه پات جریمه را می‌برد.',
      'جریمه اسنپ اشتباه: اعلام اسنپ وقتی هیچ دو کارت رویی هم‌رتبه نیستند، ۱ کارت جریمه به پات وسط می‌فرستد.',
    ],
  },
  minPlayers: 2,
  maxPlayers: 4,
  teamPlay: false,
  offline: true,
  online: true,
  difficulty: 1,
  accent: '#f4a261',
  minutes: 6,
  order: 46,
};

export const snapGame: GameDefinition<SnapState, SnapView> = {
  meta,

  create(options: CreateOptions): SnapState {
    const { players } = options;
    if (players.length < 2 || players.length > 4) {
      throw new Error('Snap requires 2 to 4 players');
    }
    const n = players.length;
    const deck = buildDeck(options.seed, options.deck);
    const drawStacks: Card[][] = players.map(() => []);
    deck.forEach((card, idx) => {
      drawStacks[idx % n]!.push(card);
    });
    const maxTurns = Number(options.options?.maxTurns ?? 160);

    return {
      version: 1,
      phase: 'playing',
      players,
      turn: 0,
      hands: drawStacks,
      drawStacks,
      exposedPiles: players.map(() => []),
      snapPot: [],
      tableVersion: 0,
      snapActive: false,
      matchedRank: null,
      matchedSeats: [],
      falseSnappedBy: [],
      eliminated: new Array<boolean>(n).fill(false),
      snapsWon: new Array<number>(n).fill(0),
      penalties: new Array<number>(n).fill(0),
      turnsPlayed: 0,
      maxTurns,
      lastEventText: null,
      seed: options.seed ?? null,
    };
  },

  legalActions(state: SnapState, seat: number): readonly GameAction[] {
    if (seat < 0 || seat >= state.players.length) return [];
    if (state.phase === 'matchOver' || state.eliminated[seat]) return [];

    const anyExposed = state.exposedPiles.some((p) => p.length > 0);
    const canSnapCurrent = anyExposed && !state.falseSnappedBy.includes(seat);
    const actions: GameAction[] = [];

    if (state.snapActive && canSnapCurrent) {
      actions.push({ type: 'snap' });
    }

    if (
      state.turn === seat &&
      totalCardsForSeat(seat, state.drawStacks, state.exposedPiles) > 0
    ) {
      actions.push({ type: 'flip' });
    }

    if (!state.snapActive && canSnapCurrent && state.turn === seat) {
      actions.push({ type: 'snap' });
    }

    return actions;
  },

  act(state: SnapState, seat: number, action: GameAction): ApplyResult<SnapState> {
    if (seat < 0 || seat >= state.players.length) {
      return fail('INVALID_SEAT', 'Invalid seat index');
    }
    if (state.phase === 'matchOver') {
      return fail('GAME_OVER', 'Match is already over');
    }
    if (state.eliminated[seat]) {
      return fail('ILLEGAL_MOVE', 'Eliminated players cannot act');
    }

    if (action.type === 'snap') {
      const anyExposed = state.exposedPiles.some((p) => p.length > 0);
      if (!anyExposed) {
        return fail('ILLEGAL_MOVE', 'No exposed cards on the table to snap');
      }
      if (state.falseSnappedBy.includes(seat)) {
        return fail('ILLEGAL_MOVE', 'You already called Snap on this table state');
      }

      const nextDraw = state.drawStacks.map((d) => [...d]);
      const nextExposed = state.exposedPiles.map((e) => [...e]);
      const nextEliminated = [...state.eliminated];
      const nextSnapsWon = [...state.snapsWon];
      const nextPenalties = [...state.penalties];

      if (state.snapActive && state.matchedSeats.length >= 2) {
        // Valid Snap! Winner sweeps all matched exposed piles + snapPot
        let wonCards: Card[] = [...state.snapPot];
        for (const ms of state.matchedSeats) {
          wonCards = [...wonCards, ...nextExposed[ms]!];
          nextExposed[ms] = [];
        }
        nextDraw[seat]!.push(...wonCards);
        nextSnapsWon[seat]! += 1;

        for (let s = 0; s < state.players.length; s += 1) {
          if (totalCardsForSeat(s, nextDraw, nextExposed) === 0) {
            nextEliminated[s] = true;
          }
        }

        const matchCheck = detectSnapMatch(nextExposed);
        const aliveCount = nextEliminated.filter((e) => !e).length;
        const nextTurn =
          aliveCount <= 1
            ? null
            : totalCardsForSeat(seat, nextDraw, nextExposed) > 0
              ? seat
              : nextActiveSeat(seat, nextDraw, nextExposed, nextEliminated);
        const isOver =
          aliveCount <= 1 || nextTurn === null || state.turnsPlayed + 1 >= state.maxTurns;

        return ok(
          {
            ...state,
            version: state.version + 1,
            phase: isOver ? 'matchOver' : 'playing',
            turn: isOver ? null : nextTurn,
            hands: nextDraw,
            drawStacks: nextDraw,
            exposedPiles: nextExposed,
            snapPot: [],
            tableVersion: state.tableVersion + 1,
            snapActive: matchCheck.snapActive,
            matchedRank: matchCheck.matchedRank,
            matchedSeats: matchCheck.matchedSeats,
            falseSnappedBy: [],
            eliminated: nextEliminated,
            snapsWon: nextSnapsWon,
            turnsPlayed: state.turnsPlayed + 1,
            lastEventText: {
              en: `SNAP! ${state.players[seat]?.name} matched ${state.matchedRank}s and won ${wonCards.length} cards!`,
              fa: `اسنپ! ${state.players[seat]?.name} جفت ${state.matchedRank} را گرفت و ${wonCards.length} کارت برد!`,
            },
          },
          [{ type: 'snapSuccess', seat, wonCount: wonCards.length }],
        );
      }

      // False Snap! Player forfeits 1 card to snapPot
      nextPenalties[seat]! += 1;
      const nextPot = [...state.snapPot];
      if (nextDraw[seat]!.length > 0) {
        nextPot.push(nextDraw[seat]!.shift()!);
      } else if (nextExposed[seat]!.length > 0) {
        nextPot.push(nextExposed[seat]!.pop()!);
      }

      if (totalCardsForSeat(seat, nextDraw, nextExposed) === 0) {
        nextEliminated[seat] = true;
      }

      const matchCheck = detectSnapMatch(nextExposed);
      const aliveCount = nextEliminated.filter((e) => !e).length;
      const nextTurn =
        state.turn === seat && nextEliminated[seat]
          ? nextActiveSeat(seat, nextDraw, nextExposed, nextEliminated)
          : state.turn;
      const isOver = aliveCount <= 1 || nextTurn === null;

      return ok(
        {
          ...state,
          version: state.version + 1,
          phase: isOver ? 'matchOver' : 'playing',
          turn: isOver ? null : nextTurn,
          hands: nextDraw,
          drawStacks: nextDraw,
          exposedPiles: nextExposed,
          snapPot: nextPot,
          snapActive: matchCheck.snapActive,
          matchedRank: matchCheck.matchedRank,
          matchedSeats: matchCheck.matchedSeats,
          falseSnappedBy: [...state.falseSnappedBy, seat],
          eliminated: nextEliminated,
          penalties: nextPenalties,
          lastEventText: {
            en: `False Snap by ${state.players[seat]?.name}! 1 card added to the Snap Pot.`,
            fa: `اسنپ اشتباه توسط ${state.players[seat]?.name}! ۱ کارت به پات جریمه اضافه شد.`,
          },
        },
        [{ type: 'snapPenalty', seat }],
      );
    }

    if (action.type === 'flip' || action.type === 'draw') {
      if (state.turn !== seat) {
        return fail('NOT_YOUR_TURN', 'It is not your turn to flip a card');
      }
      if (totalCardsForSeat(seat, state.drawStacks, state.exposedPiles) === 0) {
        return fail('ILLEGAL_MOVE', 'You have no cards left to flip');
      }

      const nextDraw = state.drawStacks.map((d) => [...d]);
      const nextExposed = state.exposedPiles.map((e) => [...e]);

      // Recycle exposed pile if draw stack is empty
      if (nextDraw[seat]!.length === 0 && nextExposed[seat]!.length > 0) {
        nextDraw[seat] = [...nextExposed[seat]!].reverse();
        nextExposed[seat] = [];
      }

      const card = nextDraw[seat]!.shift()!;
      nextExposed[seat]!.push(card);

      const matchCheck = detectSnapMatch(nextExposed);
      const nextTurnsPlayed = state.turnsPlayed + 1;
      const nextTurn = matchCheck.snapActive
        ? nextNonEliminatedSeat(seat, state.eliminated) ?? seat
        : nextActiveSeat(seat, nextDraw, nextExposed, state.eliminated);
      const isOver = nextTurn === null || nextTurnsPlayed >= state.maxTurns;

      return ok(
        {
          ...state,
          version: state.version + 1,
          phase: isOver ? 'matchOver' : 'playing',
          turn: isOver ? null : nextTurn,
          hands: nextDraw,
          drawStacks: nextDraw,
          exposedPiles: nextExposed,
          tableVersion: state.tableVersion + 1,
          snapActive: matchCheck.snapActive,
          matchedRank: matchCheck.matchedRank,
          matchedSeats: matchCheck.matchedSeats,
          falseSnappedBy: [],
          turnsPlayed: nextTurnsPlayed,
          lastEventText: {
            en: `${state.players[seat]?.name} flipped ${card.rank}${matchCheck.snapActive ? ` — MATCHING ${matchCheck.matchedRank}s! SNAP!` : ''}`,
            fa: `${state.players[seat]?.name} کارت ${card.rank} رو کرد${matchCheck.snapActive ? ` — جفت ${matchCheck.matchedRank}! اسنپ!` : ''}`,
          },
        },
        [{ type: 'cardFlipped', seat, card, snapActive: matchCheck.snapActive }],
      );
    }

    return fail('UNKNOWN_ACTION', `Unsupported Snap action ${action.type}`);
  },

  view(state: SnapState, seat: number): SnapView {
    const legal = this.legalActions(state, seat);
    const exposedTops = state.exposedPiles.map((p) =>
      p.length > 0 ? p[p.length - 1]! : null,
    );
    const exposedCounts = state.exposedPiles.map((p) => p.length);
    const drawCounts = state.drawStacks.map((d) => d.length);
    const scores = state.players.map(
      (_, s) => drawCounts[s]! + exposedCounts[s]! + state.snapsWon[s]! * 5 - state.penalties[s]! * 2,
    );

    const seats: SeatView[] = state.players.map((p, s) => ({
      seat: s,
      name: p.name,
      isBot: p.isBot,
      handCount: drawCounts[s]! + exposedCounts[s]!,
      active: state.turn === s && state.phase === 'playing',
      label: state.eliminated[s]
        ? { en: 'Eliminated', fa: 'حذف‌شده' }
        : {
            en: `${drawCounts[s]! + exposedCounts[s]!} cards · ${state.snapsWon[s]} snaps`,
            fa: `${drawCounts[s]! + exposedCounts[s]!} کارت · ${state.snapsWon[s]} اسنپ`,
          },
    }));

    const status: LocalizedText =
      state.lastEventText ?? {
        en: 'Flip cards and call SNAP when two exposed top ranks match!',
        fa: 'کارت رو کنید و به محض دیدن دو کارت هم‌رتبه اسنپ بزنید!',
      };

    return {
      gameId: 'snap',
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
      canAct:
        legal.length > 0 ||
        (state.phase === 'playing' &&
          seat >= 0 &&
          !state.eliminated[seat] &&
          state.exposedPiles.some((p) => p.length > 0)),
      exposedTops,
      exposedCounts,
      drawCounts,
      snapPotCount: state.snapPot.length,
      tableVersion: state.tableVersion,
      snapActive: state.snapActive,
      matchedRank: state.matchedRank,
      matchedSeats: state.matchedSeats,
      eliminated: state.eliminated,
      snapsWon: state.snapsWon,
      penalties: state.penalties,
    };
  },

  outcome(state: SnapState): Outcome | null {
    if (state.phase !== 'matchOver') return null;
    const totalCards = state.players.map((_, s) =>
      totalCardsForSeat(s, state.drawStacks, state.exposedPiles),
    );
    const rankScores = state.players.map((_, s) =>
      state.eliminated[s]
        ? -1
        : totalCards[s]! * 10 + state.snapsWon[s]! * 5 - state.penalties[s]! * 2,
    );
    const maxScore = Math.max(...rankScores);
    const winners = rankScores
      .map((sc, idx) => (sc === maxScore ? idx : -1))
      .filter((idx) => idx >= 0);
    const names = winners.map((w) => state.players[w]?.name ?? `P${w + 1}`).join(', ');
    return {
      winners,
      byTeam: false,
      scores: totalCards,
      summary: {
        en: `${names} won Snap with ${totalCards[winners[0]!]} cards!`,
        fa: `${names} با ${totalCards[winners[0]!]} کارت برنده اسنپ شد!`,
      },
    };
  },

  ai(state: SnapState, seat: number, _difficulty: Difficulty, _rng: () => number): GameAction | null {
    const view = this.view(state, seat);
    if (view.legal.length === 0) return null;
    if (view.snapActive) {
      const snapAct = view.legal.find((a) => a.type === 'snap');
      if (snapAct) return snapAct;
    }
    return view.legal.find((a) => a.type === 'flip') ?? view.legal[0]!;
  },

  serialize(state: SnapState): unknown {
    return clone(state);
  },

  deserialize(data: unknown): SnapState {
    return clone(data as SnapState);
  },
};
