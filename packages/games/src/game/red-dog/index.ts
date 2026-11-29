/**
 * Red Dog (Yablon / Acey-Deucey) — 1–4 player casino spread & odds card game.
 *
 * Rules:
 *  - Across 5 deals, each player starts with a 1,000-chip bankroll (base ante 100).
 *  - Two boundary cards (`boundary[0]`, `boundary[1]`) are turned face-up.
 *  - Spread calculation (`redDogSpread`):
 *      • Consecutive ranks (`|v1 - v2| === 1`): Spread is `0` (automatic push!).
 *      • Equal ranks (`v1 === v2`): Pair! A 3rd card is drawn; if it makes Three
 *        of a Kind, players win an `11:1` bonus, otherwise push!
 *      • Non-consecutive (`|v1 - v2| >= 2`): Spread is `|v1 - v2| - 1` (`1..11` interior ranks).
 *  - On your turn, inspect the two boundary cards and either:
 *      • `double` (raise your 100 ante to 200 when the spread is wide!), OR
 *      • `stand` (keep your 100 ante).
 *  - A 3rd card (`thirdCard`) is revealed:
 *      • If `min(v1, v2) < thirdCard.value < max(v1, v2)`, players WIN according
 *        to the official Red Dog spread payout table:
 *          - Spread 1: `5:1`
 *          - Spread 2: `4:1`
 *          - Spread 3: `2:1`
 *          - Spread 4..11: `1:1`
 *      • Otherwise, players lose their wager!
 */
import type { Card } from '@cardarena/rules-engine';
import { buildDeck, clone, deriveRoundSeed } from '../../shared/cards.js';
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

export function redDogSpread(c1: Card, c2: Card): number {
  const diff = Math.abs(c1.value - c2.value);
  return diff <= 1 ? 0 : diff - 1;
}

export function redDogPayoutMultiplier(spread: number): number {
  if (spread === 1) return 5;
  if (spread === 2) return 4;
  if (spread === 3) return 2;
  if (spread >= 4) return 1;
  return 0;
}

export const RED_DOG_META: GameMeta = {
  id: 'red-dog',
  name: { en: 'Red Dog (Acey-Deucey)', fa: 'رد داگ (بین دو کارت)' },
  tagline: {
    en: 'Size up the spread, double your stake, and thread the third card between!',
    fa: 'فاصله دو کارت را بسنج، شرط را دو برابر کن و کارت سوم را بین آن دو بنشان!',
  },
  description: {
    en: 'The classic saloon probability game also known as Yablon and Acey-Deucey. Two boundary cards set the spread; raise your wager when the gap is wide or chase a 5:1 payout on a 1-rank spread!',
    fa: 'بازی کلاسیک کازینویی مبتنی بر احتمال. دو کارت مرزی رو می‌شوند؛ وقتی فاصله دو کارت زیاد است شرط خود را دو برابر کنید، یا در فاصله ۱ رتبه‌ای جایزه ۵ برابر بگیرید!',
  },
  rules: {
    en: [
      '1 to 4 players across 5 deals; each player starts with 1,000 chips (100 base ante per deal).',
      'Two boundary cards are dealt face-up; the Spread is the number of ranks strictly between them.',
      'Each player chooses to Stand (100 bet) or Double (200 bet) before the 3rd card is revealed.',
      'If the 3rd card falls strictly between the two boundary ranks, you win: Spread 1 pays 5:1, Spread 2 pays 4:1, Spread 3 pays 2:1, Spread 4+ pays 1:1!',
      'Consecutive boundary cards push automatically; equal boundary cards pay 11:1 if the 3rd card makes trips!',
    ],
    fa: [
      '۱ تا ۴ بازیکن در ۵ دور؛ هر بازیکن با ۱۰۰۰ ژتون اولیه (ورودی پایه ۱۰۰ ژتون).',
      'دو کارت مرزی رو می‌شوند؛ «اسپرد» تعداد رتبه‌های موجود بین این دو کارت است.',
      'هر بازیکن قبل از رو شدن کارت سوم تصمیم می‌گیرد بایستد (۱۰۰ ژتون) یا شرط را دوبرابر کند (۲۰۰ ژتون).',
      'اگر رتبه کارت سوم دقیقاً بین دو کارت مرزی قرار گیرد برنده می‌شوید: اسپرد ۱ ضریب ۵، اسپرد ۲ ضریب ۴، اسپرد ۳ ضریب ۲ و اسپرد ۴ به بالا ضریب ۱ دارد!',
      'بیشترین موجودی ژتون پس از ۵ دور برنده مسابقه است!',
    ],
  },
  minPlayers: 1,
  maxPlayers: 4,
  teamPlay: false,
  offline: true,
  online: true,
  difficulty: 1,
  accent: '#e76f51',
  minutes: 5,
  order: 35,
};

export interface RedDogState {
  readonly version: number;
  readonly players: readonly PlayerSpec[];
  readonly round: number;
  readonly totalRounds: number;
  readonly phase: 'deciding' | 'dealOver' | 'matchOver';
  readonly turn: number;
  readonly boundary: readonly [Card, Card];
  readonly thirdCard: Card;
  readonly doubled: readonly (boolean | null)[];
  readonly hands: readonly (readonly Card[])[];
  readonly scores: readonly number[];
  readonly seed: number | null;
}

export interface RedDogView extends BaseView {
  readonly round: number;
  readonly totalRounds: number;
  readonly boundary: readonly [Card, Card];
  readonly thirdCard: Card | null;
  readonly spread: number;
}

function dealRedDogRound(
  players: readonly PlayerSpec[],
  round: number,
  scores: readonly number[],
  seed: number | null,
  explicitDeck?: readonly Card[],
  version = 1,
): RedDogState {
  const deck = buildDeck(deriveRoundSeed(seed, round * 331), explicitDeck);
  return {
    version,
    players,
    round,
    totalRounds: 5,
    phase: 'deciding',
    turn: 0,
    boundary: [deck[0]!, deck[1]!],
    thirdCard: deck[2]!,
    doubled: players.map(() => null),
    hands: players.map(() => []),
    scores,
    seed,
  };
}

export const redDogGame: GameDefinition<RedDogState, RedDogView> = {
  meta: RED_DOG_META,

  create(options: CreateOptions): RedDogState {
    const count = options.players.length;
    if (count < 1 || count > 4) throw new Error('Red Dog requires 1 to 4 players');
    return dealRedDogRound(
      options.players,
      1,
      options.players.map(() => 1000),
      options.seed ?? null,
      options.deck,
      1,
    );
  },

  legalActions(state: RedDogState, seat: number): readonly GameAction[] {
    if (seat < 0 || seat >= state.players.length) return [];
    if (state.phase === 'dealOver') return [{ type: 'nextDeal' }];
    if (state.phase !== 'deciding' || state.turn !== seat) return [];
    return [{ type: 'stand' }, { type: 'double' }];
  },

  act(state: RedDogState, seat: number, action: GameAction): ApplyResult<RedDogState> {
    if (seat < 0 || seat >= state.players.length) return fail('INVALID_SEAT', 'Invalid seat index');
    if (state.phase === 'matchOver') return fail('GAME_OVER', 'The match has already finished');

    if (action.type === 'nextDeal' || action.type === 'nextRound') {
      if (state.phase !== 'dealOver') return fail('WRONG_PHASE', 'Deal is not over');
      return ok(
        dealRedDogRound(
          state.players,
          state.round + 1,
          state.scores,
          state.seed,
          undefined,
          state.version + 1,
        ),
        [{ type: 'redDog.nextDeal', round: state.round + 1 }],
      );
    }

    if (state.phase !== 'deciding') return fail('WRONG_PHASE', 'Not in deciding phase');
    if (state.turn !== seat) return fail('NOT_YOUR_TURN', 'It is not your turn');
    if (action.type !== 'stand' && action.type !== 'double') {
      return fail('UNKNOWN_ACTION', `Unknown Red Dog action "${action.type}"`);
    }

    const isDouble = action.type === 'double';
    const doubled = state.doubled.map((d, i) => (i === seat ? isDouble : d));
    const count = state.players.length;

    if (seat + 1 < count) {
      return ok(
        {
          ...state,
          version: state.version + 1,
          doubled,
          turn: seat + 1,
        },
        [{ type: 'redDog.decided', seat, doubled: isDouble }],
      );
    }

    const [c1, c2] = state.boundary;
    const c3 = state.thirdCard;
    const low = Math.min(c1.value, c2.value);
    const high = Math.max(c1.value, c2.value);
    const spread = redDogSpread(c1, c2);

    const scores = state.scores.map((sc, idx) => {
      const stake = doubled[idx] ? 200 : 100;
      if (c1.value === c2.value) {
        return c3.value === c1.value ? sc + stake * 11 : sc;
      }
      if (spread === 0) return sc; // Consecutive push
      if (c3.value > low && c3.value < high) {
        return sc + stake * redDogPayoutMultiplier(spread);
      }
      return sc - stake;
    });

    const matchOver = state.round >= state.totalRounds;
    return ok(
      {
        ...state,
        version: state.version + 1,
        phase: matchOver ? 'matchOver' : 'dealOver',
        doubled,
        scores,
      },
      [{ type: 'redDog.resolved', scores }],
    );
  },

  outcome(state: RedDogState): Outcome | null {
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
        en: `${names} wins Red Dog with ${maxScore} chips!`,
        fa: `${names} با ${maxScore} ژتون برنده رد داگ شد!`,
      },
    };
  },

  view(state: RedDogState, seat: number): RedDogView {
    const legal = this.legalActions(state, seat);
    const spread = redDogSpread(state.boundary[0], state.boundary[1]);
    const thirdCard = state.phase === 'deciding' ? null : state.thirdCard;
    const status =
      state.phase === 'matchOver'
        ? this.outcome(state)!.summary
        : state.phase === 'dealOver'
          ? {
              en: `Deal ${state.round}/${state.totalRounds}: [${state.boundary[0].rank} .. ${state.boundary[1].rank}] → 3rd card ${state.thirdCard.rank}!`,
              fa: `دور ${state.round}/${state.totalRounds}: [${state.boundary[0].rank} تا ${state.boundary[1].rank}] ← کارت سوم ${state.thirdCard.rank}!`,
            }
          : {
              en: `Deal ${state.round}/${state.totalRounds} · Boundary [${state.boundary[0].rank} – ${state.boundary[1].rank}] (Spread ${spread}) · ${state.players[state.turn]?.name ?? ''} to Stand or Double`,
              fa: `دور ${state.round}/${state.totalRounds} · بازه [${state.boundary[0].rank} تا ${state.boundary[1].rank}] (فاصله ${spread}) · نوبت ${state.players[state.turn]?.name ?? ''}`,
            };

    return {
      gameId: 'red-dog',
      version: state.version,
      you: seat,
      turn: state.phase === 'deciding' ? state.turn : null,
      phase: state.phase,
      seats: state.players.map((p, idx) => ({
        seat: idx,
        name: p.name,
        isBot: p.isBot,
        handCount: 0,
        active: state.phase === 'deciding' && state.turn === idx,
        label: {
          en: `${state.scores[idx]} chips`,
          fa: `${state.scores[idx]} ژتون`,
        },
      })),
      hand: [],
      legal,
      status,
      outcome: this.outcome(state),
      scores: state.scores,
      canAct: legal.length > 0,
      round: state.round,
      totalRounds: state.totalRounds,
      boundary: state.boundary,
      thirdCard,
      spread,
    };
  },

  ai(state: RedDogState, seat: number, difficulty: Difficulty, rng: () => number): GameAction | null {
    const view = this.view(state, seat);
    if (view.legal.length === 0) return null;
    if (view.legal[0]!.type === 'nextDeal') return view.legal[0]!;
    if (difficulty === 'easy') {
      return view.legal[Math.floor(rng() * view.legal.length)]!;
    }
    // Optimal Red Dog strategy: double when spread >= 7 (favorable expectation > 50%)
    if (view.spread >= 7) {
      return { type: 'double' };
    }
    return { type: 'stand' };
  },

  serialize(state: RedDogState): unknown {
    return clone(state);
  },

  deserialize(data: unknown): RedDogState {
    return clone(data as RedDogState);
  },
};
