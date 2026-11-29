/**
 * Hearts — standard 4-player rules with rotating 3-card pass and Shoot the Moon.
 *
 * Rules summary:
 *  - Four individual players, 13 cards each. Lowest cumulative score wins.
 *  - Passing cycle by round number (1-indexed):
 *      1: pass 3 cards left (+1)
 *      2: pass 3 cards right (+3)
 *      3: pass 3 cards across (+2)
 *      4: hold (no pass) — deal goes straight to `playing`.
 *    Every player chooses 3 cards secretly; cards are exchanged simultaneously
 *    once all four players have submitted.
 *  - The player holding the 2 of Clubs (`c_2`) leads the first trick and MUST
 *    play `c_2`.
 *  - Following: players must follow the led suit if able. On the VERY FIRST
 *    trick, a player who is void in clubs may not discard a Heart or the Queen
 *    of Spades (`s_Q`) unless their hand consists solely of penalty cards.
 *  - Leading: a player may not lead a Heart until Hearts have been "broken"
 *    (a Heart has been played on an earlier trick — playing `s_Q` does NOT
 *    break Hearts), unless the leader holds only Hearts.
 *  - Round scoring (26 penalty points in the deck):
 *      • Each Heart: 1 penalty point (13 total)
 *      • Queen of Spades (`s_Q`): 13 penalty points
 *      • Shoot the Moon: if one player takes ALL 26 penalty points, that player
 *        scores 0 for the round and each of the other three players scores +26.
 *  - Match ends at the end of a round when any player reaches `targetScore`
 *    (default 100) and there is a unique lowest score (if tied for lowest, play
 *    continues another round).
 */
import type { Card, Suit } from '@cardarena/rules-engine';
import { buildDeck, clone, deriveRoundSeed, hasCard, sortHand } from '../../shared/cards.js';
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

export const HEARTS_META: GameMeta = {
  id: 'hearts',
  name: { en: 'Hearts', fa: 'دل (هارتس)' },
  tagline: { en: 'Dodge the Queen. Or shoot the moon.', fa: 'از بی‌بی پیک فرار کن — یا همه را جمع کن.' },
  description: {
    en: 'Every heart is a point against you and the Queen of Spades costs thirteen — unless you dare to capture all twenty-six and shoot the moon.',
    fa: 'هر کارت دل یک امتیاز منفی و بی‌بی پیک سیزده امتیاز دارد — مگر این‌که جرات کنی هر ۲۶ امتیاز را بگیری و «ماه را بزنی».',
  },
  rules: {
    en: [
      'Four players, 13 cards each. Lowest score wins when anyone reaches 100.',
      'Pass 3 cards before each round: left, right, across, then hold.',
      'The holder of 2♣ leads the first trick with 2♣; no points may be dropped on trick 1.',
      'Hearts cannot be led until broken (unless you hold only hearts).',
      'Each ♥ costs 1 point; Q♠ costs 13 points.',
      'Taking all 26 points ("Shooting the Moon") gives you 0 and everyone else +26.',
    ],
    fa: [
      'چهار بازیکن، هر نفر ۱۳ کارت. وقتی کسی به ۱۰۰ برسد، کمترین امتیاز برنده است.',
      'پیش از هر دور ۳ کارت رد و بدل می‌شود: چپ، راست، روبه‌رو، بدون پاس.',
      'دارنده ۲ خاج دست اول را با ۲ خاج شروع می‌کند؛ در دست اول کارت امتیازی ریخته نمی‌شود.',
      'تا وقتی دل شکسته نشده نمی‌توان با دل شروع کرد (مگر فقط دل داشته باشید).',
      'هر کارت دل ۱ امتیاز و بی‌بی پیک ۱۳ امتیاز جریمه دارد.',
      'گرفتن هر ۲۶ امتیاز («زدن ماه») برای شما ۰ و برای سه نفر دیگر ۲۶+ امتیاز دارد.',
    ],
  },
  minPlayers: 4,
  maxPlayers: 4,
  teamPlay: false,
  offline: true,
  online: true,
  difficulty: 2,
  accent: '#d95b72',
  minutes: 14,
  order: 5,
};

export type PassDirection = 'left' | 'right' | 'across' | 'hold';

export interface HeartsPlay {
  readonly seat: number;
  readonly card: Card;
}

export interface HeartsRoundSummary {
  readonly round: number;
  readonly points: readonly [number, number, number, number];
  readonly moonShooter: number | null;
  readonly scoresAfter: readonly [number, number, number, number];
}

export interface HeartsState {
  readonly version: number;
  readonly players: readonly PlayerSpec[];
  readonly targetScore: number;
  readonly round: number;
  readonly passDirection: PassDirection;
  readonly phase: 'passing' | 'playing' | 'roundOver' | 'matchOver';
  readonly turn: number | null;
  readonly hands: readonly [readonly Card[], readonly Card[], readonly Card[], readonly Card[]];
  /** Secret 3-card selections during `passing`. Never exposed in another player's view. */
  readonly pendingPasses: readonly [
    readonly string[] | null,
    readonly string[] | null,
    readonly string[] | null,
    readonly string[] | null,
  ];
  readonly trickNumber: number;
  readonly heartsBroken: boolean;
  readonly ledSuit: Suit | null;
  readonly trick: readonly HeartsPlay[];
  readonly lastTrick: { readonly plays: readonly HeartsPlay[]; readonly winner: number } | null;
  readonly penaltyTaken: readonly [number, number, number, number];
  readonly scores: readonly [number, number, number, number];
  readonly history: readonly HeartsRoundSummary[];
  readonly seed: number | null;
}

export interface HeartsView extends BaseView {
  readonly round: number;
  readonly passDirection: PassDirection;
  readonly passedBySeat: readonly boolean[];
  readonly trickNumber: number;
  readonly heartsBroken: boolean;
  readonly ledSuit: Suit | null;
  readonly trick: readonly HeartsPlay[];
  readonly lastTrick: HeartsState['lastTrick'];
  readonly penaltyTaken: readonly number[];
  readonly history: readonly HeartsRoundSummary[];
  readonly targetScore: number;
  readonly legalCardIds: readonly string[];
}

export function passDirectionForRound(round: number): PassDirection {
  const dirs: readonly PassDirection[] = ['left', 'right', 'across', 'hold'];
  return dirs[(round - 1) % 4];
}

function passOffset(dir: PassDirection): number {
  if (dir === 'left') return 1;
  if (dir === 'right') return 3;
  if (dir === 'across') return 2;
  return 0;
}

export function isPenaltyCard(card: Card): boolean {
  return card.suit === 'hearts' || card.id === 's_Q';
}

export function cardPenalty(card: Card): number {
  if (card.id === 's_Q') return 13;
  if (card.suit === 'hearts') return 1;
  return 0;
}

function findTwoOfClubsHolder(hands: HeartsState['hands']): number {
  for (let s = 0; s < 4; s += 1) {
    if (hands[s].some((c) => c.id === 'c_2')) return s;
  }
  return 0;
}

function dealHeartsRound(
  players: readonly PlayerSpec[],
  round: number,
  scores: readonly [number, number, number, number],
  history: readonly HeartsRoundSummary[],
  targetScore: number,
  seed: number | null,
  explicitDeck?: readonly Card[],
): HeartsState {
  const deck = buildDeck(deriveRoundSeed(seed, round * 173), explicitDeck);
  const raw: [Card[], Card[], Card[], Card[]] = [[], [], [], []];
  for (let i = 0; i < 52; i += 1) raw[i % 4].push(deck[i]);
  const hands: HeartsState['hands'] = [
    sortHand(raw[0]),
    sortHand(raw[1]),
    sortHand(raw[2]),
    sortHand(raw[3]),
  ];
  const passDirection = passDirectionForRound(round);
  const hold = passDirection === 'hold';
  return {
    version: 1,
    players,
    targetScore,
    round,
    passDirection,
    phase: hold ? 'playing' : 'passing',
    turn: hold ? findTwoOfClubsHolder(hands) : null,
    hands,
    pendingPasses: [null, null, null, null],
    trickNumber: 1,
    heartsBroken: false,
    ledSuit: null,
    trick: [],
    lastTrick: null,
    penaltyTaken: [0, 0, 0, 0],
    scores,
    history,
    seed,
  };
}

export function legalHeartsCards(state: HeartsState, seat: number): Card[] {
  if (state.phase !== 'playing' || state.turn !== seat) return [];
  const hand = state.hands[seat];
  if (state.trick.length === 0) {
    if (state.trickNumber === 1) {
      const twoC = hand.find((c) => c.id === 'c_2');
      if (twoC) return [twoC];
    }
    if (state.heartsBroken) return hand.slice();
    const nonHearts = hand.filter((c) => c.suit !== 'hearts');
    return nonHearts.length > 0 ? nonHearts : hand.slice();
  }
  const led = state.ledSuit!;
  const matching = hand.filter((c) => c.suit === led);
  if (matching.length > 0) return matching;
  if (state.trickNumber === 1) {
    const clean = hand.filter((c) => !isPenaltyCard(c));
    if (clean.length > 0) return clean;
  }
  return hand.slice();
}

function trickWinner(plays: readonly HeartsPlay[]): number {
  const led = plays[0].card.suit;
  let best = plays[0];
  for (let i = 1; i < plays.length; i += 1) {
    const p = plays[i];
    if (p.card.suit === led && p.card.value > best.card.value) best = p;
  }
  return best.seat;
}

export function scoreHeartsRound(
  rawPoints: readonly [number, number, number, number],
): { delta: [number, number, number, number]; moonShooter: number | null } {
  const shooter = rawPoints.findIndex((p) => p === 26);
  if (shooter !== -1) {
    const delta: [number, number, number, number] = [26, 26, 26, 26];
    delta[shooter] = 0;
    return { delta, moonShooter: shooter };
  }
  return { delta: [rawPoints[0], rawPoints[1], rawPoints[2], rawPoints[3]], moonShooter: null };
}

function choosePassCards(hand: readonly Card[]): string[] {
  return hand
    .slice()
    .sort((a, b) => {
      const score = (c: Card): number => {
        if (c.id === 's_Q') return 200;
        if (c.id === 's_A' || c.id === 's_K') return 180;
        if (c.suit === 'hearts') return 100 + c.value;
        return c.value;
      };
      return score(b) - score(a);
    })
    .slice(0, 3)
    .map((c) => c.id);
}

export const heartsGame: GameDefinition<HeartsState, HeartsView> = {
  meta: HEARTS_META,

  create(options: CreateOptions): HeartsState {
    if (options.players.length !== 4) throw new Error('Hearts requires 4 players');
    return dealHeartsRound(
      options.players,
      1,
      [0, 0, 0, 0],
      [],
      options.targetScore ?? 100,
      options.seed ?? null,
      options.deck,
    );
  },

  legalActions(state: HeartsState, seat: number): readonly GameAction[] {
    if (state.phase === 'matchOver') return [];
    if (state.phase === 'roundOver') return [{ type: 'nextRound' }];
    if (state.phase === 'passing') {
      if ( seat < 0 || seat >= 4 || state.pendingPasses[seat] !== null) return [];
      return [{ type: 'pass', cardIds: choosePassCards(state.hands[seat]) }];
    }
    if (state.turn !== seat) return [];
    return legalHeartsCards(state, seat).map((c) => ({ type: 'play', cardId: c.id }));
  },

  act(state: HeartsState, seat: number, action: GameAction): ApplyResult<HeartsState> {
    if (!Number.isInteger(seat) || seat < 0 || seat >= state.players.length) {
      return fail('INVALID_SEAT', 'Invalid player seat');
    }
    if (state.phase === 'matchOver') return fail('GAME_OVER', 'Match is already over');

    if (action.type === 'nextRound') {
      if (state.phase !== 'roundOver') return fail('WRONG_PHASE', 'Round is still in progress');
      const next = dealHeartsRound(
        state.players,
        state.round + 1,
        state.scores,
        state.history,
        state.targetScore,
        state.seed,
      );
      return ok({ ...next, version: state.version + 1 });
    }

    if (action.type === 'pass') {
      if (state.phase !== 'passing') return fail('WRONG_PHASE', 'Not in the passing phase');
      if (!Number.isInteger(seat) || seat < 0 || seat >= state.players.length) {
        return fail('INVALID_SEAT', 'Invalid player seat');
      }
      if (state.pendingPasses[seat] !== null) return fail('ALREADY_PASSED', 'You have already selected cards to pass');
      const ids = Array.isArray(action.cardIds) ? (action.cardIds as string[]) : [];
      if (ids.length !== 3 || new Set(ids).size !== 3) {
        return fail('INVALID_PASS', 'Select exactly three distinct cards to pass');
      }
      const hand = state.hands[seat];
      if (!ids.every((id) => hasCard(hand, id))) {
        return fail('CARD_NOT_IN_HAND', 'One or more selected cards are not in your hand');
      }
      const pending = state.pendingPasses.slice() as [
        readonly string[] | null,
        readonly string[] | null,
        readonly string[] | null,
        readonly string[] | null,
      ];
      pending[seat] = ids;

      if (pending.some((p) => p === null)) {
        return ok({ ...state, version: state.version + 1, pendingPasses: pending });
      }

      const offset = passOffset(state.passDirection);
      const nextHandsRaw: [Card[], Card[], Card[], Card[]] = [[], [], [], []];
      const outgoing: Card[][] = [[], [], [], []];
      for (let s = 0; s < 4; s += 1) {
        const chosenSet = new Set(pending[s]!);
        for (const c of state.hands[s]) {
          if (chosenSet.has(c.id)) outgoing[s].push(c);
          else nextHandsRaw[s].push(c);
        }
      }
      for (let s = 0; s < 4; s += 1) {
        const target = (s + offset) % 4;
        nextHandsRaw[target].push(...outgoing[s]);
      }
      const nextHands: HeartsState['hands'] = [
        sortHand(nextHandsRaw[0]),
        sortHand(nextHandsRaw[1]),
        sortHand(nextHandsRaw[2]),
        sortHand(nextHandsRaw[3]),
      ];
      return ok({
        ...state,
        version: state.version + 1,
        phase: 'playing',
        hands: nextHands,
        pendingPasses: [null, null, null, null],
        turn: findTwoOfClubsHolder(nextHands),
      });
    }

    if (action.type === 'play') {
      if (state.phase !== 'playing') return fail('WRONG_PHASE', 'Finish passing before playing');
      if (state.turn !== seat) return fail('NOT_YOUR_TURN', 'Wait for your turn');
      const cardId = String(action.cardId ?? '');
      const hand = state.hands[seat];
      if (!hasCard(hand, cardId)) return fail('CARD_NOT_IN_HAND', 'Card is not in your hand');
      const legal = legalHeartsCards(state, seat);
      if (!legal.some((c) => c.id === cardId)) {
        if (state.trick.length === 0 && state.trickNumber === 1) {
          return fail('MUST_LEAD_TWO_OF_CLUBS', 'You must lead the 2 of Clubs on the first trick');
        }
        if (state.trick.length === 0) {
          return fail('HEARTS_NOT_BROKEN', 'Hearts cannot be led until broken');
        }
        return fail('ILLEGAL_PLAY', `Follow ${state.ledSuit} (and no penalty cards on trick 1)`);
      }

      const card = hand.find((c) => c.id === cardId)!;
      const nextHands = state.hands.map((h, i) =>
        i === seat ? h.filter((c) => c.id !== card.id) : h,
      ) as unknown as HeartsState['hands'];
      const nextTrick = [...state.trick, { seat, card }];
      const ledSuit = state.trick.length === 0 ? card.suit : state.ledSuit;
      const heartsBroken = state.heartsBroken || card.suit === 'hearts';

      if (nextTrick.length < 4) {
        return ok({
          ...state,
          version: state.version + 1,
          hands: nextHands,
          trick: nextTrick,
          ledSuit,
          heartsBroken,
          turn: (seat + 1) % 4,
        });
      }

      const winner = trickWinner(nextTrick);
      const trickPoints = nextTrick.reduce((acc, p) => acc + cardPenalty(p.card), 0);
      const penaltyTaken = state.penaltyTaken.slice() as [number, number, number, number];
      penaltyTaken[winner] += trickPoints;

      if (state.trickNumber < 13) {
        return ok({
          ...state,
          version: state.version + 1,
          hands: nextHands,
          trick: [],
          ledSuit: null,
          lastTrick: { plays: nextTrick, winner },
          trickNumber: state.trickNumber + 1,
          penaltyTaken,
          heartsBroken,
          turn: winner,
        });
      }

      const { delta, moonShooter } = scoreHeartsRound(penaltyTaken);
      const scores: [number, number, number, number] = [
        state.scores[0] + delta[0],
        state.scores[1] + delta[1],
        state.scores[2] + delta[2],
        state.scores[3] + delta[3],
      ];
      const summary: HeartsRoundSummary = {
        round: state.round,
        points: delta,
        moonShooter,
        scoresAfter: scores,
      };
      const someoneReached = scores.some((s) => s >= state.targetScore);
      const minScore = Math.min(...scores);
      const minCount = scores.filter((s) => s === minScore).length;
      const phase: HeartsState['phase'] = someoneReached && minCount === 1 ? 'matchOver' : 'roundOver';

      return ok({
        ...state,
        version: state.version + 1,
        phase,
        turn: null,
        hands: nextHands,
        trick: [],
        ledSuit: null,
        lastTrick: { plays: nextTrick, winner },
        penaltyTaken,
        heartsBroken,
        scores,
        history: [...state.history, summary],
      });
    }

    return fail('INVALID_ACTION', `Unknown Hearts action "${action.type}"`);
  },

  view(state: HeartsState, seat: number): HeartsView {
    const hand = seat >= 0 && seat < 4 ? state.hands[seat] : [];
    const legalCards = seat >= 0 && seat < 4 ? legalHeartsCards(state, seat) : [];
    const legal = seat >= 0 ? this.legalActions(state, seat) : [];
    const seats = state.players.map((p, idx) => ({
      seat: idx,
      name: p.name,
      isBot: p.isBot,
      handCount: state.hands[idx].length,
      active:
        (state.phase === 'passing' && state.pendingPasses[idx] === null) ||
        (state.phase === 'playing' && state.turn === idx),
      label: {
        en: `${state.penaltyTaken[idx]} ♥ · Total ${state.scores[idx]}`,
        fa: `${state.penaltyTaken[idx]} ♥ · کل ${state.scores[idx]}`,
      },
    }));
    const dirLabel: Record<PassDirection, { en: string; fa: string }> = {
      left: { en: 'Pass 3 cards left', fa: '۳ کارت به چپ بدهید' },
      right: { en: 'Pass 3 cards right', fa: '۳ کارت به راست بدهید' },
      across: { en: 'Pass 3 cards across', fa: '۳ کارت به روبه‌رو بدهید' },
      hold: { en: 'Hold hand', fa: 'بدون پاس' },
    };
    const who = state.turn !== null ? state.players[state.turn]?.name ?? '' : '';
    const status =
      state.phase === 'matchOver'
        ? this.outcome(state)!.summary
        : state.phase === 'roundOver'
          ? { en: `Round ${state.round} complete`, fa: `پایان دور ${state.round}` }
          : state.phase === 'passing'
            ? seat >= 0 && state.pendingPasses[seat] === null
              ? dirLabel[state.passDirection]
              : { en: 'Waiting for other players to pass…', fa: 'منتظر انتخاب سایر بازیکنان…' }
            : state.turn === seat
              ? { en: 'Your turn', fa: 'نوبت شماست' }
              : { en: `${who} to play`, fa: `نوبت ${who}` };

    return {
      gameId: 'hearts',
      version: state.version,
      you: seat,
      turn: state.turn,
      phase: state.phase,
      seats,
      hand,
      legal,
      status,
      outcome: this.outcome(state),
      scores: state.scores,
      scoresBySeat: state.scores,
      canAct: legal.length > 0,
      round: state.round,
      passDirection: state.passDirection,
      passedBySeat: state.pendingPasses.map((p) => p !== null),
      trickNumber: state.trickNumber,
      heartsBroken: state.heartsBroken,
      ledSuit: state.ledSuit,
      trick: state.trick,
      lastTrick: state.lastTrick,
      penaltyTaken: state.penaltyTaken,
      history: state.history,
      targetScore: state.targetScore,
      legalCardIds: legalCards.map((c) => c.id),
    };
  },

  outcome(state: HeartsState): Outcome | null {
    if (state.phase !== 'matchOver') return null;
    const min = Math.min(...state.scores);
    const winners = state.scores.map((s, i) => (s === min ? i : -1)).filter((i) => i >= 0);
    const names = winners.map((i) => state.players[i]?.name ?? 'Player').join(' & ');
    return {
      winners,
      byTeam: false,
      scores: state.scores,
      summary: {
        en: `${names} wins with the lowest score (${min})`,
        fa: `${names} با کمترین امتیاز (${min}) برنده شد`,
      },
    };
  },

  ai(state: HeartsState, seat: number, difficulty: Difficulty, rng: () => number): GameAction | null {
    const v = this.view(state, seat);
    if (v.legal.length === 0) return null;
    if (v.phase === 'roundOver') return { type: 'nextRound' };
    if (v.phase === 'passing') {
      if (v.passedBySeat[seat]) return null;
      return { type: 'pass', cardIds: choosePassCards(v.hand) };
    }
    if (v.phase !== 'playing' || v.turn !== seat) return null;
    const legalIds = new Set(v.legalCardIds);
    const legal = v.hand.filter((c) => legalIds.has(c.id));
    if (legal.length === 0) return null;
    if (difficulty === 'easy') {
      return { type: 'play', cardId: legal[Math.floor(rng() * legal.length)].id };
    }
    const sorted = legal.slice().sort((a, b) => a.value - b.value);
    if (v.trick.length === 0) {
      // Lead a low safe card.
      const nonHearts = sorted.filter((c) => c.suit !== 'hearts' && c.id !== 's_Q');
      return { type: 'play', cardId: (nonHearts[0] ?? sorted[0]).id };
    }
    const led = v.ledSuit!;
    const matching = sorted.filter((c) => c.suit === led);
    if (matching.length > 0) {
      const highInTrick = Math.max(...v.trick.filter((p) => p.card.suit === led).map((p) => p.card.value));
      const under = matching.filter((c) => c.value < highInTrick);
      if (under.length > 0) return { type: 'play', cardId: under[under.length - 1].id };
      // Last to play and no penalty in trick: shed highest safe card.
      const trickHasPenalty = v.trick.some((p) => isPenaltyCard(p.card));
      if (v.trick.length === 3 && !trickHasPenalty) {
        const safe = matching.filter((c) => c.id !== 's_Q');
        if (safe.length > 0) return { type: 'play', cardId: safe[safe.length - 1].id };
      }
      return { type: 'play', cardId: matching[0].id };
    }
    // Off-suit: dump Q♠ first, then highest heart, then highest card.
    const qs = sorted.find((c) => c.id === 's_Q');
    if (qs) return { type: 'play', cardId: qs.id };
    const hearts = sorted.filter((c) => c.suit === 'hearts');
    if (hearts.length > 0) return { type: 'play', cardId: hearts[hearts.length - 1].id };
    return { type: 'play', cardId: sorted[sorted.length - 1].id };
  },

  serialize: (state) => clone(state),
  deserialize: (data) => data as HeartsState,
};
