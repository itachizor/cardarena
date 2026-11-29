/**
 * Belote — classic French 4-player partnership 32-card point-trick game (`7..A`).
 *
 * Rules:
 *  - 32-card deck (`7, 8, 9, 10, J, Q, K, A` in all 4 suits), 8 cards per player.
 *  - Inverted Trump Hierarchy:
 *      • In the TRUMP suit: `J (20 pts) > 9 (14 pts) > A (11 pts) > 10 (10 pts) > K (4 pts) > Q (3 pts) > 8 (0) > 7 (0)`
 *      • In NON-TRUMP suits: `A (11 pts) > 10 (10 pts) > K (4 pts) > Q (3 pts) > J (2 pts) > 9 (0) > 8 (0) > 7 (0)`
 *  - Total trick points per deal = 152 + 10 (Dix de Der for winning the 8th trick) = 162 pts.
 *  - Belote-Rebelote: holding both `K` and `Q` of the trump suit awards `+20` bonus points!
 *  - Mandatory follow-suit; if void in the led suit and an opponent currently holds
 *    the trick, a player MUST play a trump card if able (and overtrump if possible).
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

const BELOTE_RANKS = new Set(['7', '8', '9', '10', 'J', 'Q', 'K', 'A']);

export function beloteCardPoints(card: Card, trump: Suit): number {
  const isTrump = card.suit === trump;
  switch (card.rank) {
    case 'J':
      return isTrump ? 20 : 2;
    case '9':
      return isTrump ? 14 : 0;
    case 'A':
      return 11;
    case '10':
      return 10;
    case 'K':
      return 4;
    case 'Q':
      return 3;
    default:
      return 0;
  }
}

export function beloteCardPower(card: Card, ledSuit: Suit, trump: Suit): number {
  if (card.suit === trump) {
    const order = ['7', '8', 'Q', 'K', '10', 'A', '9', 'J'];
    return 100 + order.indexOf(card.rank);
  }
  if (card.suit === ledSuit) {
    const order = ['7', '8', '9', 'J', 'Q', 'K', '10', 'A'];
    return 50 + order.indexOf(card.rank);
  }
  return 0;
}

export const BELOTE_META: GameMeta = {
  id: 'belote',
  name: { en: 'Belote', fa: 'بلوت' },
  tagline: {
    en: 'French 32-card national classic with Jack-20 & Nine-14 trumps.',
    fa: 'بازی ملی ۳۲ کارتی فرانسه با سرباز ۲۰ و نه ۱۴ امتیازی در خال حکم.',
  },
  description: {
    en: 'France’s signature partnership trick-taking game. In the trump suit, the Jack (20 pts) and Nine (14 pts) leapfrog Ace and Ten; score +20 for Belote-Rebelote (King + Queen of trump) and +10 for Dix de Der!',
    fa: 'محبوب‌ترین بازی ورق کافه‌های فرانسه. در خال حکم، سرباز (۲۰ امتیاز) و نه (۱۴ امتیاز) قوی‌تر از آس و ده می‌شوند؛ جفت شاه و بی‌بی حکم ۲۰ امتیاز «بلوت» دارد!',
  },
  rules: {
    en: [
      '32-card deck (7 through Ace), 4 players in 2 partnerships, 8 cards each.',
      'Trump rank & points: J (20) > 9 (14) > A (11) > 10 (10) > K (4) > Q (3) > 8 (0) > 7 (0).',
      'Non-trump rank & points: A (11) > 10 (10) > K (4) > Q (3) > J (2) > 9 > 8 > 7 (0).',
      'Must follow suit; if void in the led suit while an opponent leads the trick, you must play a trump if able.',
      'Holding K + Q of trump awards +20 (Belote-Rebelote); winning the 8th trick awards +10 (Dix de Der). First to 300 wins.',
    ],
    fa: [
      'دسته ۳۲ کارتی (۷ تا آس)، چهار بازیکن در دو تیم، هر نفر ۸ کارت.',
      'ترتیب و امتیاز در خال حکم: سرباز (۲۰) > نه (۱۴) > آس (۱۱) > ده (۱۰) > شاه (۴) > بی‌بی (۳) > ۸ > ۷.',
      'ترتیب و امتیاز در خال غیرحکم: آس (۱۱) > ده (۱۰) > شاه (۴) > بی‌بی (۳) > سرباز (۲) > ۹ > ۸ > ۷.',
      'پیروی از خال زمینه الزامی است؛ در صورت نداشتن خال زمینه و برنده بودن حریف، بریدن با حکم اجباری است.',
      'داشتن شاه و بی‌بی حکم ۲۰ امتیاز بلوت و بردن دست هشتم ۱۰ امتیاز اضافه دارد. سقف پیروزی ۳۰۰ امتیاز است.',
    ],
  },
  minPlayers: 4,
  maxPlayers: 4,
  teamPlay: true,
  offline: true,
  online: true,
  difficulty: 3,
  accent: '#3a5a40',
  minutes: 10,
  order: 17,
};

export interface BelotePlay {
  readonly seat: number;
  readonly card: Card;
}

export interface BeloteState {
  readonly version: number;
  readonly players: readonly PlayerSpec[];
  readonly targetScore: number;
  readonly round: number;
  readonly phase: 'callingTrump' | 'playing' | 'roundOver' | 'matchOver';
  readonly trumpSuit: Suit | null;
  readonly takersTeam: 0 | 1 | null;
  readonly turn: number;
  readonly ledSuit: Suit | null;
  readonly hands: readonly [readonly Card[], readonly Card[], readonly Card[], readonly Card[]];
  readonly trick: readonly BelotePlay[];
  readonly lastTrick: { readonly plays: readonly BelotePlay[]; readonly winner: number } | null;
  readonly roundPoints: readonly [number, number];
  readonly tricksByTeam: readonly [number, number];
  readonly scores: readonly [number, number];
  readonly seed: number | null;
}

export interface BeloteView extends BaseView {
  readonly round: number;
  readonly targetScore: number;
  readonly trumpSuit: Suit | null;
  readonly takersTeam: 0 | 1 | null;
  readonly ledSuit: Suit | null;
  readonly trick: readonly BelotePlay[];
  readonly lastTrick: { readonly plays: readonly BelotePlay[]; readonly winner: number } | null;
  readonly roundPoints: readonly [number, number];
}

function dealBeloteRound(
  players: readonly PlayerSpec[],
  round: number,
  scores: readonly [number, number],
  targetScore: number,
  seed: number | null,
  explicitDeck?: readonly Card[],
  version = 1,
): BeloteState {
  const full = buildDeck(deriveRoundSeed(seed, round * 191), explicitDeck);
  const deck32 = full.filter((c) => BELOTE_RANKS.has(c.rank));
  const hands: [Card[], Card[], Card[], Card[]] = [[], [], [], []];
  for (let i = 0; i < 32; i += 1) {
    hands[i % 4]!.push(deck32[i]!);
  }
  const first = (round - 1) % 4;
  return {
    version,
    players,
    targetScore,
    round,
    phase: 'callingTrump',
    trumpSuit: null,
    takersTeam: null,
    turn: first,
    ledSuit: null,
    hands: hands.map((h) => sortHand(h)) as unknown as BeloteState['hands'],
    trick: [],
    lastTrick: null,
    roundPoints: [0, 0],
    tricksByTeam: [0, 0],
    scores,
    seed,
  };
}

function resolveBeloteTrick(plays: readonly BelotePlay[], trump: Suit): number {
  const led = plays[0]!.card.suit;
  let best = plays[0]!;
  let bestP = beloteCardPower(best.card, led, trump);
  for (let i = 1; i < plays.length; i += 1) {
    const p = plays[i]!;
    const pw = beloteCardPower(p.card, led, trump);
    if (pw > bestP) {
      best = p;
      bestP = pw;
    }
  }
  return best.seat;
}

function legalBeloteCards(state: BeloteState, seat: number): readonly Card[] {
  if (state.phase !== 'playing' || !state.trumpSuit || state.turn !== seat) return [];
  const hand = state.hands[seat];
  if (state.trick.length === 0 || !state.ledSuit) return hand;

  const trump = state.trumpSuit;
  const led = state.ledSuit;
  const suited = hand.filter((c) => c.suit === led);
  if (suited.length > 0) {
    if (led === trump) {
      const highestTrumpInTrick = Math.max(...state.trick.map((p) => beloteCardPower(p.card, led, trump)));
      const overtrumps = suited.filter((c) => beloteCardPower(c, led, trump) > highestTrumpInTrick);
      if (overtrumps.length > 0) return overtrumps;
    }
    return suited;
  }

  // Void in ledSuit: if opponent currently holds the trick, must trump if able
  const currentWinner = resolveBeloteTrick(state.trick, trump);
  const partnerIsWinning = currentWinner % 2 === seat % 2;
  const trumps = hand.filter((c) => c.suit === trump);
  if (!partnerIsWinning && trumps.length > 0) {
    const highestTrumpInTrick = Math.max(...state.trick.map((p) => beloteCardPower(p.card, led, trump)));
    const overtrumps = trumps.filter((c) => beloteCardPower(c, led, trump) > highestTrumpInTrick);
    return overtrumps.length > 0 ? overtrumps : trumps;
  }

  return hand;
}

export const beloteGame: GameDefinition<BeloteState, BeloteView> = {
  meta: BELOTE_META,

  create(options: CreateOptions): BeloteState {
    if (options.players.length !== 4) throw new Error('Belote requires exactly 4 players');
    const targetScore = Number(options.targetScore ?? 300);
    return dealBeloteRound(options.players, 1, [0, 0], targetScore, options.seed ?? null, options.deck, 1);
  },

  legalActions(state: BeloteState, seat: number): readonly GameAction[] {
    if (seat < 0 || seat >= 4) return [];
    if (state.phase === 'roundOver') return [{ type: 'nextRound' }];
    if (state.turn !== seat) return [];

    if (state.phase === 'callingTrump') {
      return SUITS.map((suit) => ({ type: 'declareTrump', suit }));
    }

    if (state.phase === 'playing') {
      return legalBeloteCards(state, seat).map((c) => ({ type: 'playCard', cardId: c.id }));
    }

    return [];
  },

  act(state: BeloteState, seat: number, action: GameAction): ApplyResult<BeloteState> {
    if (seat < 0 || seat >= 4) return fail('INVALID_SEAT', 'Invalid seat index');
    if (state.phase === 'matchOver') return fail('GAME_OVER', 'The match has already finished');

    if (action.type === 'nextRound') {
      if (state.phase !== 'roundOver') return fail('WRONG_PHASE', 'Round is still in progress');
      return ok(
        dealBeloteRound(
          state.players,
          state.round + 1,
          state.scores,
          state.targetScore,
          state.seed,
          undefined,
          state.version + 1,
        ),
        [{ type: 'belote.roundStarted', round: state.round + 1 }],
      );
    }

    if (state.turn !== seat) return fail('NOT_YOUR_TURN', 'It is not your turn');

    if (state.phase === 'callingTrump') {
      if (action.type !== 'declareTrump') return fail('WRONG_PHASE', 'Must declare trump suit');
      const suit = String(action.suit ?? '') as Suit;
      if (!SUITS.includes(suit)) return fail('INVALID_SUIT', 'Invalid trump suit');

      // Award Belote-Rebelote (+20) to whichever seat holds both K and Q of trump
      const roundPoints: [number, number] = [0, 0];
      for (let s = 0; s < 4; s += 1) {
        const h = state.hands[s]!;
        if (h.some((c) => c.suit === suit && c.rank === 'K') && h.some((c) => c.suit === suit && c.rank === 'Q')) {
          roundPoints[s % 2] += 20;
        }
      }

      return ok(
        {
          ...state,
          version: state.version + 1,
          phase: 'playing',
          trumpSuit: suit,
          takersTeam: (seat % 2) as 0 | 1,
          roundPoints,
        },
        [{ type: 'belote.trumpDeclared', seat, suit }],
      );
    }

    if (action.type !== 'playCard' && action.type !== 'play') {
      return fail('UNKNOWN_ACTION', `Unknown Belote action "${action.type}"`);
    }
    if (state.phase !== 'playing' || !state.trumpSuit) return fail('WRONG_PHASE', 'Not in playing phase');

    const cardId = String(action.cardId ?? '');
    const hand = state.hands[seat];
    if (!hasCard(hand, cardId)) return fail('CARD_NOT_IN_HAND', 'Card is not in your hand');
    const legal = legalBeloteCards(state, seat);
    if (!legal.some((c) => c.id === cardId)) {
      return fail('ILLEGAL_PLAY', 'Must follow Belote suit and overtrumping rules');
    }

    const card = hand.find((c) => c.id === cardId)!;
    const nextHands = state.hands.map((h, i) => (i === seat ? removeCard(h, cardId) : h)) as unknown as BeloteState['hands'];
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
        [{ type: 'belote.cardPlayed', seat, cardId }],
      );
    }

    const winner = resolveBeloteTrick(trick, state.trumpSuit);
    const winningTeam = (winner % 2) as 0 | 1;
    const tricksByTeam: [number, number] = [state.tricksByTeam[0], state.tricksByTeam[1]];
    tricksByTeam[winningTeam] += 1;
    const totalTricks = tricksByTeam[0] + tricksByTeam[1];

    const trickPts = trick.reduce((acc, p) => acc + beloteCardPoints(p.card, state.trumpSuit!), 0);
    const dixDeDer = totalTricks === 8 ? 10 : 0;
    const roundPoints: [number, number] = [state.roundPoints[0], state.roundPoints[1]];
    roundPoints[winningTeam] += trickPts + dixDeDer;

    if (totalTricks < 8) {
      return ok(
        {
          ...state,
          version: state.version + 1,
          hands: nextHands,
          trick: [],
          ledSuit: null,
          lastTrick: { plays: trick, winner },
          tricksByTeam,
          roundPoints,
          turn: winner,
        },
        [{ type: 'belote.trickWon', winner, roundPoints }],
      );
    }

    const takers = state.takersTeam ?? 0;
    const defenders = (1 - takers) as 0 | 1;
    const scores: [number, number] = [state.scores[0], state.scores[1]];
    if (roundPoints[takers] >= roundPoints[defenders] && roundPoints[takers] >= 82) {
      scores[0] += roundPoints[0];
      scores[1] += roundPoints[1];
    } else {
      // Dedans: defenders take all 162 trick points + any Belote bonus
      scores[defenders] += 162 + (roundPoints[0] + roundPoints[1] - 162);
    }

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
        tricksByTeam,
        roundPoints,
        scores,
        turn: winner,
      },
      [{ type: 'belote.roundEnded', scores, roundPoints }],
    );
  },

  outcome(state: BeloteState): Outcome | null {
    if (state.phase !== 'matchOver') return null;
    const winnerTeam = state.scores[0] >= state.scores[1] ? 0 : 1;
    return {
      winners: [winnerTeam],
      byTeam: true,
      scores: state.scores,
      summary: {
        en: `Team ${winnerTeam === 0 ? 'A' : 'B'} wins Belote ${state.scores[0]}–${state.scores[1]}!`,
        fa: `تیم ${winnerTeam === 0 ? 'الف' : 'ب'} با امتیاز ${state.scores[0]}–${state.scores[1]} برنده بلوت شد!`,
      },
    };
  },

  view(state: BeloteState, seat: number): BeloteView {
    const hand = seat >= 0 && seat < 4 ? state.hands[seat] : [];
    const legal = this.legalActions(state, seat);
    const sym = state.trumpSuit ? suitSymbol(state.trumpSuit) : '?';
    const status =
      state.phase === 'matchOver'
        ? this.outcome(state)!.summary
        : state.phase === 'callingTrump'
          ? {
              en: `${state.players[state.turn]?.name ?? ''} to choose the Belote trump suit`,
              fa: `نوبت ${state.players[state.turn]?.name ?? ''} برای انتخاب خال حکم بلوت`,
            }
          : state.phase === 'roundOver'
            ? {
                en: `Round ${state.round} complete · Points ${state.roundPoints[0]}–${state.roundPoints[1]}`,
                fa: `پایان دور ${state.round} · امتیاز ${state.roundPoints[0]}–${state.roundPoints[1]}`,
              }
            : {
                en: `Trump ${sym} · Points ${state.roundPoints[0]}–${state.roundPoints[1]} · ${state.players[state.turn]?.name ?? ''}'s turn`,
                fa: `حکم ${sym} · امتیاز ${state.roundPoints[0]}–${state.roundPoints[1]} · نوبت ${state.players[state.turn]?.name ?? ''}`,
              };

    return {
      gameId: 'belote',
      version: state.version,
      you: seat,
      turn: state.phase === 'callingTrump' || state.phase === 'playing' ? state.turn : null,
      phase: state.phase,
      seats: state.players.map((p, idx) => ({
        seat: idx,
        name: p.name,
        isBot: p.isBot,
        handCount: state.hands[idx].length,
        team: idx % 2,
        active: (state.phase === 'callingTrump' || state.phase === 'playing') && state.turn === idx,
        label: {
          en: state.takersTeam === idx % 2 ? 'Takers' : 'Defenders',
          fa: state.takersTeam === idx % 2 ? 'حاکم' : 'مدافع',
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
      trumpSuit: state.trumpSuit,
      takersTeam: state.takersTeam,
      ledSuit: state.ledSuit,
      trick: state.trick,
      lastTrick: state.lastTrick,
      roundPoints: state.roundPoints,
    };
  },

  ai(state: BeloteState, seat: number, difficulty: Difficulty, rng: () => number): GameAction | null {
    const view = this.view(state, seat);
    if (view.legal.length === 0) return null;
    if (view.legal[0]!.type === 'nextRound') return view.legal[0]!;

    if (view.phase === 'callingTrump') {
      let best: Suit = 'spades';
      let bestPts = -1;
      for (const s of SUITS) {
        const pts = view.hand.reduce((acc, c) => acc + beloteCardPoints(c, s), 0);
        if (pts > bestPts) {
          bestPts = pts;
          best = s;
        }
      }
      return { type: 'declareTrump', suit: best };
    }

    if (difficulty === 'easy') {
      return view.legal[Math.floor(rng() * view.legal.length)]!;
    }
    const trump = view.trumpSuit ?? 'spades';
    const led = view.ledSuit ?? trump;
    const legalIds = new Set(view.legal.map((a) => String(a.cardId)));
    const cards = view.hand
      .filter((c) => legalIds.has(c.id))
      .sort((a, b) => beloteCardPower(a, led, trump) - beloteCardPower(b, led, trump));
    if (cards.length === 0) return view.legal[0]!;
    return { type: 'playCard', cardId: cards[cards.length - 1]!.id };
  },

  serialize(state: BeloteState): unknown {
    return clone(state);
  },

  deserialize(data: unknown): BeloteState {
    return clone(data as BeloteState);
  },
};
