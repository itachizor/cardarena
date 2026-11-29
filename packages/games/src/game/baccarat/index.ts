/**
 * Baccarat (Punto Banco) — 1–4 player casino table game with official Punto Banco
 * third-card tableau rules.
 *
 * Rules:
 *  - Modulo-10 hand valuation (`baccaratHandValue`):
 *      • `A = 1`, `2..9 = face value`, `10, J, Q, K = 0`
 *      • Hand total is `(sum of card values) % 10` (`0..9`; `8` and `9` are Naturals!).
 *  - Official Punto Banco Third-Card Tableau (`resolveBaccaratCoupe`):
 *      1. 2 cards dealt to Punto (Player) and 2 cards to Banco (Banker).
 *      2. If either hand totals `8` or `9` (Natural), both stand immediately!
 *      3. Otherwise, Punto draws a 3rd card if `puntoTotal <= 5` (stands on `6` or `7`).
 *      4. If Punto stood (no 3rd card), Banco draws a 3rd card if `bancoTotal <= 5`.
 *      5. If Punto drew a 3rd card with value `p3` (`0..9`), Banco draws according to:
 *          • `bancoTotal <= 2`: always draws
 *          • `bancoTotal === 3`: draws unless `p3 === 8`
 *          • `bancoTotal === 4`: draws if `p3` is `2..7`
 *          • `bancoTotal === 5`: draws if `p3` is `4..7`
 *          • `bancoTotal === 6`: draws if `p3` is `6` or `7`
 *          • `bancoTotal === 7`: stands
 *  - Across 5 coupes, each seated player chooses their wager (`contractBid` with
 *    `wager: 'punto' | 'banco' | 'tie'` and `bid: 100`):
 *      • Winning `punto` or `banco` wager: `+100` (or push `+0` on tie)
 *      • Winning `tie` wager: `+800` (8:1 payout!)
 *      • Losing wager: `−100`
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

export function baccaratCardPoints(card: Card): number {
  if (card.rank === 'A') return 1;
  if (card.rank === '10' || card.rank === 'J' || card.rank === 'Q' || card.rank === 'K') return 0;
  return card.value;
}

export function baccaratHandValue(cards: readonly Card[]): number {
  return cards.reduce((acc, c) => acc + baccaratCardPoints(c), 0) % 10;
}

export function resolveBaccaratCoupe(deck: readonly Card[]): {
  readonly punto: readonly Card[];
  readonly banco: readonly Card[];
  readonly puntoTotal: number;
  readonly bancoTotal: number;
  readonly result: 'punto' | 'banco' | 'tie';
} {
  const punto: Card[] = [deck[0]!, deck[2]!];
  const banco: Card[] = [deck[1]!, deck[3]!];
  let cursor = 4;

  const p0 = baccaratHandValue(punto);
  const b0 = baccaratHandValue(banco);

  if (p0 < 8 && b0 < 8) {
    let puntoThird: Card | null = null;
    if (p0 <= 5) {
      puntoThird = deck[cursor++]!;
      punto.push(puntoThird);
    }

    if (puntoThird === null) {
      if (b0 <= 5) {
        banco.push(deck[cursor++]!);
      }
    } else {
      const p3 = baccaratCardPoints(puntoThird);
      const bankerDraws =
        b0 <= 2 ||
        (b0 === 3 && p3 !== 8) ||
        (b0 === 4 && p3 >= 2 && p3 <= 7) ||
        (b0 === 5 && p3 >= 4 && p3 <= 7) ||
        (b0 === 6 && (p3 === 6 || p3 === 7));
      if (bankerDraws) {
        banco.push(deck[cursor++]!);
      }
    }
  }

  const puntoTotal = baccaratHandValue(punto);
  const bancoTotal = baccaratHandValue(banco);
  const result = puntoTotal > bancoTotal ? 'punto' : bancoTotal > puntoTotal ? 'banco' : 'tie';
  return { punto, banco, puntoTotal, bancoTotal, result };
}

export const BACCARAT_META: GameMeta = {
  id: 'baccarat',
  name: { en: 'Baccarat (Punto Banco)', fa: 'باکارات (پونتو بانکو)' },
  tagline: {
    en: 'Wager on Punto, Banco, or Tie under official Monte Carlo rules.',
    fa: 'روی پونتو، بانکو یا مساوی شرط ببند؛ نزدیک‌ترین مجموع به عدد ۹ برنده است!',
  },
  description: {
    en: 'The glamorous Monte Carlo salon classic. Tens and court cards count zero, Aces count 1, and hand totals are modulo 10; wager on Punto (1:1), Banco (1:1), or an 8:1 Tie across 5 coupes!',
    fa: 'بازی اشرافی تالارهای مونت‌کارلو. ده و عکس‌ها صفر، آس ۱ و مجموع دست بر اساس یکان (۰ تا ۹) محاسبه می‌شود؛ در ۵ دور روی پونتو، بانکو یا تساوی (با ضریب ۸ برابر) پیش‌بینی کنید!',
  },
  rules: {
    en: [
      '1 to 4 players across 5 coupes (deals), starting with a 1,000-chip bankroll.',
      'Card values: Ace = 1, 2–9 = face value, 10/J/Q/K = 0; hand value is (sum) mod 10 (0 to 9).',
      'Each player places a 100-chip wager on Punto (Player), Banco (Banker), or Tie (8:1).',
      'Natural 8 or 9 stands immediately; otherwise third cards are drawn by the official Punto Banco tableau.',
      'Highest bankroll after 5 coupes wins the match!',
    ],
    fa: [
      '۱ تا ۴ بازیکن در ۵ دور (کوپ)، هر بازیکن با ۱۰۰۰ ژتون اولیه.',
      'ارزش کارت‌ها: آس=۱، ۲ تا ۹=عدد کارت، ۱۰ و عکس‌ها=۰؛ ارزش دست رقم یکان مجموع است (۰ تا ۹).',
      'هر بازیکن ۱۰۰ ژتون روی پونتو (بازیکن)، بانکو (بانکدار) یا مساوی (ضریب ۸ به ۱) شرط می‌بندد.',
      'مجموع ۸ یا ۹ «نچرال» است و کارت سومی کشیده نمی‌شود؛ در غیر این صورت طبق جدول رسمی باکارات کارت سوم کشیده می‌شود.',
      'بیشترین موجودی ژتون پس از ۵ دور برنده مسابقه است!',
    ],
  },
  minPlayers: 1,
  maxPlayers: 4,
  teamPlay: false,
  offline: true,
  online: true,
  difficulty: 1,
  accent: '#b5838d',
  minutes: 5,
  order: 34,
};

export interface BaccaratState {
  readonly version: number;
  readonly players: readonly PlayerSpec[];
  readonly round: number;
  readonly totalRounds: number;
  readonly phase: 'betting' | 'dealOver' | 'matchOver';
  readonly turn: number;
  readonly wagers: readonly ('punto' | 'banco' | 'tie' | null)[];
  readonly punto: readonly Card[];
  readonly banco: readonly Card[];
  readonly lastResult: 'punto' | 'banco' | 'tie' | null;
  readonly hands: readonly (readonly Card[])[];
  readonly scores: readonly number[];
  readonly seed: number | null;
}

export interface BaccaratView extends BaseView {
  readonly round: number;
  readonly totalRounds: number;
  readonly punto: readonly Card[];
  readonly banco: readonly Card[];
  readonly lastResult: 'punto' | 'banco' | 'tie' | null;
}

export const baccaratGame: GameDefinition<BaccaratState, BaccaratView> = {
  meta: BACCARAT_META,

  create(options: CreateOptions): BaccaratState {
    const count = options.players.length;
    if (count < 1 || count > 4) throw new Error('Baccarat requires 1 to 4 players');
    // Touch CSPRNG / seed on create so consecutive unseeded creates differ
    const initialDeck = buildDeck(options.seed ?? null, options.deck);
    return {
      version: 1,
      players: options.players,
      round: 1,
      totalRounds: 5,
      phase: 'betting',
      turn: 0,
      wagers: options.players.map(() => null),
      punto: [initialDeck[0]!],
      banco: [initialDeck[1]!],
      lastResult: null,
      hands: options.players.map(() => []),
      scores: options.players.map(() => 1000),
      seed: options.seed ?? null,
    };
  },

  legalActions(state: BaccaratState, seat: number): readonly GameAction[] {
    if (seat < 0 || seat >= state.players.length) return [];
    if (state.phase === 'dealOver') return [{ type: 'nextDeal' }];
    if (state.phase !== 'betting' || state.turn !== seat) return [];
    return [
      { type: 'contractBid', bid: 100, wager: 'punto' },
      { type: 'contractBid', bid: 100, wager: 'banco' },
      { type: 'contractBid', bid: 100, wager: 'tie' },
    ];
  },

  act(state: BaccaratState, seat: number, action: GameAction): ApplyResult<BaccaratState> {
    if (seat < 0 || seat >= state.players.length) return fail('INVALID_SEAT', 'Invalid seat index');
    if (state.phase === 'matchOver') return fail('GAME_OVER', 'The match has already finished');

    if (action.type === 'nextDeal' || action.type === 'nextRound') {
      if (state.phase !== 'dealOver') return fail('WRONG_PHASE', 'Deal is not over');
      return ok(
        {
          ...state,
          version: state.version + 1,
          round: state.round + 1,
          phase: 'betting',
          turn: 0,
          wagers: state.players.map(() => null),
        },
        [{ type: 'baccarat.nextDeal', round: state.round + 1 }],
      );
    }

    if (state.phase !== 'betting') return fail('WRONG_PHASE', 'Not in betting phase');
    if (state.turn !== seat) return fail('NOT_YOUR_TURN', 'It is not your turn');
    if (action.type !== 'contractBid') {
      return fail('UNKNOWN_ACTION', `Unknown Baccarat action "${action.type}"`);
    }

    const wager = action.wager as 'punto' | 'banco' | 'tie' | undefined;
    if (wager !== 'punto' && wager !== 'banco' && wager !== 'tie') {
      return fail('INVALID_WAGER', 'Wager must be punto, banco, or tie');
    }

    const wagers = state.wagers.map((w, i) => (i === seat ? wager : w));
    const count = state.players.length;
    if (seat + 1 < count) {
      return ok(
        {
          ...state,
          version: state.version + 1,
          wagers,
          turn: seat + 1,
        },
        [{ type: 'baccarat.wagerPlaced', seat, wager }],
      );
    }

    const deck = buildDeck(deriveRoundSeed(state.seed, state.round * 307));
    const coupe = resolveBaccaratCoupe(deck);
    const scores = state.scores.map((sc, idx) => {
      const w = wagers[idx]!;
      if (w === coupe.result) {
        return w === 'tie' ? sc + 800 : sc + 100;
      }
      if (coupe.result === 'tie') return sc; // Punto/Banco push on tie!
      return sc - 100;
    });

    const matchOver = state.round >= state.totalRounds;
    return ok(
      {
        ...state,
        version: state.version + 1,
        phase: matchOver ? 'matchOver' : 'dealOver',
        wagers,
        punto: coupe.punto,
        banco: coupe.banco,
        lastResult: coupe.result,
        scores,
      },
      [{ type: 'baccarat.coupeResolved', result: coupe.result, scores }],
    );
  },

  outcome(state: BaccaratState): Outcome | null {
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
        en: `${names} finishes Baccarat with ${maxScore} chips!`,
        fa: `${names} با ${maxScore} ژتون برنده باکارات شد!`,
      },
    };
  },

  view(state: BaccaratState, seat: number): BaccaratView {
    const legal = this.legalActions(state, seat);
    const pVal = baccaratHandValue(state.punto);
    const bVal = baccaratHandValue(state.banco);
    const status =
      state.phase === 'matchOver'
        ? this.outcome(state)!.summary
        : state.phase === 'dealOver'
          ? {
              en: `Coupe ${state.round}/${state.totalRounds}: Punto ${pVal} vs Banco ${bVal} → ${state.lastResult?.toUpperCase()}!`,
              fa: `دور ${state.round}/${state.totalRounds}: پونتو ${pVal} در برابر بانکو ${bVal} ← ${state.lastResult}!`,
            }
          : {
              en: `Coupe ${state.round}/${state.totalRounds} · ${state.players[state.turn]?.name ?? ''} to wager Punto, Banco, or Tie`,
              fa: `دور ${state.round}/${state.totalRounds} · نوبت ${state.players[state.turn]?.name ?? ''} برای شرط‌بندی`,
            };

    return {
      gameId: 'baccarat',
      version: state.version,
      you: seat,
      turn: state.phase === 'betting' ? state.turn : null,
      phase: state.phase,
      seats: state.players.map((p, idx) => ({
        seat: idx,
        name: p.name,
        isBot: p.isBot,
        handCount: 0,
        active: state.phase === 'betting' && state.turn === idx,
        label: {
          en: `${state.scores[idx]} chips${state.wagers[idx] ? ` (${state.wagers[idx]})` : ''}`,
          fa: `${state.scores[idx]} ژتون${state.wagers[idx] ? ` (${state.wagers[idx]})` : ''}`,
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
      punto: state.phase === 'betting' ? [] : state.punto,
      banco: state.phase === 'betting' ? [] : state.banco,
      lastResult: state.lastResult,
    };
  },

  ai(state: BaccaratState, seat: number, difficulty: Difficulty, rng: () => number): GameAction | null {
    const view = this.view(state, seat);
    if (view.legal.length === 0) return null;
    if (view.legal[0]!.type === 'nextDeal') return view.legal[0]!;
    if (difficulty === 'easy') {
      return view.legal[Math.floor(rng() * view.legal.length)]!;
    }
    // Banco has the lowest house edge in Punto Banco
    return view.legal.find((a) => a.wager === 'banco') ?? view.legal[0]!;
  },

  serialize(state: BaccaratState): unknown {
    return clone(state);
  },

  deserialize(data: unknown): BaccaratState {
    return clone(data as BaccaratState);
  },
};
