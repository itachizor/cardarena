/**
 * Euchre — 4-player partnership 24-card trick-taking game (`9, 10, J, Q, K, A`)
 * with Right Bower and Left Bower hierarchy.
 *
 * Rules:
 *  - 24-card deck (`9, 10, J, Q, K, A` of all 4 suits).
 *  - 5 cards dealt to each of the 4 players; top card of the 4-card kitty is
 *    turned face-up as the candidate trump card.
 *  - Trump calling: starting left of dealer, players may order up the turned
 *    trump suit (`declareTrump` with `upcard.suit`) or `pass`. If all 3 non-dealers
 *    pass, the dealer may call any suit (Stick-the-Dealer ensures every round starts).
 *  - Bower hierarchy in the trump suit:
 *      1. Right Bower (`J` of trump suit) — highest card in the game (rank power 100)
 *      2. Left Bower (`J` of same-color suit as trump) — belongs to the TRUMP SUIT
 *         for following suit and ranks second highest (rank power 99)
 *      3. `A > K > Q > 10 > 9` of trump.
 *  - Scoring per 5-trick round:
 *      • Makers winning 3 or 4 tricks: `+1` pt
 *      • Makers winning all 5 tricks (March): `+2` pts
 *      • Defenders winning 3+ tricks (Euchre): `+2` pts to defenders!
 *  - First partnership to `targetScore` (default 5 points) wins.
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

const EUCHRE_RANKS = new Set(['9', '10', 'J', 'Q', 'K', 'A']);

export const EUCHRE_META: GameMeta = {
  id: 'euchre',
  name: { en: 'Euchre', fa: 'یوکر' },
  tagline: {
    en: 'Command the Right and Left Bowers in 5-trick sprints.',
    fa: 'با سرباز راست و چپ در نبردهای سریع ۵ دستی پیروز شو.',
  },
  description: {
    en: 'Fast-paced 24-card partnership classic (9 through Ace). The Jack of trump (Right Bower) and the same-color Jack (Left Bower) rule the table; fail your contract and get Euchred for 2 points!',
    fa: 'بازی تیمی پرسرعت ۲۴ کارتی (۹ تا آس). سرباز حکم و سرباز هم‌رنگ آن دو کارت برتر میدان هستند؛ اگر تیم حاکم ۳ دست نگیرد، «یوکر» شده و حریف ۲ امتیاز می‌گیرد!',
  },
  rules: {
    en: [
      '24-card deck (9, 10, J, Q, K, A in all four suits), 5 cards per player.',
      'Players call trump from the upturned kitty card or pass; dealer must choose if all pass (Stick the Dealer).',
      'Right Bower (Jack of trump) is the highest trump; Left Bower (same-color Jack) counts as a trump card and ranks second!',
      'Players must follow the effective led suit (remembering the Left Bower is a trump).',
      'Makers score 1 pt for 3–4 tricks or 2 pts for all 5 (March); Defenders score 2 pts if they win 3+ tricks (Euchre). First to 5 wins.',
    ],
    fa: [
      'دسته ۲۴ کارتی (۹، ۱۰، سرباز، بی‌بی، شاه و آس در هر چهار خال)، هر بازیکن ۵ کارت.',
      'بازیکنان خال کارت رو شده را به عنوان حکم می‌پذیرند یا پاس می‌دهند؛ اگر همه پاس دهند دیلر خال حکم را انتخاب می‌کند.',
      'سرباز خال حکم (Right Bower) قوی‌ترین کارت و سرباز هم‌رنگ آن (Left Bower) دومین کارت حکم محسوب می‌شود.',
      'پیروی از خال مؤثر الزامی است (سرباز هم‌رنگ جزء خال حکم به شمار می‌رود).',
      'تیم حاکم با ۳ یا ۴ دست ۱ امتیاز و با هر ۵ دست ۲ امتیاز می‌گیرد؛ اگر مدافعان ۳ دست ببرند ۲ امتیاز (یوکر) می‌گیرند.',
    ],
  },
  minPlayers: 4,
  maxPlayers: 4,
  teamPlay: true,
  offline: true,
  online: true,
  difficulty: 2,
  accent: '#bc4749',
  minutes: 8,
  order: 13,
};

export function sameColorSuit(suit: Suit): Suit {
  switch (suit) {
    case 'spades':
      return 'clubs';
    case 'clubs':
      return 'spades';
    case 'hearts':
      return 'diamonds';
    case 'diamonds':
      return 'hearts';
  }
}

/** Effective suit of a card in Euchre given `trump`: Left Bower belongs to `trump`! */
export function euchreEffectiveSuit(card: Card, trump: Suit | null): Suit {
  if (trump && card.rank === 'J' && card.suit === sameColorSuit(trump)) {
    return trump;
  }
  return card.suit;
}

export function euchreCardPower(card: Card, ledSuit: Suit, trump: Suit): number {
  if (card.rank === 'J' && card.suit === trump) return 100; // Right Bower
  if (card.rank === 'J' && card.suit === sameColorSuit(trump)) return 99; // Left Bower
  const effSuit = euchreEffectiveSuit(card, trump);
  if (effSuit === trump) return 50 + card.value;
  if (effSuit === ledSuit) return 20 + card.value;
  return card.value;
}

export interface EuchrePlay {
  readonly seat: number;
  readonly card: Card;
}

export interface EuchreState {
  readonly version: number;
  readonly players: readonly PlayerSpec[];
  readonly targetScore: number;
  readonly round: number;
  readonly dealer: number;
  readonly phase: 'callingTrump' | 'playing' | 'roundOver' | 'matchOver';
  readonly upcard: Card;
  readonly trumpSuit: Suit | null;
  readonly makersTeam: 0 | 1 | null;
  readonly turn: number;
  readonly ledSuit: Suit | null;
  readonly hands: readonly [readonly Card[], readonly Card[], readonly Card[], readonly Card[]];
  readonly trick: readonly EuchrePlay[];
  readonly lastTrick: { readonly plays: readonly EuchrePlay[]; readonly winner: number } | null;
  readonly tricksByTeam: readonly [number, number];
  readonly scores: readonly [number, number];
  readonly seed: number | null;
}

export interface EuchreView extends BaseView {
  readonly round: number;
  readonly targetScore: number;
  readonly upcard: Card;
  readonly trumpSuit: Suit | null;
  readonly makersTeam: 0 | 1 | null;
  readonly ledSuit: Suit | null;
  readonly trick: readonly EuchrePlay[];
  readonly lastTrick: { readonly plays: readonly EuchrePlay[]; readonly winner: number } | null;
  readonly tricksByTeam: readonly [number, number];
}

function dealEuchreRound(
  players: readonly PlayerSpec[],
  round: number,
  scores: readonly [number, number],
  targetScore: number,
  seed: number | null,
  explicitDeck?: readonly Card[],
  version = 1,
): EuchreState {
  const full = buildDeck(deriveRoundSeed(seed, round * 157), explicitDeck);
  const deck24 = full.filter((c) => EUCHRE_RANKS.has(c.rank));
  const hands: [Card[], Card[], Card[], Card[]] = [[], [], [], []];
  for (let i = 0; i < 20; i += 1) {
    hands[i % 4]!.push(deck24[i]!);
  }
  const upcard = deck24[20]!;
  const dealer = (round - 1) % 4;
  return {
    version,
    players,
    targetScore,
    round,
    dealer,
    phase: 'callingTrump',
    upcard,
    trumpSuit: null,
    makersTeam: null,
    turn: (dealer + 1) % 4,
    ledSuit: null,
    hands: hands.map((h) => sortHand(h)) as unknown as EuchreState['hands'],
    trick: [],
    lastTrick: null,
    tricksByTeam: [0, 0],
    scores,
    seed,
  };
}

function resolveEuchreTrick(plays: readonly EuchrePlay[], trump: Suit): number {
  const led = euchreEffectiveSuit(plays[0]!.card, trump);
  let best = plays[0]!;
  let bestPower = euchreCardPower(best.card, led, trump);
  for (let i = 1; i < plays.length; i += 1) {
    const p = plays[i]!;
    const power = euchreCardPower(p.card, led, trump);
    if (power > bestPower) {
      best = p;
      bestPower = power;
    }
  }
  return best.seat;
}

export const euchreGame: GameDefinition<EuchreState, EuchreView> = {
  meta: EUCHRE_META,

  create(options: CreateOptions): EuchreState {
    if (options.players.length !== 4) throw new Error('Euchre requires exactly 4 players');
    const targetScore = Number(options.targetScore ?? 5);
    return dealEuchreRound(options.players, 1, [0, 0], targetScore, options.seed ?? null, options.deck, 1);
  },

  legalActions(state: EuchreState, seat: number): readonly GameAction[] {
    if (seat < 0 || seat >= state.players.length) return [];
    if (state.phase === 'roundOver') return [{ type: 'nextRound' }];
    if (state.turn !== seat) return [];

    if (state.phase === 'callingTrump') {
      if (seat === state.dealer) {
        return SUITS.map((suit) => ({ type: 'declareTrump', suit }));
      }
      return [
        { type: 'declareTrump', suit: state.upcard.suit },
        { type: 'pass' },
      ];
    }

    if (state.phase === 'playing' && state.trumpSuit) {
      const hand = state.hands[seat] ?? [];
      if (!state.ledSuit) {
        return hand.map((c) => ({ type: 'playCard', cardId: c.id }));
      }
      const suited = hand.filter((c) => euchreEffectiveSuit(c, state.trumpSuit) === state.ledSuit);
      const playable = suited.length > 0 ? suited : hand;
      return playable.map((c) => ({ type: 'playCard', cardId: c.id }));
    }

    return [];
  },

  act(state: EuchreState, seat: number, action: GameAction): ApplyResult<EuchreState> {
    if (seat < 0 || seat >= state.players.length) return fail('INVALID_SEAT', 'Invalid seat index');
    if (state.phase === 'matchOver') return fail('GAME_OVER', 'The match has already finished');

    if (action.type === 'nextRound') {
      if (state.phase !== 'roundOver') return fail('WRONG_PHASE', 'Round is still in progress');
      return ok(
        dealEuchreRound(
          state.players,
          state.round + 1,
          state.scores,
          state.targetScore,
          state.seed,
          undefined,
          state.version + 1,
        ),
        [{ type: 'euchre.roundStarted', round: state.round + 1 }],
      );
    }

    if (state.turn !== seat) return fail('NOT_YOUR_TURN', 'It is not your turn');

    if (state.phase === 'callingTrump') {
      if (action.type === 'pass') {
        if (seat === state.dealer) {
          return fail('STICK_THE_DEALER', 'Stick the Dealer: the dealer must declare a trump suit');
        }
        return ok(
          {
            ...state,
            version: state.version + 1,
            turn: (seat + 1) % 4,
          },
          [{ type: 'euchre.passed', seat }],
        );
      }
      if (action.type === 'declareTrump') {
        const suit = String(action.suit ?? '') as Suit;
        if (!SUITS.includes(suit)) return fail('INVALID_SUIT', 'Invalid trump suit');
        if (seat !== state.dealer && suit !== state.upcard.suit) {
          return fail('INVALID_SUIT', 'Non-dealer may only order up the upturned suit');
        }
        return ok(
          {
            ...state,
            version: state.version + 1,
            phase: 'playing',
            trumpSuit: suit,
            makersTeam: (seat % 2) as 0 | 1,
            turn: (state.dealer + 1) % 4,
          },
          [{ type: 'euchre.trumpDeclared', seat, suit }],
        );
      }
      return fail('UNKNOWN_ACTION', `Invalid action "${action.type}" during trump calling`);
    }

    if (action.type !== 'playCard' && action.type !== 'play') {
      return fail('UNKNOWN_ACTION', `Unknown Euchre action "${action.type}"`);
    }
    if (state.phase !== 'playing' || !state.trumpSuit) return fail('WRONG_PHASE', 'Not in playing phase');

    const cardId = String(action.cardId ?? '');
    const hand = state.hands[seat];
    if (!hasCard(hand, cardId)) return fail('CARD_NOT_IN_HAND', 'That card is not in your hand');
    const legal = this.legalActions(state, seat);
    if (!legal.some((a) => a.cardId === cardId)) {
      return fail('MUST_FOLLOW_SUIT', `You must follow effective suit ${state.ledSuit}`);
    }

    const card = hand.find((c) => c.id === cardId)!;
    const nextHands = state.hands.map((h, i) => (i === seat ? removeCard(h, cardId) : h)) as unknown as EuchreState['hands'];
    const trick = [...state.trick, { seat, card }];
    const ledSuit = state.ledSuit ?? euchreEffectiveSuit(card, state.trumpSuit);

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
        [{ type: 'euchre.cardPlayed', seat, cardId }],
      );
    }

    const winner = resolveEuchreTrick(trick, state.trumpSuit);
    const winningTeam = (winner % 2) as 0 | 1;
    const tricksByTeam: [number, number] = [state.tricksByTeam[0], state.tricksByTeam[1]];
    tricksByTeam[winningTeam] += 1;
    const totalTricks = tricksByTeam[0] + tricksByTeam[1];

    if (totalTricks < 5) {
      return ok(
        {
          ...state,
          version: state.version + 1,
          hands: nextHands,
          trick: [],
          ledSuit: null,
          lastTrick: { plays: trick, winner },
          tricksByTeam,
          turn: winner,
        },
        [{ type: 'euchre.trickWon', winner, tricksByTeam }],
      );
    }

    const makers = state.makersTeam ?? 0;
    const defenders = (1 - makers) as 0 | 1;
    const makersTricks = tricksByTeam[makers];
    const scores: [number, number] = [state.scores[0], state.scores[1]];
    if (makersTricks === 5) {
      scores[makers] += 2; // March
    } else if (makersTricks >= 3) {
      scores[makers] += 1;
    } else {
      scores[defenders] += 2; // Euchred!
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
        scores,
        turn: winner,
      },
      [{ type: 'euchre.roundEnded', scores, tricksByTeam }],
    );
  },

  outcome(state: EuchreState): Outcome | null {
    if (state.phase !== 'matchOver') return null;
    const winnerTeam = state.scores[0] >= state.scores[1] ? 0 : 1;
    return {
      winners: [winnerTeam],
      byTeam: true,
      scores: state.scores,
      summary: {
        en: `Team ${winnerTeam === 0 ? 'A' : 'B'} wins Euchre ${state.scores[0]}–${state.scores[1]}!`,
        fa: `تیم ${winnerTeam === 0 ? 'الف' : 'ب'} با امتیاز ${state.scores[0]}–${state.scores[1]} برنده یوکر شد!`,
      },
    };
  },

  view(state: EuchreState, seat: number): EuchreView {
    const hand = seat >= 0 && seat < 4 ? state.hands[seat] : [];
    const legal = this.legalActions(state, seat);
    const sym = state.trumpSuit ? suitSymbol(state.trumpSuit) : suitSymbol(state.upcard.suit);
    const status =
      state.phase === 'matchOver'
        ? this.outcome(state)!.summary
        : state.phase === 'callingTrump'
          ? {
              en: `Upcard ${state.upcard.rank}${suitSymbol(state.upcard.suit)} · ${state.players[state.turn]?.name ?? ''} to call trump or pass`,
              fa: `کارت رو شده ${state.upcard.rank}${suitSymbol(state.upcard.suit)} · نوبت ${state.players[state.turn]?.name ?? ''} برای اعلام حکم یا پاس`,
            }
          : state.phase === 'roundOver'
            ? {
                en: `Round ${state.round} complete · Tricks ${state.tricksByTeam[0]}–${state.tricksByTeam[1]}`,
                fa: `پایان دور ${state.round} · دست‌ها ${state.tricksByTeam[0]}–${state.tricksByTeam[1]}`,
              }
            : {
                en: `Trump ${sym} (Makers: Team ${state.makersTeam === 0 ? 'A' : 'B'}) · ${state.players[state.turn]?.name ?? ''}'s turn`,
                fa: `حکم ${sym} (تیم حاکم: ${state.makersTeam === 0 ? 'الف' : 'ب'}) · نوبت ${state.players[state.turn]?.name ?? ''}`,
              };

    return {
      gameId: 'euchre',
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
          en: state.makersTeam === idx % 2 ? 'Makers' : 'Defenders',
          fa: state.makersTeam === idx % 2 ? 'تیم حاکم' : 'مدافع',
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
      upcard: state.upcard,
      trumpSuit: state.trumpSuit,
      makersTeam: state.makersTeam,
      ledSuit: state.ledSuit,
      trick: state.trick,
      lastTrick: state.lastTrick,
      tricksByTeam: state.tricksByTeam,
    };
  },

  ai(state: EuchreState, seat: number, difficulty: Difficulty, rng: () => number): GameAction | null {
    const view = this.view(state, seat);
    if (view.legal.length === 0) return null;
    if (view.legal[0]!.type === 'nextRound') return view.legal[0]!;

    if (view.phase === 'callingTrump') {
      if (difficulty === 'easy') {
        return view.legal[Math.floor(rng() * view.legal.length)]!;
      }
      // Evaluate trump strength for each legal declareTrump option
      let bestSuit: Suit | null = null;
      let bestScore = -1;
      for (const act of view.legal) {
        if (act.type === 'declareTrump') {
          const s = act.suit as Suit;
          const trumps = view.hand.filter((c) => euchreEffectiveSuit(c, s) === s);
          const score = trumps.reduce((acc, c) => acc + euchreCardPower(c, s, s), 0);
          if (score > bestScore) {
            bestScore = score;
            bestSuit = s;
          }
        }
      }
      if (bestSuit && (bestScore >= 150 || !view.legal.some((a) => a.type === 'pass'))) {
        return { type: 'declareTrump', suit: bestSuit };
      }
      return view.legal.find((a) => a.type === 'pass') ?? view.legal[0]!;
    }

    const trump = view.trumpSuit ?? view.upcard.suit;
    const led = view.ledSuit ?? trump;
    const legalIds = new Set(view.legal.map((a) => String(a.cardId)));
    const cards = view.hand
      .filter((c) => legalIds.has(c.id))
      .sort((a, b) => euchreCardPower(a, led, trump) - euchreCardPower(b, led, trump));
    if (cards.length === 0) return view.legal[0]!;
    const pick = difficulty === 'hard' ? cards[cards.length - 1]! : cards[0]!;
    return { type: 'playCard', cardId: pick.id };
  },

  serialize(state: EuchreState): unknown {
    return clone(state);
  },

  deserialize(data: unknown): EuchreState {
    return clone(data as EuchreState);
  },
};
