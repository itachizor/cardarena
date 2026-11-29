/**
 * Skat — Germany’s classic 3-player 32-card 1v2 solo-declarer trick-taking game.
 *
 * Rules:
 *  - 32-card deck (`7, 8, 9, 10, J, Q, K, A` in all 4 suits).
 *  - 10 cards dealt to each of the 3 players plus a 2-card Skat (widow).
 *  - Permanent Top Trumps (Buben / Jacks): all 4 Jacks belong to the TRUMP SUIT
 *    regardless of their printed suit and always rank at the very top:
 *      `J♣ (Kreuz) > J♠ (Pik) > J♥ (Herz) > J♦ (Karo) > A > 10 > K > Q > 9 > 8 > 7`
 *  - Card point values (120 total across deck):
 *      `A = 11`, `10 = 10`, `K = 4`, `Q = 3`, `J = 2`, `9/8/7 = 0`.
 *  - Seat `(round - 1) % 3` is the Soloist (declarer), declares the trump suit,
 *    receives the 2-card Skat points, and plays 1-vs-2 against the two defenders!
 *  - To win the deal, the Soloist must capture at least `61` out of `120` points:
 *      • `>= 61` pts: Soloist scores `+50` (or `+75` for Schneider `>= 90` pts);
 *      • `< 61` pts: Soloist loses `−50`, and each defender scores `+40`!
 */
import type { Card, Suit } from '@cardarena/rules-engine';
import { SUITS, suitSymbol } from '@cardarena/rules-engine';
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

const SKAT_RANKS = new Set(['7', '8', '9', '10', 'J', 'Q', 'K', 'A']);

export function skatCardPoints(card: Card): number {
  switch (card.rank) {
    case 'A':
      return 11;
    case '10':
      return 10;
    case 'K':
      return 4;
    case 'Q':
      return 3;
    case 'J':
      return 2;
    default:
      return 0;
  }
}

export function skatEffectiveSuit(card: Card, trump: Suit): Suit {
  if (card.rank === 'J') return trump;
  return card.suit;
}

export function skatCardPower(card: Card, ledSuit: Suit, trump: Suit): number {
  if (card.rank === 'J') {
    const jackOrder: Record<Suit, number> = {
      diamonds: 201,
      hearts: 202,
      spades: 203,
      clubs: 204,
    };
    return jackOrder[card.suit];
  }
  const rankOrder = ['7', '8', '9', 'Q', 'K', '10', 'A'];
  const base = rankOrder.indexOf(card.rank);
  if (card.suit === trump) return 100 + base;
  if (card.suit === ledSuit) return 50 + base;
  return base;
}

export const SKAT_META: GameMeta = {
  id: 'skat',
  name: { en: 'Skat', fa: 'اسکات' },
  tagline: {
    en: '3-player 1v2 German classic where the four Jacks rule.',
    fa: 'بازی کلاسیک ۳ نفره آلمانی (۱ در برابر ۲) با فرمانروایی چهار سرباز.',
  },
  description: {
    en: 'The 200-year-old German 3-player masterpiece. All four Jacks (J♣ > J♠ > J♥ > J♦) are permanent top trumps; the Soloist claims the 2-card Skat and battles two defenders to reach 61 out of 120 points!',
    fa: 'شاهکار ۲۰۰ ساله آلمانی برای ۳ بازیکن. هر چهار سرباز (گشنیز > پیک > دل > خشت) بالاترین کارت‌های حکم هستند؛ بازیکن تک‌رو به تنهایی در برابر دو مدافع برای رسیدن به ۶۱ امتیاز از ۱۲۰ می‌جنگد!',
  },
  rules: {
    en: [
      '32-card deck (7 through Ace), 3 players, 10 cards each plus a 2-card Skat.',
      'All four Jacks belong to the trump suit and rank J♣ > J♠ > J♥ > J♦ above A > 10 > K > Q > 9 > 8 > 7.',
      'Card point values (120 total): A = 11, 10 = 10, K = 4, Q = 3, J = 2, 9/8/7 = 0.',
      'The Soloist declares trump, claims the 2-card Skat points, and plays 1-vs-2 against the two defenders.',
      'Capturing 61+ points wins the Soloist +50 (+75 for 90+ Schneider); falling short costs −50 and awards defenders +40.',
    ],
    fa: [
      'دسته ۳۲ کارتی (۷ تا آس)، ۳ بازیکن، هر نفر ۱۰ کارت به‌علاوه ۲ کارت اسکات.',
      'هر چهار سرباز همیشه جزء خال حکم محسوب می‌شوند (J♣ > J♠ > J♥ > J♦) و بالاتر از آس و ده قرار دارند.',
      'ارزش کارت‌ها (مجموع ۱۲۰ امتیاز): آس=۱۱، ده=۱۰، شاه=۴، بی‌بی=۳، سرباز=۲.',
      'بازیکن تک‌رو خال حکم را اعلام کرده، امتیاز ۲ کارت اسکات را می‌گیرد و ۱ در برابر ۲ رقابت می‌کند.',
      'کسب حداقل ۶۱ امتیاز ۵۰+ امتیاز (و ۹۰ امتیاز به بالا ۷۵+) به تک‌رو می‌دهد؛ کمتر از ۶۱ امتیاز ۵۰− جریمه دارد.',
    ],
  },
  minPlayers: 3,
  maxPlayers: 3,
  teamPlay: false,
  offline: true,
  online: true,
  difficulty: 3,
  accent: '#6c584c',
  minutes: 10,
  order: 18,
};

export interface SkatPlay {
  readonly seat: number;
  readonly card: Card;
}

export interface SkatState {
  readonly version: number;
  readonly players: readonly PlayerSpec[];
  readonly round: number;
  readonly totalRounds: number;
  readonly soloist: number;
  readonly phase: 'declaringTrump' | 'playing' | 'roundOver' | 'matchOver';
  readonly trumpSuit: Suit | null;
  readonly turn: number;
  readonly ledSuit: Suit | null;
  readonly skatPoints: number;
  readonly hands: readonly [readonly Card[], readonly Card[], readonly Card[]];
  readonly trick: readonly SkatPlay[];
  readonly lastTrick: { readonly plays: readonly SkatPlay[]; readonly winner: number } | null;
  readonly soloistPoints: number;
  readonly defenderPoints: number;
  readonly tricksPlayed: number;
  readonly scores: readonly [number, number, number];
  readonly seed: number | null;
}

export interface SkatView extends BaseView {
  readonly round: number;
  readonly totalRounds: number;
  readonly soloist: number;
  readonly trumpSuit: Suit | null;
  readonly soloistPoints: number;
  readonly defenderPoints: number;
  readonly trick: readonly SkatPlay[];
  readonly lastTrick: { readonly plays: readonly SkatPlay[]; readonly winner: number } | null;
}

function dealSkatRound(
  players: readonly PlayerSpec[],
  round: number,
  scores: readonly [number, number, number],
  seed: number | null,
  explicitDeck?: readonly Card[],
  version = 1,
): SkatState {
  const full = buildDeck(deriveRoundSeed(seed, round * 211), explicitDeck);
  const deck32 = full.filter((c) => SKAT_RANKS.has(c.rank));
  const hands: [Card[], Card[], Card[]] = [[], [], []];
  for (let i = 0; i < 30; i += 1) {
    hands[i % 3]!.push(deck32[i]!);
  }
  const skat = deck32.slice(30, 32);
  const skatPoints = skat.reduce((acc, c) => acc + skatCardPoints(c), 0);
  const soloist = (round - 1) % 3;
  return {
    version,
    players,
    round,
    totalRounds: 3,
    soloist,
    phase: 'declaringTrump',
    trumpSuit: null,
    turn: soloist,
    ledSuit: null,
    skatPoints,
    hands: hands.map((h) => sortHand(h)) as unknown as SkatState['hands'],
    trick: [],
    lastTrick: null,
    soloistPoints: skatPoints,
    defenderPoints: 0,
    tricksPlayed: 0,
    scores,
    seed,
  };
}

function resolveSkatTrick(plays: readonly SkatPlay[], trump: Suit): number {
  const led = skatEffectiveSuit(plays[0]!.card, trump);
  let best = plays[0]!;
  let bestP = skatCardPower(best.card, led, trump);
  for (let i = 1; i < plays.length; i += 1) {
    const p = plays[i]!;
    const pw = skatCardPower(p.card, led, trump);
    if (pw > bestP) {
      best = p;
      bestP = pw;
    }
  }
  return best.seat;
}

export const skatGame: GameDefinition<SkatState, SkatView> = {
  meta: SKAT_META,

  create(options: CreateOptions): SkatState {
    if (options.players.length !== 3) throw new Error('Skat requires exactly 3 players');
    return dealSkatRound(options.players, 1, [0, 0, 0], options.seed ?? null, options.deck, 1);
  },

  legalActions(state: SkatState, seat: number): readonly GameAction[] {
    if (seat < 0 || seat >= 3) return [];
    if (state.phase === 'roundOver') return [{ type: 'nextRound' }];
    if (state.turn !== seat) return [];

    if (state.phase === 'declaringTrump') {
      return SUITS.map((suit) => ({ type: 'declareTrump', suit }));
    }

    if (state.phase === 'playing' && state.trumpSuit) {
      const hand = state.hands[seat];
      if (!state.ledSuit) return hand.map((c) => ({ type: 'playCard', cardId: c.id }));
      const suited = hand.filter((c) => skatEffectiveSuit(c, state.trumpSuit!) === state.ledSuit);
      return (suited.length > 0 ? suited : hand).map((c) => ({ type: 'playCard', cardId: c.id }));
    }

    return [];
  },

  act(state: SkatState, seat: number, action: GameAction): ApplyResult<SkatState> {
    if (seat < 0 || seat >= 3) return fail('INVALID_SEAT', 'Invalid seat index');
    if (state.phase === 'matchOver') return fail('GAME_OVER', 'The match has already finished');

    if (action.type === 'nextRound') {
      if (state.phase !== 'roundOver') return fail('WRONG_PHASE', 'Round is still in progress');
      return ok(
        dealSkatRound(state.players, state.round + 1, state.scores, state.seed, undefined, state.version + 1),
        [{ type: 'skat.roundStarted', round: state.round + 1 }],
      );
    }

    if (state.turn !== seat) return fail('NOT_YOUR_TURN', 'It is not your turn');

    if (state.phase === 'declaringTrump') {
      if (action.type !== 'declareTrump') return fail('WRONG_PHASE', 'Soloist must declare trump');
      const suit = String(action.suit ?? '') as Suit;
      if (!SUITS.includes(suit)) return fail('INVALID_SUIT', 'Invalid trump suit');
      return ok(
        {
          ...state,
          version: state.version + 1,
          phase: 'playing',
          trumpSuit: suit,
          turn: state.soloist,
        },
        [{ type: 'skat.trumpDeclared', suit }],
      );
    }

    if (action.type !== 'playCard' && action.type !== 'play') {
      return fail('UNKNOWN_ACTION', `Unknown Skat action "${action.type}"`);
    }
    if (state.phase !== 'playing' || !state.trumpSuit) return fail('WRONG_PHASE', 'Not in playing phase');

    const cardId = String(action.cardId ?? '');
    const hand = state.hands[seat];
    if (!hasCard(hand, cardId)) return fail('CARD_NOT_IN_HAND', 'Card is not in your hand');
    const legal = this.legalActions(state, seat);
    if (!legal.some((a) => a.cardId === cardId)) {
      return fail('MUST_FOLLOW_SUIT', `Must follow effective suit ${state.ledSuit}`);
    }

    const card = hand.find((c) => c.id === cardId)!;
    const nextHands = state.hands.map((h, i) => (i === seat ? removeCard(h, cardId) : h)) as unknown as SkatState['hands'];
    const trick = [...state.trick, { seat, card }];
    const ledSuit = state.ledSuit ?? skatEffectiveSuit(card, state.trumpSuit);

    if (trick.length < 3) {
      return ok(
        {
          ...state,
          version: state.version + 1,
          hands: nextHands,
          trick,
          ledSuit,
          turn: (seat + 1) % 3,
        },
        [{ type: 'skat.cardPlayed', seat, cardId }],
      );
    }

    const winner = resolveSkatTrick(trick, state.trumpSuit);
    const pts = trick.reduce((acc, p) => acc + skatCardPoints(p.card), 0);
    const soloistPoints = winner === state.soloist ? state.soloistPoints + pts : state.soloistPoints;
    const defenderPoints = winner !== state.soloist ? state.defenderPoints + pts : state.defenderPoints;
    const tricksPlayed = state.tricksPlayed + 1;

    if (tricksPlayed < 10) {
      return ok(
        {
          ...state,
          version: state.version + 1,
          hands: nextHands,
          trick: [],
          ledSuit: null,
          lastTrick: { plays: trick, winner },
          soloistPoints,
          defenderPoints,
          tricksPlayed,
          turn: winner,
        },
        [{ type: 'skat.trickWon', winner, soloistPoints, defenderPoints }],
      );
    }

    const scores: [number, number, number] = [state.scores[0], state.scores[1], state.scores[2]];
    if (soloistPoints >= 90) {
      scores[state.soloist] += 75;
    } else if (soloistPoints >= 61) {
      scores[state.soloist] += 50;
    } else {
      scores[state.soloist] -= 50;
      for (let s = 0; s < 3; s += 1) {
        if (s !== state.soloist) scores[s] += 40;
      }
    }

    const matchOver = state.round >= state.totalRounds;
    return ok(
      {
        ...state,
        version: state.version + 1,
        phase: matchOver ? 'matchOver' : 'roundOver',
        hands: nextHands,
        trick: [],
        ledSuit: null,
        lastTrick: { plays: trick, winner },
        soloistPoints,
        defenderPoints,
        tricksPlayed,
        scores,
        turn: winner,
      },
      [{ type: 'skat.roundEnded', scores, soloistPoints, defenderPoints }],
    );
  },

  outcome(state: SkatState): Outcome | null {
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
        en: `${names} wins Skat with ${maxScore} points!`,
        fa: `${names} با ${maxScore} امتیاز برنده اسکات شد!`,
      },
    };
  },

  view(state: SkatState, seat: number): SkatView {
    const hand = seat >= 0 && seat < 3 ? state.hands[seat] : [];
    const legal = this.legalActions(state, seat);
    const sym = state.trumpSuit ? suitSymbol(state.trumpSuit) : '?';
    const status =
      state.phase === 'matchOver'
        ? this.outcome(state)!.summary
        : state.phase === 'declaringTrump'
          ? {
              en: `Soloist ${state.players[state.soloist]?.name ?? ''} choosing Skat trump suit…`,
              fa: `تک‌رو (${state.players[state.soloist]?.name ?? ''}) در حال انتخاب خال حکم اسکات…`,
            }
          : state.phase === 'roundOver'
            ? {
                en: `Round ${state.round}/${state.totalRounds} complete · Soloist ${state.soloistPoints} – Defenders ${state.defenderPoints}`,
                fa: `پایان دور ${state.round}/${state.totalRounds} · تک‌رو ${state.soloistPoints} – مدافعان ${state.defenderPoints}`,
              }
            : {
                en: `Trump ${sym} + Jacks · Soloist ${state.soloistPoints}/61 · Defenders ${state.defenderPoints}`,
                fa: `حکم ${sym} + سربازها · تک‌رو ${state.soloistPoints}/۶۱ · مدافعان ${state.defenderPoints}`,
              };

    return {
      gameId: 'skat',
      version: state.version,
      you: seat,
      turn: state.phase === 'declaringTrump' || state.phase === 'playing' ? state.turn : null,
      phase: state.phase,
      seats: state.players.map((p, idx) => ({
        seat: idx,
        name: p.name,
        isBot: p.isBot,
        handCount: state.hands[idx].length,
        active: (state.phase === 'declaringTrump' || state.phase === 'playing') && state.turn === idx,
        label: {
          en: idx === state.soloist ? `Soloist (${state.soloistPoints}/61)` : `Defender (${state.defenderPoints})`,
          fa: idx === state.soloist ? `تک‌رو (${state.soloistPoints}/۶۱)` : `مدافع (${state.defenderPoints})`,
        },
      })),
      hand,
      legal,
      status,
      outcome: this.outcome(state),
      scores: state.scores,
      canAct: legal.length > 0,
      round: state.round,
      totalRounds: state.totalRounds,
      soloist: state.soloist,
      trumpSuit: state.trumpSuit,
      soloistPoints: state.soloistPoints,
      defenderPoints: state.defenderPoints,
      trick: state.trick,
      lastTrick: state.lastTrick,
    };
  },

  ai(state: SkatState, seat: number, difficulty: Difficulty, rng: () => number): GameAction | null {
    const view = this.view(state, seat);
    if (view.legal.length === 0) return null;
    if (view.legal[0]!.type === 'nextRound') return view.legal[0]!;

    if (view.phase === 'declaringTrump') {
      const counts = new Map<Suit, number>();
      for (const s of SUITS) counts.set(s, 0);
      for (const c of view.hand) {
        if (c.rank !== 'J') counts.set(c.suit, (counts.get(c.suit) ?? 0) + 1);
      }
      let best: Suit = 'clubs';
      let max = -1;
      for (const [s, cnt] of counts) {
        if (cnt > max) {
          max = cnt;
          best = s;
        }
      }
      return { type: 'declareTrump', suit: best };
    }

    if (difficulty === 'easy') {
      return view.legal[Math.floor(rng() * view.legal.length)]!;
    }
    const trump = view.trumpSuit ?? 'clubs';
    const led = trump;
    const legalIds = new Set(view.legal.map((a) => String(a.cardId)));
    const cards = view.hand
      .filter((c) => legalIds.has(c.id))
      .sort((a, b) => skatCardPower(a, led, trump) - skatCardPower(b, led, trump));
    if (cards.length === 0) return view.legal[0]!;
    return { type: 'playCard', cardId: cards[cards.length - 1]!.id };
  },

  serialize(state: SkatState): unknown {
    return clone(state);
  },

  deserialize(data: unknown): SkatState {
    return clone(data as SkatState);
  },
};
