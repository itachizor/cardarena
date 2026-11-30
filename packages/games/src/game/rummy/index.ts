/**
 * Rummy — classic Straight Rummy (draw, meld, lay off, discard).
 *
 * Rules summary:
 *  - 2 to 4 players. 10 cards each for 2 players; 7 cards each for 3–4 players.
 *    One card is turned face-up to start the discard pile; the rest form the stock.
 *  - Each turn has two stages:
 *      1. `draw`: take the top of the stock (`drawStock`) OR the top of the
 *         discard pile (`drawDiscard`).
 *      2. `play`: optionally lay down any number of valid melds (`meld`) or
 *         extend existing table melds (`layoff`), then finish by discarding one
 *         card (`discard`). If you emptied your hand with melds/layoffs, the
 *         round ends immediately without needing a final discard.
 *      • A card just taken from the discard pile may not be immediately
 *        discarded on the same turn unless your hand only has that card left.
 *  - Valid melds:
 *      • Set (book): 3 or 4 cards of the same rank and distinct suits.
 *      • Run (sequence): 3 or more consecutive cards of the same suit (Ace is
 *        low, A-2-3 is valid; K-A-2 is not).
 *  - If the stock is exhausted, all but the top card of the discard pile are
 *    turned over (in order) to form a new stock.
 *  - Scoring when a player goes out: the winner of the round scores the sum of
 *    deadwood in every opponent's hand (Ace = 1, 2..10 = face value, J/Q/K = 10).
 *    First player to `targetScore` (default 100) wins the match.
 */
import type { Card } from '@cardarena/rules-engine';
import { buildDeck, clone, deriveRoundSeed, hasCard, highPoints, isRun, isSet, removeCard, sortHand } from '../../shared/cards.js';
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

export const RUMMY_META: GameMeta = {
  id: 'rummy',
  name: { en: 'Rummy', fa: 'رامی' },
  tagline: { en: 'Build sets and runs. Go out clean.', fa: 'ست و ردیف بساز و دستت را خالی کن.' },
  description: {
    en: 'Classic draw-and-discard Rummy. Meld three-of-a-kind sets and suited runs, lay off cards on existing melds, and catch opponents holding high deadwood.',
    fa: 'رامی کلاسیک با کشیدن و انداختن کارت. ست‌های سه‌تایی و ردیف‌های هم‌خال بساز، روی مِلدهای باز کارت بگذار و دستت را زودتر خالی کن.',
  },
  rules: {
    en: [
      '2 players receive 10 cards each; 3–4 players receive 7 cards each.',
      'Begin your turn by drawing from the stock or taking the top discard.',
      'Lay down sets (3–4 of a rank) or suited runs (3+ consecutive, Ace low).',
      'Add individual cards ("lay off") to any meld already on the table.',
      'End your turn by discarding one card (you cannot immediately re-discard a card just taken from the discard pile).',
      'First player to empty their hand scores all opponents’ remaining cards (J/Q/K = 10, A = 1). Target: 100 points.',
    ],
    fa: [
      'در بازی ۲ نفره هر کس ۱۰ کارت و در ۳ یا ۴ نفره هر کس ۷ کارت می‌گیرد.',
      'در ابتدای نوبت یک کارت از دسته بکشید یا کارت رویی سوخته را بردارید.',
      'ست (۳ یا ۴ کارت هم‌رتبه) یا ردیف هم‌خال (۳ کارت متوالی یا بیشتر، آس=۱) روی زمین بگذارید.',
      'می‌توانید کارت‌های تکی را به مِلدهای موجود روی زمین اضافه کنید.',
      'در پایان نوبت یک کارت بسوزانید (کارتی که همان نوبت از سوخته برداشته‌اید را نمی‌توانید فوراً بسوزانید).',
      'اولین بازیکنی که دستش خالی شود مجموع امتیاز کارت‌های باقی‌مانده حریفان را می‌گیرد (عکس=۱۰، آس=۱). هدف ۱۰۰ امتیاز است.',
    ],
  },
  minPlayers: 2,
  maxPlayers: 4,
  teamPlay: false,
  offline: true,
  online: true,
  difficulty: 2,
  accent: '#39a78e',
  minutes: 10,
  order: 3,
};

export interface RummyMeld {
  readonly id: string;
  readonly owner: number;
  readonly kind: 'set' | 'run';
  readonly cards: readonly Card[];
}

export interface RummyState {
  readonly version: number;
  readonly players: readonly PlayerSpec[];
  readonly targetScore: number;
  readonly round: number;
  readonly dealer: number;
  readonly phase: 'playing' | 'roundOver' | 'matchOver';
  readonly turn: number;
  readonly step: 'draw' | 'play';
  readonly stock: readonly Card[];
  readonly discard: readonly Card[];
  readonly stockRecycles?: number;
  readonly endedByStock?: boolean;
  readonly hands: readonly (readonly Card[])[];
  readonly melds: readonly RummyMeld[];
  readonly drawnFromDiscardId: string | null;
  readonly scores: readonly number[];
  readonly lastWinner: number | null;
  readonly lastPointsAwarded: number;
  readonly seed: number | null;
}

export interface RummyView extends BaseView {
  readonly step: 'draw' | 'play';
  readonly stockCount: number;
  readonly discardTop: Card | null;
  readonly discardCount: number;
  readonly melds: readonly RummyMeld[];
  readonly drawnFromDiscardId: string | null;
  readonly deadwood: number;
  readonly lastWinner: number | null;
  readonly lastPointsAwarded: number;
  readonly targetScore: number;
}

function rankLowValue(card: Card): number {
  return card.rank === 'A' ? 1 : card.value;
}

export function isValidRummyMeld(cards: readonly Card[]): 'set' | 'run' | null {
  if (cards.length < 3) return null;
  if (isSet(cards)) return 'set';
  // Rummy runs treat Ace as 1 (A-2-3 is legal) OR Ace as 14 (Q-K-A is legal),
  // but not wrapping K-A-2.
  if (isRun(cards)) return 'run';
  const suit = cards[0].suit;
  if (cards.every((c) => c.suit === suit)) {
    const low = cards.map(rankLowValue).sort((a, b) => a - b);
    let sequential = new Set(low).size === low.length;
    for (let i = 1; i < low.length; i += 1) {
      if (low[i] !== low[i - 1] + 1) sequential = false;
    }
    if (sequential) return 'run';
  }
  return null;
}

export function canLayOff(meld: RummyMeld, card: Card): boolean {
  const combined = [...meld.cards, card];
  return isValidRummyMeld(combined) === meld.kind;
}

function orderMeldCards(cards: readonly Card[], kind: 'set' | 'run'): Card[] {
  if (kind === 'set') return cards.slice();
  const hasTwo = cards.some((c) => c.rank === '2');
  return cards.slice().sort((a, b) => {
    const va = hasTwo && a.rank === 'A' ? 1 : a.value;
    const vb = hasTwo && b.rank === 'A' ? 1 : b.value;
    return va - vb;
  });
}

/** Find disjoint melds in a hand for AI and helper hints. */
export function findHandMelds(hand: readonly Card[]): Card[][] {
  const used = new Set<string>();
  const melds: Card[][] = [];

  // Prefer runs first
  const bySuit = new Map<string, Card[]>();
  for (const c of hand) {
    const list = bySuit.get(c.suit) ?? [];
    list.push(c);
    bySuit.set(c.suit, list);
  }
  for (const cards of bySuit.values()) {
    const sorted = cards.slice().sort((a, b) => rankLowValue(a) - rankLowValue(b));
    let run: Card[] = [];
    for (const c of sorted) {
      if (run.length === 0 || rankLowValue(c) === rankLowValue(run[run.length - 1]) + 1) {
        run.push(c);
      } else if (rankLowValue(c) > rankLowValue(run[run.length - 1]) + 1) {
        if (run.length >= 3) {
          melds.push(run);
          run.forEach((r) => used.add(r.id));
        }
        run = [c];
      }
    }
    if (run.length >= 3) {
      melds.push(run);
      run.forEach((r) => used.add(r.id));
    }
    // Also detect Ace-high runs (e.g., Q-K-A) when the Ace was not used in an Ace-low run.
    const unusedInSuit = cards.filter((c) => !used.has(c.id)).sort((a, b) => a.value - b.value);
    if (unusedInSuit.some((c) => c.rank === 'A') && unusedInSuit.length >= 3) {
      let hiRun: Card[] = [];
      for (const c of unusedInSuit) {
        if (hiRun.length === 0 || c.value === hiRun[hiRun.length - 1].value + 1) {
          hiRun.push(c);
        } else if (c.value > hiRun[hiRun.length - 1].value + 1) {
          if (hiRun.length >= 3) {
            melds.push(hiRun);
            hiRun.forEach((r) => used.add(r.id));
          }
          hiRun = [c];
        }
      }
      if (hiRun.length >= 3) {
        melds.push(hiRun);
        hiRun.forEach((r) => used.add(r.id));
      }
    }
  }

  // Sets from remaining cards
  const byRank = new Map<string, Card[]>();
  for (const c of hand) {
    if (used.has(c.id)) continue;
    const list = byRank.get(c.rank) ?? [];
    list.push(c);
    byRank.set(c.rank, list);
  }
  for (const group of byRank.values()) {
    if (group.length >= 3) {
      melds.push(group);
      group.forEach((c) => used.add(c.id));
    }
  }
  return melds;
}

function dealRummyRound(
  players: readonly PlayerSpec[],
  dealer: number,
  round: number,
  scores: readonly number[],
  targetScore: number,
  seed: number | null,
  explicitDeck?: readonly Card[],
): RummyState {
  const deck = buildDeck(deriveRoundSeed(seed, round * 199), explicitDeck);
  const count = players.length;
  const handSize = count === 2 ? 10 : 7;
  const hands: Card[][] = Array.from({ length: count }, () => []);
  for (let i = 0; i < handSize; i += 1) {
    for (let s = 0; s < count; s += 1) {
      const c = deck.shift();
      if (c) hands[s].push(c);
    }
  }
  const firstDiscard = deck.shift()!;
  return {
    version: 1,
    players,
    targetScore,
    round,
    dealer,
    phase: 'playing',
    turn: (dealer + 1) % count,
    step: 'draw',
    stock: deck,
    discard: [firstDiscard],
    hands: hands.map((h) => sortHand(h)),
    melds: [],
    drawnFromDiscardId: null,
    scores,
    lastWinner: null,
    lastPointsAwarded: 0,
    seed,
  };
}

// The third exhaustion allows the next player to decline the discard and score the round.
function canDrawRummyStock(state: RummyState): boolean {
  return state.stock.length > 0 || ((state.stockRecycles ?? 0) < 2 && state.discard.length > 1);
}

function canEndRummyRound(state: RummyState): boolean {
  return state.stock.length === 0 && ((state.stockRecycles ?? 0) >= 2 || state.discard.length === 0);
}

function finishExhaustedRummyRound(state: RummyState): RummyState {
  const deadwood = state.hands.map((hand) => hand.reduce((total, card) => total + highPoints(card), 0));
  const lowest = Math.min(...deadwood);
  const winners = deadwood.filter((points) => points === lowest).length;
  const award = Math.floor(deadwood.reduce((total, points) => total + points - lowest, 0) / winners);
  const scores = state.scores.map((score, seat) => score + (deadwood[seat] === lowest ? award : 0));
  return {
    ...state,
    version: state.version + 1,
    phase: Math.max(...scores) >= state.targetScore ? 'matchOver' : 'roundOver',
    scores,
    lastWinner: winners === 1 ? deadwood.indexOf(lowest) : null,
    lastPointsAwarded: award,
    endedByStock: true,
  };
}

function finishIfOut(state: RummyState, seat: number, hands: readonly (readonly Card[])[]): RummyState | null {
  if (hands[seat].length > 0) return null;
  let points = 0;
  hands.forEach((h, idx) => {
    if (idx !== seat) {
      for (const c of h) points += highPoints(c);
    }
  });
  const scores = state.scores.map((s, idx) => (idx === seat ? s + points : s));
  const phase: RummyState['phase'] = scores[seat] >= state.targetScore ? 'matchOver' : 'roundOver';
  return {
    ...state,
    phase,
    hands,
    scores,
    lastWinner: seat,
    lastPointsAwarded: points,
  };
}

export const rummyGame: GameDefinition<RummyState, RummyView> = {
  meta: RUMMY_META,

  create(options: CreateOptions): RummyState {
    const count = options.players.length;
    if (count < 2 || count > 4) throw new Error('Rummy supports 2 to 4 players');
    return dealRummyRound(
      options.players,
      0,
      1,
      options.players.map(() => 0),
      options.targetScore ?? 100,
      options.seed ?? null,
      options.deck,
    );
  },

  legalActions(state: RummyState, seat: number): readonly GameAction[] {
    if (state.phase === 'matchOver') return [];
    if (state.phase === 'roundOver') return [{ type: 'nextRound' }];
    if (state.turn !== seat) return [];
    if (state.step === 'draw') {
      const actions: GameAction[] = [];
      if (canDrawRummyStock(state)) actions.push({ type: 'drawStock' });
      else if (canEndRummyRound(state)) actions.push({ type: 'pass' });
      if (state.discard.length > 0) actions.push({ type: 'drawDiscard' });
      return actions;
    }
    const hand = state.hands[seat];
    const actions: GameAction[] = [];
    for (const meld of findHandMelds(hand)) {
      actions.push({ type: 'meld', cardIds: meld.map((c) => c.id) });
    }
    for (const c of hand) {
      for (const m of state.melds) {
        if (canLayOff(m, c)) actions.push({ type: 'layoff', meldId: m.id, cardId: c.id });
      }
    }
    for (const c of hand) {
      if (c.id === state.drawnFromDiscardId && hand.length > 1) continue;
      actions.push({ type: 'discard', cardId: c.id });
    }
    return actions;
  },

  act(state: RummyState, seat: number, action: GameAction): ApplyResult<RummyState> {
    if (!Number.isInteger(seat) || seat < 0 || seat >= state.players.length) {
      return fail('INVALID_SEAT', 'Invalid player seat');
    }
    if (state.phase === 'matchOver') return fail('GAME_OVER', 'Match is already over');

    if (action.type === 'nextRound') {
      if (state.phase !== 'roundOver') return fail('WRONG_PHASE', 'Round is still in progress');
      const next = dealRummyRound(
        state.players,
        (state.dealer + 1) % state.players.length,
        state.round + 1,
        state.scores,
        state.targetScore,
        state.seed,
      );
      return ok({ ...next, version: state.version + 1 });
    }

    if (state.phase !== 'playing') return fail('WRONG_PHASE', 'Round is not active');
    if (state.turn !== seat) return fail('NOT_YOUR_TURN', 'Wait for your turn');

    if (action.type === 'pass') {
      if (state.step !== 'draw' || !canEndRummyRound(state)) {
        return fail('STOCK_AVAILABLE', 'You can only end the round when no stock can be drawn');
      }
      return ok(finishExhaustedRummyRound(state));
    }

    if (action.type === 'drawStock') {
      if (state.step !== 'draw') return fail('ALREADY_DREW', 'You have already drawn this turn');
      let stock = state.stock.slice();
      let discard = state.discard.slice();
      const stockRecycles = (state.stockRecycles ?? 0) + (stock.length === 0 ? 1 : 0);
      if (stock.length === 0) {
        if (!canDrawRummyStock(state)) return fail('NO_CARDS_TO_DRAW', 'Neither stock nor discard can be recycled');
        const top = discard.pop()!;
        stock = discard;
        discard = [top];
      }
      const card = stock.shift()!;
      const hands = state.hands.map((h, i) => (i === seat ? sortHand([...h, card]) : h));
      return ok({
        ...state,
        version: state.version + 1,
        step: 'play',
        stockRecycles,
        stock,
        discard,
        hands,
        drawnFromDiscardId: null,
      });
    }

    if (action.type === 'drawDiscard') {
      if (state.step !== 'draw') return fail('ALREADY_DREW', 'You have already drawn this turn');
      if (state.discard.length === 0) return fail('EMPTY_DISCARD', 'Discard pile is empty');
      const discard = state.discard.slice();
      const card = discard.pop()!;
      const hands = state.hands.map((h, i) => (i === seat ? sortHand([...h, card]) : h));
      return ok({
        ...state,
        version: state.version + 1,
        step: 'play',
        discard,
        hands,
        drawnFromDiscardId: card.id,
      });
    }

    if (state.step !== 'play') return fail('MUST_DRAW_FIRST', 'Draw a card before melding or discarding');

    if (action.type === 'meld') {
      const ids = Array.isArray(action.cardIds) ? (action.cardIds as string[]) : [];
      if (ids.length < 3 || new Set(ids).size !== ids.length) {
        return fail('INVALID_MELD', 'A meld needs at least three distinct cards');
      }
      const hand = state.hands[seat];
      if (!ids.every((id) => hasCard(hand, id))) {
        return fail('CARD_NOT_IN_HAND', 'All meld cards must come from your hand');
      }
      const cards = ids.map((id) => hand.find((c) => c.id === id)!);
      const kind = isValidRummyMeld(cards);
      if (!kind) return fail('INVALID_MELD', 'Cards do not form a valid set or suited run');

      const idSet = new Set(ids);
      const hands = state.hands.map((h, i) => (i === seat ? h.filter((c) => !idSet.has(c.id)) : h));
      const newMeld: RummyMeld = {
        id: `m_${state.version}_${state.melds.length}`,
        owner: seat,
        kind,
        cards: orderMeldCards(cards, kind),
      };
      const base: RummyState = {
        ...state,
        version: state.version + 1,
        hands,
        melds: [...state.melds, newMeld],
      };
      const finished = finishIfOut(base, seat, hands);
      return ok(finished ?? base);
    }

    if (action.type === 'layoff') {
      const cardId = String(action.cardId ?? '');
      const meldId = String(action.meldId ?? '');
      const hand = state.hands[seat];
      if (!hasCard(hand, cardId)) return fail('CARD_NOT_IN_HAND', 'Card is not in your hand');
      const meldIdx = state.melds.findIndex((m) => m.id === meldId);
      if (meldIdx === -1) return fail('UNKNOWN_MELD', 'Target meld does not exist');
      const card = hand.find((c) => c.id === cardId)!;
      const target = state.melds[meldIdx];
      if (!canLayOff(target, card)) {
        return fail('INVALID_LAYOFF', 'Card does not extend that meld');
      }
      const updatedMeld: RummyMeld = {
        ...target,
        cards: orderMeldCards([...target.cards, card], target.kind),
      };
      const melds = state.melds.map((m, idx) => (idx === meldIdx ? updatedMeld : m));
      const hands = state.hands.map((h, i) => (i === seat ? removeCard(h, card.id) : h));
      const base: RummyState = { ...state, version: state.version + 1, hands, melds };
      const finished = finishIfOut(base, seat, hands);
      return ok(finished ?? base);
    }

    if (action.type === 'discard') {
      const cardId = String(action.cardId ?? '');
      const hand = state.hands[seat];
      if (!hasCard(hand, cardId)) return fail('CARD_NOT_IN_HAND', 'Card is not in your hand');
      if (cardId === state.drawnFromDiscardId && hand.length > 1) {
        return fail('CANNOT_REDISCARD', 'You cannot immediately discard the card you just drew from the discard pile');
      }
      const card = hand.find((c) => c.id === cardId)!;
      const hands = state.hands.map((h, i) => (i === seat ? removeCard(h, card.id) : h));
      const discard = [...state.discard, card];
      const base: RummyState = {
        ...state,
        version: state.version + 1,
        hands,
        discard,
        step: 'draw',
        turn: (seat + 1) % state.players.length,
        drawnFromDiscardId: null,
      };
      const finished = finishIfOut(base, seat, hands);
      return ok(finished ?? base);
    }

    return fail('INVALID_ACTION', `Unknown Rummy action "${action.type}"`);
  },

  view(state: RummyState, seat: number): RummyView {
    const hand = seat >= 0 && seat < state.hands.length ? state.hands[seat] : [];
    const legal = seat >= 0 ? this.legalActions(state, seat) : [];
    const deadwood = hand.reduce((acc, c) => acc + highPoints(c), 0);
    const seats = state.players.map((p, idx) => ({
      seat: idx,
      name: p.name,
      isBot: p.isBot,
      handCount: state.hands[idx].length,
      active: state.turn === idx && state.phase === 'playing',
      label: { en: `${state.scores[idx]} pts`, fa: `${state.scores[idx]} امتیاز` },
    }));
    const who = state.players[state.turn]?.name ?? '';
    const status =
      state.phase === 'matchOver'
        ? this.outcome(state)!.summary
        : state.phase === 'roundOver'
          ? state.endedByStock
            ? { en: 'Stock exhausted. Round scored by remaining cards.', fa: 'دستهٔ ذخیره تمام شد. امتیاز دست با کارت‌های باقی‌مانده حساب شد.' }
            : {
              en: `${state.players[state.lastWinner ?? 0]?.name ?? 'Player'} went out (+${state.lastPointsAwarded})`,
              fa: `${state.players[state.lastWinner ?? 0]?.name ?? ''} دست را خالی کرد (+${state.lastPointsAwarded})`,
            }
          : state.turn === seat
            ? state.step === 'draw'
              ? { en: 'Draw from the stock or take the top discard', fa: 'از دسته بکشید یا کارت رویی سوخته را بردارید' }
              : { en: 'Meld sets/runs, then discard a card', fa: 'مِلد بگذارید و در پایان یک کارت بسوزانید' }
            : { en: `${who}'s turn`, fa: `نوبت ${who}` };

    return {
      gameId: 'rummy',
      version: state.version,
      you: seat,
      turn: state.phase === 'playing' ? state.turn : null,
      phase: state.phase,
      seats,
      hand,
      legal,
      status,
      outcome: this.outcome(state),
      scores: state.scores,
      scoresBySeat: state.scores,
      canAct: legal.length > 0,
      step: state.step,
      stockCount: state.stock.length,
      discardTop: state.discard[state.discard.length - 1] ?? null,
      discardCount: state.discard.length,
      melds: state.melds,
      drawnFromDiscardId: state.turn === seat ? state.drawnFromDiscardId : null,
      deadwood,
      lastWinner: state.lastWinner,
      lastPointsAwarded: state.lastPointsAwarded,
      targetScore: state.targetScore,
    };
  },

  outcome(state: RummyState): Outcome | null {
    if (state.phase !== 'matchOver') return null;
    const max = Math.max(...state.scores);
    const winners = state.scores.map((s, i) => (s === max ? i : -1)).filter((i) => i >= 0);
    const names = winners.map((i) => state.players[i]?.name ?? 'Player').join(' & ');
    return {
      winners,
      byTeam: false,
      scores: state.scores,
      summary: { en: `${names} wins with ${max} points`, fa: `${names} با ${max} امتیاز برنده شد` },
    };
  },

  ai(state: RummyState, seat: number, difficulty: Difficulty, rng: () => number): GameAction | null {
    const v = this.view(state, seat);
    if (v.phase === 'roundOver') return { type: 'nextRound' };
    if (v.phase !== 'playing' || v.turn !== seat) return null;
    const hand = v.hand;

    if (v.step === 'draw') {
      const top = v.discardTop;
      if (top && difficulty !== 'easy') {
        const before = findHandMelds(hand).length;
        const after = findHandMelds([...hand, top]).length;
        const laysOff = v.melds.some((m) => canLayOff(m, top));
        if (after > before || laysOff) return { type: 'drawDiscard' };
      }
      return v.legal.find((action) => action.type === 'drawStock' || action.type === 'pass') ?? v.legal[0] ?? null;
    }

    // Play step: meld any complete sets/runs first, then lay off, then discard highest deadwood.
    const melds = findHandMelds(hand);
    if (melds.length > 0) {
      return { type: 'meld', cardIds: melds[0].map((c) => c.id) };
    }
    for (const c of hand) {
      for (const m of v.melds) {
        if (canLayOff(m, c)) return { type: 'layoff', meldId: m.id, cardId: c.id };
      }
    }
    const candidates = hand.filter((c) => c.id !== v.drawnFromDiscardId || hand.length === 1);
    if (difficulty === 'easy') {
      return { type: 'discard', cardId: candidates[Math.floor(rng() * candidates.length)].id };
    }
    // Keep cards that pair or sit adjacent in suit; discard highest lone card.
    const scored = candidates.map((c) => {
      const mates = hand.filter(
        (o) =>
          o.id !== c.id &&
          (o.rank === c.rank || (o.suit === c.suit && Math.abs(rankLowValue(o) - rankLowValue(c)) <= 2)),
      ).length;
      return { card: c, score: highPoints(c) - mates * 6 };
    });
    scored.sort((a, b) => b.score - a.score);
    return { type: 'discard', cardId: scored[0].card.id };
  },

  serialize: (state) => clone(state),
  deserialize: (data) => data as RummyState,
};
