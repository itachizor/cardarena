/**
 * Rummy 500 (500 Rum / Pinochle Rummy) — standard 2–4 player Rummy 500 with
 * visible discard spread, multiple-card discard-pile pickups (including
 * intervening cards), Ace-high & Ace-low suited runs, per-player layoff attribution,
 * and positive-meld minus negative-hand scoring to 500 points.
 *
 * Selected Documented Ruleset:
 *  - Deck: Standard 52-card deck.
 *  - Deal: 13 cards each for 2 players; 7 cards each for 3–4 players. One card
 *    is turned face-up to begin the visible discard spread.
 *  - Card Values (`rummy500CardPoints`):
 *    - Ace = 15 points (in sets, high runs, low runs, and unmelded hand penalty)
 *    - 10, J, Q, K = 10 points
 *    - 2–9 = face value (2–9 points)
 *  - Melds (`isValidRummy500Meld`):
 *    - Set: 3 or 4 cards of the same rank and distinct suits.
 *    - Suited Run: 3+ consecutive cards of the same suit. Aces may be played
 *      low (`A-2-3`) or high (`Q-K-A`), but wraparound (`K-A-2`) is illegal.
 *  - Multiple-Card Discard Pickup (`drawDiscard` with `pickupIndex`):
 *    - A player may claim any card at `pickupIndex` in the discard pile and all
 *      intervening cards above it (`discard.slice(pickupIndex)`), provided that
 *      `discard[pickupIndex]` is immediately used in a new meld or laid off onto
 *      an existing meld on the table. All remaining intervening cards enter the
 *      player's hand.
 *  - Scoring:
 *    - Each player scores +points for every card they personally melded or laid
 *      off, minus the point value of unmelded cards remaining in their hand.
 */
import type { Card } from '@cardarena/rules-engine';
import { buildDeck, clone, deriveRoundSeed, hasCard, isSet, removeCard, sortHand } from '../../shared/cards.js';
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

export interface Rummy500Meld {
  readonly id: string;
  readonly owner: number;
  readonly kind: 'set' | 'run';
  readonly cards: readonly Card[];
}

export interface Rummy500RoundBreakdown {
  readonly seat: number;
  readonly meldPoints: number;
  readonly handPenalty: number;
  readonly netDelta: number;
}

export interface Rummy500State {
  readonly version: number;
  readonly phase: 'playing' | 'roundOver' | 'matchOver';
  readonly step: 'draw' | 'play';
  readonly players: readonly PlayerSpec[];
  readonly round: number;
  readonly targetScore: number;
  readonly dealer: number;
  readonly turn: number;
  readonly stock: readonly Card[];
  readonly discard: readonly Card[];
  readonly hands: readonly (readonly Card[])[];
  readonly melds: readonly Rummy500Meld[];
  readonly meldedCardsBySeat: readonly (readonly Card[])[];
  readonly scores: readonly number[];
  readonly nextMeldSeq: number;
  readonly lastBreakdown: readonly Rummy500RoundBreakdown[] | null;
  readonly lastSummary: LocalizedText | null;
  readonly seed: number | null;
  readonly baseSeed: number | null;
}

export interface Rummy500View extends BaseView {
  readonly step: 'draw' | 'play';
  readonly round: number;
  readonly targetScore: number;
  readonly stockCount: number;
  readonly discard: readonly Card[];
  readonly discardTop: Card | null;
  readonly melds: readonly Rummy500Meld[];
  readonly meldedPointsBySeat: readonly number[];
  readonly handPenalty: number;
  readonly legalPickupIndices: readonly number[];
  readonly lastBreakdown: readonly Rummy500RoundBreakdown[] | null;
}

export function rummy500CardPoints(card: Card): number {
  if (card.rank === 'A') return 15;
  if (card.rank === 'K' || card.rank === 'Q' || card.rank === 'J' || card.rank === '10') return 10;
  return card.value;
}

/**
 * Checks whether `cards` form a legal suited run in Rummy 500 (supports both
 * Ace-high `Q-K-A` and Ace-low `A-2-3`, without wraparound `K-A-2`).
 */
export function isValidRummy500Run(cards: readonly Card[]): boolean {
  if (cards.length < 3) return false;
  const suit = cards[0]!.suit;
  if (cards.some((c) => c.suit !== suit)) return false;

  // Check Ace-high (A = 14)
  const highVals = cards.map((c) => c.value).sort((a, b) => a - b);
  let highOk = new Set(highVals).size === highVals.length;
  for (let i = 1; i < highVals.length && highOk; i += 1) {
    if (highVals[i] !== highVals[i - 1]! + 1) highOk = false;
  }
  if (highOk) return true;

  // Check Ace-low (A = 1)
  const lowVals = cards
    .map((c) => (c.rank === 'A' ? 1 : c.value))
    .sort((a, b) => a - b);
  let lowOk = new Set(lowVals).size === lowVals.length;
  for (let i = 1; i < lowVals.length && lowOk; i += 1) {
    if (lowVals[i] !== lowVals[i - 1]! + 1) lowOk = false;
  }
  return lowOk;
}

export function isValidRummy500Meld(cards: readonly Card[]): 'set' | 'run' | null {
  if (isSet(cards)) return 'set';
  if (isValidRummy500Run(cards)) return 'run';
  return null;
}

export function canLayOffRummy500(card: Card, meld: Rummy500Meld): boolean {
  if (meld.cards.some((c) => c.id === card.id)) return false;
  const combined = [...meld.cards, card];
  if (meld.kind === 'set') return isSet(combined);
  return isValidRummy500Run(combined);
}

/**
 * Checks if `targetCard` (at `discard[pickupIndex]`) can be immediately melded
 * or laid off using `hand` + `interveningCards` (`discard.slice(pickupIndex + 1)`).
 * Returns the immediate meld/layoff action data if legal, or `null` if illegal.
 */
export function findDiscardPickupUse(
  targetCard: Card,
  hand: readonly Card[],
  interveningCards: readonly Card[],
  melds: readonly Rummy500Meld[],
):
  | { mode: 'layoff'; meldId: string }
  | { mode: 'meld'; kind: 'set' | 'run'; partnerCards: Card[] }
  | null {
  // 1. Check if targetCard can be laid off onto an existing meld
  for (const m of melds) {
    if (canLayOffRummy500(targetCard, m)) {
      return { mode: 'layoff', meldId: m.id };
    }
  }

  const pool = [...hand, ...interveningCards];

  // 2. Check if targetCard forms a Set with 2+ cards in pool of same rank and distinct suits
  const sameRank = pool.filter((c) => c.rank === targetCard.rank && c.suit !== targetCard.suit);
  const distinctSuitPeers: Card[] = [];
  const seenSuits = new Set<string>([targetCard.suit]);
  for (const c of sameRank) {
    if (!seenSuits.has(c.suit)) {
      seenSuits.add(c.suit);
      distinctSuitPeers.push(c);
    }
  }
  if (distinctSuitPeers.length >= 2) {
    return { mode: 'meld', kind: 'set', partnerCards: distinctSuitPeers.slice(0, 2) };
  }

  // 3. Check if targetCard forms a 3-card Suited Run with 2 cards in pool of same suit
  const sameSuit = pool.filter((c) => c.suit === targetCard.suit && c.id !== targetCard.id);
  for (let i = 0; i < sameSuit.length; i += 1) {
    for (let j = i + 1; j < sameSuit.length; j += 1) {
      const triple = [targetCard, sameSuit[i]!, sameSuit[j]!];
      if (isValidRummy500Run(triple)) {
        return { mode: 'meld', kind: 'run', partnerCards: [sameSuit[i]!, sameSuit[j]!] };
      }
    }
  }

  return null;
}

export function findCandidateRummy500Melds(hand: readonly Card[]): Card[][] {
  const results: Card[][] = [];
  // Sets
  const byRank = new Map<string, Card[]>();
  for (const c of hand) {
    const list = byRank.get(c.rank) ?? [];
    list.push(c);
    byRank.set(c.rank, list);
  }
  for (const group of byRank.values()) {
    if (group.length >= 3 && isSet(group.slice(0, 3))) {
      results.push(group.slice(0, 3));
    }
  }
  // Runs by suit
  const bySuit = new Map<string, Card[]>();
  for (const c of hand) {
    const list = bySuit.get(c.suit) ?? [];
    list.push(c);
    bySuit.set(c.suit, list);
  }
  for (const group of bySuit.values()) {
    if (group.length < 3) continue;
    const sorted = [...group].sort((a, b) => a.value - b.value);
    for (let i = 0; i <= sorted.length - 3; i += 1) {
      const triple = sorted.slice(i, i + 3);
      if (isValidRummy500Run(triple)) {
        results.push(triple);
      }
    }
    // Check Ace-low A-2-3
    const ace = group.find((c) => c.rank === 'A');
    const two = group.find((c) => c.rank === '2');
    const three = group.find((c) => c.rank === '3');
    if (ace && two && three) {
      results.push([ace, two, three]);
    }
  }
  return results;
}

export function scoreRummy500Round(state: Rummy500State): {
  scores: number[];
  breakdowns: Rummy500RoundBreakdown[];
} {
  const nextScores = [...state.scores];
  const breakdowns: Rummy500RoundBreakdown[] = [];

  for (let s = 0; s < state.players.length; s += 1) {
    const meldPoints = state.meldedCardsBySeat[s]!.reduce(
      (sum, c) => sum + rummy500CardPoints(c),
      0,
    );
    const handPenalty = state.hands[s]!.reduce((sum, c) => sum + rummy500CardPoints(c), 0);
    const netDelta = meldPoints - handPenalty;
    nextScores[s]! += netDelta;
    breakdowns.push({ seat: s, meldPoints, handPenalty, netDelta });
  }

  return { scores: nextScores, breakdowns };
}

function startRummy500Deal(
  players: readonly PlayerSpec[],
  round: number,
  targetScore: number,
  dealer: number,
  scores: readonly number[],
  baseSeed: number | null,
  explicitDeck?: readonly Card[],
  version = 1,
): Rummy500State {
  const n = players.length;
  const handSize = n === 2 ? 13 : 7;
  const seed = deriveRoundSeed(baseSeed, round * 47);
  const deck = buildDeck(seed, explicitDeck);

  const hands: Card[][] = players.map(() => []);
  for (let i = 0; i < handSize; i += 1) {
    for (let s = 0; s < n; s += 1) {
      hands[s]!.push(deck.shift()!);
    }
  }
  const sortedHands = hands.map((h) => sortHand(h));
  const discard = [deck.shift()!];

  return {
    version,
    phase: 'playing',
    step: 'draw',
    players,
    round,
    targetScore,
    dealer,
    turn: (dealer + 1) % n,
    stock: deck,
    discard,
    hands: sortedHands,
    melds: [],
    meldedCardsBySeat: players.map(() => []),
    scores,
    nextMeldSeq: 1,
    lastBreakdown: null,
    lastSummary: null,
    seed: baseSeed,
    baseSeed,
  };
}

const meta: GameMeta = {
  id: 'rummy-500',
  name: { en: 'Rummy 500', fa: 'رامی ۵۰۰' },
  tagline: {
    en: 'Deep discard-pile pickups, intervening cards, per-card layoff points & race to 500.',
    fa: 'برداشتن چندکارت از سوخته، امتیاز مستقل هر کارت مِلدشده و رقابت تا ۵۰۰ امتیاز.',
  },
  description: {
    en: 'The strategic classic where the entire discard pile is spread face-up. Pick up any buried discard card (along with all cards above it) whenever you can immediately meld or lay off that target card!',
    fa: 'نسخه استراتژیک رامی که در آن تمام کارت‌های سوخته به صورت باز چیده می‌شوند. هر کارت سوخته را (به همراه تمام کارت‌های رویی آن) بردارید، به شرط آنکه همان لحظه آن کارت را مِلد یا اضافه کنید!',
  },
  rules: {
    en: [
      '2 players receive 13 cards each; 3–4 players receive 7 cards each.',
      'On your draw step, draw 1 card from the stock OR pick up from any depth in the visible discard pile if you immediately meld or lay off the bottom-most picked-up card.',
      'All intervening cards above the claimed discard card go into your hand.',
      'Card values: Ace = 15 pts, 10/J/Q/K = 10 pts, 2–9 = face value. Aces may be played low (A-2-3) or high (Q-K-A).',
      'At round end, your melded and laid-off cards score positive points while unmelded cards in hand score negative points. First to 500 wins.',
    ],
    fa: [
      'در بازی ۲ نفره هر بازیکن ۱۳ کارت و در بازی ۳ تا ۴ نفره هر بازیکن ۷ کارت می‌گیرد.',
      'در مرحله کشیدن، ۱ کارت از دسته بکشید یا از هر جای ردیف سوخته کارت بردارید، به شرط آنکه کارتِ زیرینِ انتخابی بلافاصله در یک مِلد استفاده شود.',
      'تمام کارت‌های روییِ بالاتر از کارت انتخاب‌شده وارد دست شما می‌شوند.',
      'امتیاز کارت‌ها: آس = ۱۵ امتیاز، ۱۰/سرباز/بی‌بی/شاه = ۱۰ امتیاز، ۲ تا ۹ = عدد کارت. آس هم در A-2-3 و هم در Q-K-A مجاز است.',
      'در پایان دور، کارت‌های مِلدشده امتیاز مثبت و کارت‌های باقی‌مانده در دست امتیاز منفی دارند. اولین بازیکن به ۵۰۰ برنده است.',
    ],
  },
  minPlayers: 2,
  maxPlayers: 4,
  teamPlay: false,
  offline: true,
  online: true,
  difficulty: 2,
  accent: '#1d6b52',
  minutes: 12,
  order: 44,
};

export const rummy500Game: GameDefinition<Rummy500State, Rummy500View> = {
  meta,

  create(options: CreateOptions): Rummy500State {
    const { players } = options;
    if (players.length < 2 || players.length > 4) {
      throw new Error('Rummy 500 requires 2 to 4 players');
    }
    const targetScore = Number(options.targetScore ?? 500);
    const baseSeed = typeof options.seed === 'number' ? options.seed : null;
    const scores = players.map(() => 0);
    return startRummy500Deal(players, 1, targetScore, 0, scores, baseSeed, options.deck, 1);
  },

  legalActions(state: Rummy500State, seat: number): readonly GameAction[] {
    if (seat < 0 || seat >= state.players.length) return [];
    if (state.phase === 'matchOver') return [];
    if (state.phase === 'roundOver') {
      return [{ type: 'nextRound' }];
    }
    if (state.turn !== seat) return [];

    const hand = state.hands[seat]!;

    if (state.step === 'draw') {
      const actions: GameAction[] = [{ type: 'drawStock' }];
      for (let idx = state.discard.length - 1; idx >= 0; idx -= 1) {
        const target = state.discard[idx]!;
        const intervening = state.discard.slice(idx + 1);
        const use = findDiscardPickupUse(target, hand, intervening, state.melds);
        if (use) {
          actions.push({ type: 'drawDiscard', pickupIndex: idx });
        }
      }
      return actions;
    }

    // Play step
    const actions: GameAction[] = [];

    // 1. Candidate melds
    const melds = findCandidateRummy500Melds(hand);
    for (const m of melds) {
      actions.push({ type: 'meld', cardIds: m.map((c) => c.id) });
    }

    // 2. Candidate layoffs
    for (const m of state.melds) {
      for (const c of hand) {
        if (canLayOffRummy500(c, m)) {
          actions.push({ type: 'layoff', meldId: m.id, cardId: c.id });
        }
      }
    }

    // 3. Discards
    for (const c of hand) {
      actions.push({ type: 'discard', cardId: c.id });
    }

    return actions;
  },

  act(state: Rummy500State, seat: number, action: GameAction): ApplyResult<Rummy500State> {
    if (seat < 0 || seat >= state.players.length) {
      return fail('INVALID_SEAT', 'Invalid seat index');
    }
    if (state.phase === 'matchOver') {
      return fail('GAME_OVER', 'Match is already over');
    }

    if (action.type === 'nextRound') {
      if (state.phase !== 'roundOver') {
        return fail('WRONG_PHASE', 'Round is still in progress');
      }
      return ok(
        startRummy500Deal(
          state.players,
          state.round + 1,
          state.targetScore,
          (state.dealer + 1) % state.players.length,
          state.scores,
          state.baseSeed,
          undefined,
          state.version + 1,
        ),
        [{ type: 'roundStarted', round: state.round + 1 }],
      );
    }

    if (state.phase !== 'playing') {
      return fail('WRONG_PHASE', 'Round is not in playing phase');
    }
    if (state.turn !== seat) {
      return fail('NOT_YOUR_TURN', 'It is not your turn');
    }

    if (state.step === 'draw') {
      if (action.type === 'drawStock') {
        if (state.stock.length === 0) {
          // Stock exhausted: score round immediately
          const { scores, breakdowns } = scoreRummy500Round(state);
          const reached = scores.some((s) => s >= state.targetScore);
          return ok(
            {
              ...state,
              version: state.version + 1,
              phase: reached ? 'matchOver' : 'roundOver',
              scores,
              lastBreakdown: breakdowns,
              lastSummary: {
                en: 'Stock exhausted — Rummy 500 round scored.',
                fa: 'دسته کارت تمام شد — امتیازهای رامی ۵۰۰ محاسبه شد.',
              },
            },
            [{ type: 'roundCompleted', breakdowns, scores }],
          );
        }

        const stock = [...state.stock];
        const drawn = stock.shift()!;
        const nextHands = state.hands.map((h, s) =>
          s === seat ? sortHand([...h, drawn]) : h,
        );
        return ok(
          {
            ...state,
            version: state.version + 1,
            step: 'play',
            stock,
            hands: nextHands,
          },
          [{ type: 'drewStock', seat }],
        );
      }

      if (action.type === 'drawDiscard') {
        if (state.discard.length === 0) {
          return fail('ILLEGAL_MOVE', 'Discard pile is empty');
        }
        const pickupIndex =
          typeof action.pickupIndex === 'number'
            ? action.pickupIndex
            : state.discard.length - 1;
        if (pickupIndex < 0 || pickupIndex >= state.discard.length) {
          return fail('ILLEGAL_MOVE', 'Invalid discard pickupIndex');
        }

        const targetCard = state.discard[pickupIndex]!;
        const intervening = state.discard.slice(pickupIndex + 1);
        const hand = state.hands[seat]!;
        const use = findDiscardPickupUse(targetCard, hand, intervening, state.melds);
        if (!use) {
          return fail(
            'ILLEGAL_MOVE',
            'Picked-up discard card must be immediately melded or laid off',
          );
        }

        // Combine hand + intervening cards, then remove any partner cards used in the immediate meld
        let combinedHand = [...hand, ...intervening];
        const nextMelds = [...state.melds];
        const nextMeldedBySeat = state.meldedCardsBySeat.map((arr) => [...arr]);
        let nextSeq = state.nextMeldSeq;

        if (use.mode === 'layoff') {
          const mIdx = nextMelds.findIndex((m) => m.id === use.meldId);
          const existing = nextMelds[mIdx]!;
          nextMelds[mIdx] = {
            ...existing,
            cards: [...existing.cards, targetCard],
          };
          nextMeldedBySeat[seat]!.push(targetCard);
        } else {
          for (const pc of use.partnerCards) {
            combinedHand = removeCard(combinedHand, pc.id);
          }
          const meldCards = [targetCard, ...use.partnerCards];
          nextMelds.push({
            id: `m500_${nextSeq}`,
            owner: seat,
            kind: use.kind,
            cards: meldCards,
          });
          nextSeq += 1;
          nextMeldedBySeat[seat]!.push(...meldCards);
        }

        const nextHands = state.hands.map((h, s) =>
          s === seat ? sortHand(combinedHand) : h,
        );
        const nextDiscard = state.discard.slice(0, pickupIndex);

        const updated: Rummy500State = {
          ...state,
          version: state.version + 1,
          step: 'play',
          discard: nextDiscard,
          hands: nextHands,
          melds: nextMelds,
          meldedCardsBySeat: nextMeldedBySeat,
          nextMeldSeq: nextSeq,
        };

        if (nextHands[seat]!.length === 0) {
          const { scores, breakdowns } = scoreRummy500Round(updated);
          const reached = scores.some((s) => s >= updated.targetScore);
          return ok(
            {
              ...updated,
              phase: reached ? 'matchOver' : 'roundOver',
              scores,
              lastBreakdown: breakdowns,
              lastSummary: {
                en: `${state.players[seat]?.name} melded out from the discard pile!`,
                fa: `${state.players[seat]?.name} با برداشتن از سوخته دست را تمام کرد!`,
              },
            },
            [{ type: 'roundCompleted', breakdowns, scores }],
          );
        }

        return ok(updated, [
          {
            type: 'drewDiscard',
            seat,
            pickupIndex,
            takenCount: state.discard.length - pickupIndex,
          },
        ]);
      }

      return fail('WRONG_PHASE', 'Must draw from stock or discard pile first');
    }

    // Play step
    if (action.type === 'meld') {
      const cardIds = Array.isArray(action.cardIds) ? (action.cardIds as string[]) : [];
      if (cardIds.length < 3) {
        return fail('ILLEGAL_MOVE', 'A meld requires at least 3 cards');
      }
      let hand = [...state.hands[seat]!];
      const chosen: Card[] = [];
      for (const id of cardIds) {
        const c = hand.find((hc) => hc.id === id);
        if (!c) return fail('CARD_NOT_IN_HAND', `Card ${id} is not in your hand`);
        chosen.push(c);
        hand = removeCard(hand, id);
      }

      const kind = isValidRummy500Meld(chosen);
      if (!kind) {
        return fail('ILLEGAL_MOVE', 'Selected cards do not form a valid set or suited run');
      }

      const nextMelds: Rummy500Meld[] = [
        ...state.melds,
        {
          id: `m500_${state.nextMeldSeq}`,
          owner: seat,
          kind,
          cards: chosen,
        },
      ];
      const nextMeldedBySeat = state.meldedCardsBySeat.map((arr, s) =>
        s === seat ? [...arr, ...chosen] : arr,
      );
      const nextHands = state.hands.map((h, s) => (s === seat ? hand : h));

      const updated: Rummy500State = {
        ...state,
        version: state.version + 1,
        hands: nextHands,
        melds: nextMelds,
        meldedCardsBySeat: nextMeldedBySeat,
        nextMeldSeq: state.nextMeldSeq + 1,
      };

      if (hand.length === 0) {
        const { scores, breakdowns } = scoreRummy500Round(updated);
        const reached = scores.some((s) => s >= updated.targetScore);
        return ok(
          {
            ...updated,
            phase: reached ? 'matchOver' : 'roundOver',
            scores,
            lastBreakdown: breakdowns,
            lastSummary: {
              en: `${state.players[seat]?.name} melded all remaining cards and ended the round!`,
              fa: `${state.players[seat]?.name} تمام کارت‌ها را مِلد کرد و دور را برد!`,
            },
          },
          [{ type: 'roundCompleted', breakdowns, scores }],
        );
      }

      return ok(updated, [{ type: 'melded', seat, kind, cards: chosen }]);
    }

    if (action.type === 'layoff') {
      const meldId = String(action.meldId ?? '');
      const cardId = String(action.cardId ?? '');
      const hand = state.hands[seat]!;
      if (!hasCard(hand, cardId)) {
        return fail('CARD_NOT_IN_HAND', 'Card is not in your hand');
      }
      const card = hand.find((c) => c.id === cardId)!;
      const mIdx = state.melds.findIndex((m) => m.id === meldId);
      if (mIdx < 0) {
        return fail('ILLEGAL_MOVE', 'Target meld does not exist');
      }
      const targetMeld = state.melds[mIdx]!;
      if (!canLayOffRummy500(card, targetMeld)) {
        return fail('ILLEGAL_MOVE', 'Card cannot be legally laid off onto this meld');
      }

      const nextMelds = state.melds.map((m, idx) =>
        idx === mIdx ? { ...m, cards: [...m.cards, card] } : m,
      );
      const nextMeldedBySeat = state.meldedCardsBySeat.map((arr, s) =>
        s === seat ? [...arr, card] : arr,
      );
      const nextHands = state.hands.map((h, s) => (s === seat ? removeCard(h, cardId) : h));

      const updated: Rummy500State = {
        ...state,
        version: state.version + 1,
        hands: nextHands,
        melds: nextMelds,
        meldedCardsBySeat: nextMeldedBySeat,
      };

      if (nextHands[seat]!.length === 0) {
        const { scores, breakdowns } = scoreRummy500Round(updated);
        const reached = scores.some((s) => s >= updated.targetScore);
        return ok(
          {
            ...updated,
            phase: reached ? 'matchOver' : 'roundOver',
            scores,
            lastBreakdown: breakdowns,
            lastSummary: {
              en: `${state.players[seat]?.name} laid off their final card and went out!`,
              fa: `${state.players[seat]?.name} آخرین کارت خود را اضافه کرد و دست را بست!`,
            },
          },
          [{ type: 'roundCompleted', breakdowns, scores }],
        );
      }

      return ok(updated, [{ type: 'laidOff', seat, card, meldId }]);
    }

    if (action.type === 'discard') {
      const cardId = String(action.cardId ?? '');
      const hand = state.hands[seat]!;
      if (!hasCard(hand, cardId)) {
        return fail('CARD_NOT_IN_HAND', 'Card is not in your hand');
      }
      const card = hand.find((c) => c.id === cardId)!;
      const nextHands = state.hands.map((h, s) => (s === seat ? removeCard(h, cardId) : h));
      const nextDiscard = [...state.discard, card];

      const updated: Rummy500State = {
        ...state,
        version: state.version + 1,
        step: 'draw',
        turn: (seat + 1) % state.players.length,
        hands: nextHands,
        discard: nextDiscard,
      };

      if (nextHands[seat]!.length === 0) {
        const { scores, breakdowns } = scoreRummy500Round(updated);
        const reached = scores.some((s) => s >= updated.targetScore);
        return ok(
          {
            ...updated,
            phase: reached ? 'matchOver' : 'roundOver',
            scores,
            lastBreakdown: breakdowns,
            lastSummary: {
              en: `${state.players[seat]?.name} discarded their last card and ended the round!`,
              fa: `${state.players[seat]?.name} آخرین کارت را سوزاند و دور را به پایان رساند!`,
            },
          },
          [{ type: 'roundCompleted', breakdowns, scores }],
        );
      }

      return ok(updated, [{ type: 'discarded', seat, card }]);
    }

    return fail('UNKNOWN_ACTION', `Unsupported Rummy 500 action ${action.type}`);
  },

  view(state: Rummy500State, seat: number): Rummy500View {
    const legal = this.legalActions(state, seat);
    const meldedPointsBySeat = state.meldedCardsBySeat.map((cards) =>
      cards.reduce((sum, c) => sum + rummy500CardPoints(c), 0),
    );
    const viewerHand = seat >= 0 && seat < state.players.length ? state.hands[seat]! : [];
    const handPenalty = viewerHand.reduce((sum, c) => sum + rummy500CardPoints(c), 0);

    const legalPickupIndices = legal
      .filter((a) => a.type === 'drawDiscard' && typeof a.pickupIndex === 'number')
      .map((a) => Number(a.pickupIndex));

    const seats: SeatView[] = state.players.map((p, s) => ({
      seat: s,
      name: p.name,
      isBot: p.isBot,
      handCount: state.hands[s]!.length,
      active: state.turn === s && state.phase === 'playing',
      label: {
        en: `Melded +${meldedPointsBySeat[s]} · Score ${state.scores[s]}`,
        fa: `مِلد +${meldedPointsBySeat[s]} · امتیاز ${state.scores[s]}`,
      },
    }));

    const discardTop = state.discard.length > 0 ? state.discard[state.discard.length - 1]! : null;
    const turnName = state.players[state.turn]?.name ?? '';
    const status: LocalizedText =
      state.phase !== 'playing'
        ? state.lastSummary ?? { en: 'Round complete.', fa: 'دور به پایان رسید.' }
        : {
            en: `Round ${state.round} · ${turnName} (${state.step === 'draw' ? 'Draw / Claim Discard' : 'Meld / Discard'}) · Discard spread: ${state.discard.length}`,
            fa: `دور ${state.round} · نوبت ${turnName} (${state.step === 'draw' ? 'کشیدن یا برداشتن از سوخته' : 'مِلد یا سوزاندن'}) · سوخته: ${state.discard.length}`,
          };

    return {
      gameId: 'rummy-500',
      version: state.version,
      you: seat,
      turn: state.phase === 'playing' ? state.turn : null,
      phase: state.phase,
      seats,
      hand: viewerHand,
      legal,
      status,
      outcome: this.outcome(state),
      scores: state.scores,
      scoresBySeat: state.scores,
      canAct: legal.length > 0 && (state.phase === 'roundOver' || state.turn === seat),
      step: state.step,
      round: state.round,
      targetScore: state.targetScore,
      stockCount: state.stock.length,
      discard: state.discard,
      discardTop,
      melds: state.melds,
      meldedPointsBySeat,
      handPenalty,
      legalPickupIndices,
      lastBreakdown: state.lastBreakdown,
    };
  },

  outcome(state: Rummy500State): Outcome | null {
    if (state.phase !== 'matchOver') return null;
    const maxScore = Math.max(...state.scores);
    const winners = state.scores
      .map((s, idx) => (s === maxScore ? idx : -1))
      .filter((idx) => idx >= 0);
    const names = winners.map((w) => state.players[w]?.name ?? `P${w + 1}`).join(', ');
    return {
      winners,
      byTeam: false,
      scores: state.scores,
      summary: {
        en: `${names} won Rummy 500 with ${maxScore} points!`,
        fa: `${names} با ${maxScore} امتیاز برنده رامی ۵۰۰ شد!`,
      },
    };
  },

  ai(state: Rummy500State, seat: number, difficulty: Difficulty, rng: () => number): GameAction | null {
    const view = this.view(state, seat);
    if (view.legal.length === 0) return null;
    if (view.phase === 'roundOver') return { type: 'nextRound' };

    if (view.step === 'draw') {
      const discardPickups = view.legal.filter((a) => a.type === 'drawDiscard');
      if (discardPickups.length > 0 && (difficulty !== 'easy' || rng() < 0.6)) {
        // Prefer picking up when intervening count is reasonable (<= 3 extra cards)
        const bestPickup = discardPickups[0]!;
        const idx = Number(bestPickup.pickupIndex ?? view.discard.length - 1);
        const extraCards = view.discard.length - 1 - idx;
        if (extraCards <= 3 || difficulty === 'hard') {
          return bestPickup;
        }
      }
      return view.legal.find((a) => a.type === 'drawStock') ?? view.legal[0]!;
    }

    // Play step: meld and lay off whenever possible to maximize positive meld score
    const meldAct = view.legal.find((a) => a.type === 'meld');
    if (meldAct) return meldAct;

    const layoffAct = view.legal.find((a) => a.type === 'layoff');
    if (layoffAct) return layoffAct;

    const discards = view.legal.filter((a) => a.type === 'discard');
    if (discards.length === 0) return view.legal[0]!;

    // Discard highest-penalty isolated card (avoid discarding cards that pair with hand)
    const handMap = new Map(view.hand.map((c) => [c.id, c]));
    const rankCounts = new Map<string, number>();
    for (const c of view.hand) {
      rankCounts.set(c.rank, (rankCounts.get(c.rank) ?? 0) + 1);
    }
    const scored = discards.map((act) => {
      const c = handMap.get(String(act.cardId));
      if (!c) return { act, score: 0 };
      const count = rankCounts.get(c.rank) ?? 1;
      return { act, score: rummy500CardPoints(c) - count * 8 };
    });
    scored.sort((a, b) => b.score - a.score);
    return scored[0]!.act;
  },

  serialize(state: Rummy500State): unknown {
    return clone(state);
  },

  deserialize(data: unknown): Rummy500State {
    return clone(data as Rummy500State);
  },
};
