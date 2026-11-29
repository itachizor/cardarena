/**
 * Tressette — classic Italian 4-player partnership 40-card trump-less point-trick game.
 *
 * Rules:
 *  - 40-card deck (`2, 3, 4, 5, 6, 7, J, Q, K, A` in all 4 suits), 10 cards per player.
 *  - NO TRUMP SUIT! The highest card of the led suit ALWAYS wins the trick.
 *  - Unique Tressette Rank Hierarchy (`3` and `2` outrank `A`!):
 *      `3 > 2 > A > K > Q > J > 7 > 6 > 5 > 4`
 *  - Fractional third-of-a-point ("figure") scoring (tracked in thirds, divided by 3 at round end):
 *      • Each `A`: `3/3` (`1` full point)
 *      • Each `3, 2, K, Q, J`: `1/3` point
 *      • Winning the 10th (last) trick ("rete"): `+3/3` (`1` full point)
 *      Total across deck = `(4 × 3 + 20 × 1 + 3) / 3 = 35 / 3` -> `11` whole points per deal!
 *  - First partnership to reach `targetScore` (default 21 points) wins.
 */
import type { Card, Suit } from '@cardarena/rules-engine';
import { buildDeck, clone, deriveRoundSeed, hasCard, removeCard, sortHand } from '../../shared/cards.js';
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

const TRESSETTE_RANKS = new Set(['2', '3', '4', '5', '6', '7', 'J', 'Q', 'K', 'A']);

export function tressetteRankPower(card: Card): number {
  const order = ['4', '5', '6', '7', 'J', 'Q', 'K', 'A', '2', '3'];
  return order.indexOf(card.rank);
}

/** Returns card value in thirds of a point (`A = 3`, `3/2/K/Q/J = 1`, others `0`). */
export function tressetteThirds(card: Card): number {
  if (card.rank === 'A') return 3;
  if (card.rank === '3' || card.rank === '2' || card.rank === 'K' || card.rank === 'Q' || card.rank === 'J') {
    return 1;
  }
  return 0;
}

export const TRESSETTE_META: GameMeta = {
  id: 'tressette',
  name: { en: 'Tressette', fa: 'ترسِت' },
  tagline: {
    en: 'No-trump Italian strategy where Threes and Twos rule.',
    fa: 'بازی بدون حکم ایتالیایی که در آن سه و دو قوی‌تر از آس هستند!',
  },
  description: {
    en: 'The aristocratic 40-card Italian partnership game played with no trump suit. Threes and Twos outrank Aces (3 > 2 > A > K > Q > J > 7..4); Aces are worth 1 point, court cards and 3s/2s are worth 1/3 point, and the final trick adds 1 point for 11 points per deal.',
    fa: 'بازی کلاسیک ۴۰ کارتی ایتالیایی بدون خال حکم. در هر خال، کارت ۳ قوی‌ترین و ۲ دومین کارت برتر (بالاتر از آس) است! آس ۱ امتیاز و کارت‌های ۳، ۲، شاه، بی‌بی و سرباز هرکدام یک‌سوم امتیاز دارند.',
  },
  rules: {
    en: [
      '40-card deck (2–7, J, Q, K, A), 4 players in 2 partnerships, 10 cards each.',
      'There is NO trump suit: only cards of the led suit can win a trick, and following suit is mandatory.',
      'Rank hierarchy in every suit: 3 (highest) > 2 > A > K > Q > J > 7 > 6 > 5 > 4.',
      'Scoring (11 pts per deal): each Ace = 1 pt (3/3), each 3/2/K/Q/J = 1/3 pt, plus +1 pt for winning the 10th trick.',
      'Whole points (thirds ÷ 3) are tallied at the end of each deal; first partnership to 21 points wins.',
    ],
    fa: [
      'دسته ۴۰ کارتی، چهار بازیکن در دو تیم (۰ و ۲ در برابر ۱ و ۳)، هر نفر ۱۰ کارت.',
      'این بازی خال حکم ندارد؛ فقط کارت‌های هم‌خال با خال زمینه می‌توانند دست را ببرند و پیروی از خال الزامی است.',
      'ترتیب قدرت در هر خال: ۳ (قوی‌ترین) > ۲ > آس > شاه > بی‌بی > سرباز > ۷ > ۶ > ۵ > ۴.',
      'امتیازدهی (۱۱ امتیاز در هر دور): هر آس ۱ امتیاز، هر ۳، ۲، شاه، بی‌بی و سرباز یک‌سوم امتیاز، و دست آخر ۱ امتیاز دارد.',
      'اولین تیمی که به ۲۱ امتیاز برسد برنده مسابقه است.',
    ],
  },
  minPlayers: 4,
  maxPlayers: 4,
  teamPlay: true,
  offline: true,
  online: true,
  difficulty: 2,
  accent: '#588157',
  minutes: 10,
  order: 20,
};

export interface TressettePlay {
  readonly seat: number;
  readonly card: Card;
}

export interface TressetteState {
  readonly version: number;
  readonly players: readonly PlayerSpec[];
  readonly targetScore: number;
  readonly round: number;
  readonly phase: 'playing' | 'roundOver' | 'matchOver';
  readonly turn: number;
  readonly ledSuit: Suit | null;
  readonly hands: readonly [readonly Card[], readonly Card[], readonly Card[], readonly Card[]];
  readonly trick: readonly TressettePlay[];
  readonly lastTrick: { readonly plays: readonly TressettePlay[]; readonly winner: number } | null;
  readonly thirdsByTeam: readonly [number, number];
  readonly tricksByTeam: readonly [number, number];
  readonly scores: readonly [number, number];
  readonly seed: number | null;
}

export interface TressetteView extends BaseView {
  readonly round: number;
  readonly targetScore: number;
  readonly ledSuit: Suit | null;
  readonly trick: readonly TressettePlay[];
  readonly lastTrick: { readonly plays: readonly TressettePlay[]; readonly winner: number } | null;
  readonly thirdsByTeam: readonly [number, number];
  readonly tricksByTeam: readonly [number, number];
}

function dealTressetteRound(
  players: readonly PlayerSpec[],
  round: number,
  scores: readonly [number, number],
  targetScore: number,
  seed: number | null,
  explicitDeck?: readonly Card[],
  version = 1,
): TressetteState {
  const full = buildDeck(deriveRoundSeed(seed, round * 251), explicitDeck);
  const deck40 = full.filter((c) => TRESSETTE_RANKS.has(c.rank));
  const hands: [Card[], Card[], Card[], Card[]] = [[], [], [], []];
  for (let i = 0; i < 40; i += 1) {
    hands[i % 4]!.push(deck40[i]!);
  }
  return {
    version,
    players,
    targetScore,
    round,
    phase: 'playing',
    turn: (round - 1) % 4,
    ledSuit: null,
    hands: hands.map((h) => sortHand(h)) as unknown as TressetteState['hands'],
    trick: [],
    lastTrick: null,
    thirdsByTeam: [0, 0],
    tricksByTeam: [0, 0],
    scores,
    seed,
  };
}

function resolveTressetteTrick(plays: readonly TressettePlay[]): number {
  const led = plays[0]!.card.suit;
  let best = plays[0]!;
  for (let i = 1; i < plays.length; i += 1) {
    const p = plays[i]!;
    if (p.card.suit === led && tressetteRankPower(p.card) > tressetteRankPower(best.card)) {
      best = p;
    }
  }
  return best.seat;
}

export const tressetteGame: GameDefinition<TressetteState, TressetteView> = {
  meta: TRESSETTE_META,

  create(options: CreateOptions): TressetteState {
    if (options.players.length !== 4) throw new Error('Tressette requires exactly 4 players');
    const targetScore = Number(options.targetScore ?? 21);
    return dealTressetteRound(options.players, 1, [0, 0], targetScore, options.seed ?? null, options.deck, 1);
  },

  legalActions(state: TressetteState, seat: number): readonly GameAction[] {
    if (seat < 0 || seat >= 4) return [];
    if (state.phase === 'roundOver') return [{ type: 'nextRound' }];
    if (state.phase !== 'playing' || state.turn !== seat) return [];
    const hand = state.hands[seat];
    if (!state.ledSuit) return hand.map((c) => ({ type: 'playCard', cardId: c.id }));
    const suited = hand.filter((c) => c.suit === state.ledSuit);
    return (suited.length > 0 ? suited : hand).map((c) => ({ type: 'playCard', cardId: c.id }));
  },

  act(state: TressetteState, seat: number, action: GameAction): ApplyResult<TressetteState> {
    if (seat < 0 || seat >= 4) return fail('INVALID_SEAT', 'Invalid seat index');
    if (state.phase === 'matchOver') return fail('GAME_OVER', 'The match has already finished');

    if (action.type === 'nextRound') {
      if (state.phase !== 'roundOver') return fail('WRONG_PHASE', 'Round is still in progress');
      return ok(
        dealTressetteRound(
          state.players,
          state.round + 1,
          state.scores,
          state.targetScore,
          state.seed,
          undefined,
          state.version + 1,
        ),
        [{ type: 'tressette.roundStarted', round: state.round + 1 }],
      );
    }

    if (action.type !== 'playCard' && action.type !== 'play') {
      return fail('UNKNOWN_ACTION', `Unknown Tressette action "${action.type}"`);
    }
    if (state.phase !== 'playing') return fail('WRONG_PHASE', 'Not in playing phase');
    if (state.turn !== seat) return fail('NOT_YOUR_TURN', 'It is not your turn');

    const cardId = String(action.cardId ?? '');
    const hand = state.hands[seat];
    if (!hasCard(hand, cardId)) return fail('CARD_NOT_IN_HAND', 'Card is not in your hand');
    const legal = this.legalActions(state, seat);
    if (!legal.some((a) => a.cardId === cardId)) {
      return fail('MUST_FOLLOW_SUIT', `Must follow ${state.ledSuit}`);
    }

    const card = hand.find((c) => c.id === cardId)!;
    const nextHands = state.hands.map((h, i) => (i === seat ? removeCard(h, cardId) : h)) as unknown as TressetteState['hands'];
    const trick = [...state.trick, { seat, card }];
    const ledSuit = state.ledSuit ?? card.suit;

    if (trick.length < 4) {
      return ok(
        {
          ...state,
          version: state.version + 1,
          hands: nextHands,
          trick,
          ledSuit,
          turn: (seat + 1) % 4,
        },
        [{ type: 'tressette.cardPlayed', seat, cardId }],
      );
    }

    const winner = resolveTressetteTrick(trick);
    const winningTeam = (winner % 2) as 0 | 1;
    const tricksByTeam: [number, number] = [state.tricksByTeam[0], state.tricksByTeam[1]];
    tricksByTeam[winningTeam] += 1;
    const totalTricks = tricksByTeam[0] + tricksByTeam[1];

    const trickThirds = trick.reduce((acc, p) => acc + tressetteThirds(p.card), 0) + (totalTricks === 10 ? 3 : 0);
    const thirdsByTeam: [number, number] = [state.thirdsByTeam[0], state.thirdsByTeam[1]];
    thirdsByTeam[winningTeam] += trickThirds;

    if (totalTricks < 10) {
      return ok(
        {
          ...state,
          version: state.version + 1,
          hands: nextHands,
          trick: [],
          ledSuit: null,
          lastTrick: { plays: trick, winner },
          thirdsByTeam,
          tricksByTeam,
          turn: winner,
        },
        [{ type: 'tressette.trickWon', winner, thirdsByTeam }],
      );
    }

    const scores: [number, number] = [
      state.scores[0] + Math.floor(thirdsByTeam[0] / 3),
      state.scores[1] + Math.floor(thirdsByTeam[1] / 3),
    ];
    const matchOver =
      (scores[0] >= state.targetScore || scores[1] >= state.targetScore) && scores[0] !== scores[1];

    return ok(
      {
        ...state,
        version: state.version + 1,
        phase: matchOver ? 'matchOver' : 'roundOver',
        hands: nextHands,
        trick: [],
        ledSuit: null,
        lastTrick: { plays: trick, winner },
        thirdsByTeam,
        tricksByTeam,
        scores,
        turn: winner,
      },
      [{ type: 'tressette.roundEnded', scores, thirdsByTeam }],
    );
  },

  outcome(state: TressetteState): Outcome | null {
    if (state.phase !== 'matchOver') return null;
    const winnerTeam = state.scores[0] >= state.scores[1] ? 0 : 1;
    return {
      winners: [winnerTeam],
      byTeam: true,
      scores: state.scores,
      summary: {
        en: `Team ${winnerTeam === 0 ? 'A' : 'B'} wins Tressette ${state.scores[0]}–${state.scores[1]}!`,
        fa: `تیم ${winnerTeam === 0 ? 'الف' : 'ب'} با امتیاز ${state.scores[0]}–${state.scores[1]} برنده ترسِت شد!`,
      },
    };
  },

  view(state: TressetteState, seat: number): TressetteView {
    const hand = seat >= 0 && seat < 4 ? state.hands[seat] : [];
    const legal = this.legalActions(state, seat);
    const pts0 = Math.floor(state.thirdsByTeam[0] / 3);
    const pts1 = Math.floor(state.thirdsByTeam[1] / 3);
    const status =
      state.phase === 'matchOver'
        ? this.outcome(state)!.summary
        : state.phase === 'roundOver'
          ? {
              en: `Round ${state.round} complete · Deal points ${pts0}–${pts1}`,
              fa: `پایان دور ${state.round} · امتیاز این دست ${pts0}–${pts1}`,
            }
          : {
              en: `No Trump (3 > 2 > A) · Deal points ${pts0}–${pts1} · ${state.players[state.turn]?.name ?? ''}'s turn`,
              fa: `بدون حکم (۳ > ۲ > آس) · امتیاز دست ${pts0}–${pts1} · نوبت ${state.players[state.turn]?.name ?? ''}`,
            };

    return {
      gameId: 'tressette',
      version: state.version,
      you: seat,
      turn: state.phase === 'playing' ? state.turn : null,
      phase: state.phase,
      seats: state.players.map((p, idx) => ({
        seat: idx,
        name: p.name,
        isBot: p.isBot,
        handCount: state.hands[idx].length,
        team: idx % 2,
        active: state.phase === 'playing' && state.turn === idx,
        label: {
          en: `Team ${idx % 2 === 0 ? 'A' : 'B'}`,
          fa: `تیم ${idx % 2 === 0 ? 'الف' : 'ب'}`,
        },
      })),
      hand,
      legal,
      status,
      outcome: this.outcome(state),
      scores: state.scores,
      canAct: legal.length > 0,
      round: state.round,
      targetScore: state.targetScore,
      ledSuit: state.ledSuit,
      trick: state.trick,
      lastTrick: state.lastTrick,
      thirdsByTeam: state.thirdsByTeam,
      tricksByTeam: state.tricksByTeam,
    };
  },

  ai(state: TressetteState, seat: number, difficulty: Difficulty, rng: () => number): GameAction | null {
    const view = this.view(state, seat);
    if (view.legal.length === 0) return null;
    if (view.legal[0]!.type === 'nextRound') return view.legal[0]!;
    if (difficulty === 'easy') {
      return view.legal[Math.floor(rng() * view.legal.length)]!;
    }
    const legalIds = new Set(view.legal.map((a) => String(a.cardId)));
    const cards = view.hand
      .filter((c) => legalIds.has(c.id))
      .sort((a, b) => tressetteRankPower(a) - tressetteRankPower(b));
    if (cards.length === 0) return view.legal[0]!;
    if (view.trick.length > 0) {
      const currentWinner = resolveTressetteTrick(view.trick);
      const partnerSeat = (seat + 2) % 4;
      if (currentWinner === partnerSeat && view.trick.length === 3) {
        return { type: 'playCard', cardId: cards[0]!.id };
      }
    }
    return { type: 'playCard', cardId: cards[cards.length - 1]!.id };
  },

  serialize(state: TressetteState): unknown {
    return clone(state);
  },

  deserialize(data: unknown): TressetteState {
    return clone(data as TressetteState);
  },
};
