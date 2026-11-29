/**
 * Crazy Eights — standard 2–4 player shedding game.
 *
 * Rules summary:
 *  - 2 players receive 7 cards each; 3–4 players receive 5 cards each. One
 *    non-Eight is turned up to start the discard pile; its suit is the initial
 *    `activeSuit`.
 *  - On your turn you may play a card if:
 *      • its rank is `8` (wild — you also name the new `activeSuit`), OR
 *      • its suit matches `activeSuit`, OR
 *      • its rank matches the top card of the discard pile.
 *  - If you do not play, you draw one card from the stock (`draw`). If the
 *    stock is empty and the discard pile has more than one card, all but the
 *    top discard are reshuffled into a new stock. After drawing once on your
 *    turn, you may either play a legal card or pass (`pass`).
 *  - First player to empty their hand wins the round and scores the cards left
 *    in opponents' hands: `8` = 50, `J/Q/K` = 10, `A` = 1, `2..10` = face value.
 *    If every player is blocked and no cards can be drawn, the player with the
 *    lowest hand value wins the difference.
 *  - First player to `targetScore` (default 100) wins the match.
 */
import { SUITS, type Card, type Suit } from '@cardarena/rules-engine';
import { buildDeck, clone, deriveRoundSeed, hasCard, highPoints, removeCard, sortHand } from '../../shared/cards.js';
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

export const CRAZY_EIGHTS_META: GameMeta = {
  id: 'crazy-eights',
  name: { en: 'Crazy Eights', fa: 'هشت دیوانه' },
  tagline: { en: 'Match the card. Drop an Eight to flip the suit.', fa: 'هم‌خال یا هم‌رتبه بازی کن؛ با ۸ خال را عوض کن.' },
  description: {
    en: 'Fast shedding game for two to four players. Match rank or suit, save your wild Eights to swing the active suit, and leave opponents holding fifty-point Eights.',
    fa: 'بازی سریع برای دو تا چهار نفر. کارت هم‌خال یا هم‌رتبه بگذار، هشت‌های وحشی را برای تغییر خال نگه دار و دستت را زودتر خالی کن.',
  },
  rules: {
    en: [
      '7 cards each for 2 players; 5 cards each for 3–4 players.',
      'Play a card matching the active suit or the top card’s rank.',
      'Eights are wild: play an 8 on anything and name the next suit.',
      'If you cannot (or choose not to) play, draw one card from the stock, then play or pass.',
      'Going out scores opponents’ remaining cards: 8 = 50, J/Q/K = 10, A = 1, 2–10 = pip.',
      'First player to 100 points wins the match.',
    ],
    fa: [
      'در بازی ۲ نفره هر کس ۷ کارت و در ۳ یا ۴ نفره هر کس ۵ کارت می‌گیرد.',
      'کارتی بازی کنید که هم‌خالِ خال فعال یا هم‌رتبه کارت رویی باشد.',
      'کارت ۸ وحشی است: روی هر کارتی بازی می‌شود و خال بعدی را تعیین می‌کند.',
      'اگر کارتی ندارید یک کارت از دسته بکشید و سپس بازی کنید یا نوبت را رد کنید.',
      'برنده دور امتیاز کارت‌های دست حریفان را می‌گیرد: ۸ = ۵۰، عکس = ۱۰، آس = ۱.',
      'اولین بازیکن به ۱۰۰ امتیاز برنده مسابقه است.',
    ],
  },
  minPlayers: 2,
  maxPlayers: 4,
  teamPlay: false,
  offline: true,
  online: true,
  difficulty: 1,
  accent: '#e08b3c',
  minutes: 8,
  order: 6,
};

export interface CrazyEightsState {
  readonly version: number;
  readonly players: readonly PlayerSpec[];
  readonly targetScore: number;
  readonly round: number;
  readonly dealer: number;
  readonly phase: 'playing' | 'roundOver' | 'matchOver';
  readonly turn: number;
  readonly drewThisTurn: boolean;
  readonly stock: readonly Card[];
  readonly discard: readonly Card[];
  readonly activeSuit: Suit;
  readonly hands: readonly (readonly Card[])[];
  readonly scores: readonly number[];
  readonly lastWinner: number | null;
  readonly lastPoints: number;
  readonly seed: number | null;
}

export interface CrazyEightsView extends BaseView {
  readonly stockCount: number;
  readonly discardTop: Card;
  readonly activeSuit: Suit;
  readonly drewThisTurn: boolean;
  readonly lastWinner: number | null;
  readonly lastPoints: number;
  readonly targetScore: number;
  readonly legalCardIds: readonly string[];
}

export function cardPoints(card: Card): number {
  if (card.rank === '8') return 50;
  return highPoints(card);
}

export function canPlayOn(card: Card, top: Card, activeSuit: Suit): boolean {
  if (card.rank === '8') return true;
  return card.suit === activeSuit || card.rank === top.rank;
}

function dealCrazyRound(
  players: readonly PlayerSpec[],
  dealer: number,
  round: number,
  scores: readonly number[],
  targetScore: number,
  seed: number | null,
  explicitDeck?: readonly Card[],
): CrazyEightsState {
  const deck = buildDeck(deriveRoundSeed(seed, round * 211), explicitDeck);
  const count = players.length;
  const handSize = count === 2 ? 7 : 5;
  const hands: Card[][] = Array.from({ length: count }, () => []);
  for (let i = 0; i < handSize; i += 1) {
    for (let s = 0; s < count; s += 1) {
      const c = deck.shift();
      if (c) hands[s].push(c);
    }
  }
  let starter = deck.shift()!;
  while (starter.rank === '8' && deck.length > 0 && !explicitDeck) {
    deck.push(starter);
    starter = deck.shift()!;
  }
  return {
    version: 1,
    players,
    targetScore,
    round,
    dealer,
    phase: 'playing',
    turn: (dealer + 1) % count,
    drewThisTurn: false,
    stock: deck,
    discard: [starter],
    activeSuit: starter.suit,
    hands: hands.map((h) => sortHand(h)),
    scores,
    lastWinner: null,
    lastPoints: 0,
    seed,
  };
}

export const crazyEightsGame: GameDefinition<CrazyEightsState, CrazyEightsView> = {
  meta: CRAZY_EIGHTS_META,

  create(options: CreateOptions): CrazyEightsState {
    const count = options.players.length;
    if (count < 2 || count > 4) throw new Error('Crazy Eights supports 2 to 4 players');
    return dealCrazyRound(
      options.players,
      0,
      1,
      options.players.map(() => 0),
      options.targetScore ?? 100,
      options.seed ?? null,
      options.deck,
    );
  },

  legalActions(state: CrazyEightsState, seat: number): readonly GameAction[] {
    if (state.phase === 'matchOver') return [];
    if (state.phase === 'roundOver') return [{ type: 'nextRound' }];
    if (state.turn !== seat) return [];
    const top = state.discard[state.discard.length - 1];
    const hand = state.hands[seat];
    const actions: GameAction[] = [];
    for (const c of hand) {
      if (!canPlayOn(c, top, state.activeSuit)) continue;
      if (c.rank === '8') {
        for (const suit of SUITS) actions.push({ type: 'play', cardId: c.id, suit });
      } else {
        actions.push({ type: 'play', cardId: c.id });
      }
    }
    const canDraw = state.stock.length > 0 || state.discard.length > 1;
    if (!state.drewThisTurn && canDraw) {
      actions.push({ type: 'draw' });
    } else if (state.drewThisTurn || !canDraw) {
      actions.push({ type: 'pass' });
    }
    return actions;
  },

  act(state: CrazyEightsState, seat: number, action: GameAction): ApplyResult<CrazyEightsState> {
    if (!Number.isInteger(seat) || seat < 0 || seat >= state.players.length) {
      return fail('INVALID_SEAT', 'Invalid player seat');
    }
    if (state.phase === 'matchOver') return fail('GAME_OVER', 'Match is already over');

    if (action.type === 'nextRound') {
      if (state.phase !== 'roundOver') return fail('WRONG_PHASE', 'Round is still active');
      const next = dealCrazyRound(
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

    if (action.type === 'draw') {
      if (state.drewThisTurn) return fail('ALREADY_DREW', 'You may only draw once per turn');
      let stock = state.stock.slice();
      let discard = state.discard.slice();
      if (stock.length === 0) {
        if (discard.length <= 1) return fail('EMPTY_STOCK', 'No cards left to draw');
        const top = discard.pop()!;
        stock = discard;
        discard = [top];
      }
      const card = stock.shift()!;
      const hands = state.hands.map((h, i) => (i === seat ? sortHand([...h, card]) : h));
      return ok({
        ...state,
        version: state.version + 1,
        drewThisTurn: true,
        stock,
        discard,
        hands,
      });
    }

    if (action.type === 'pass') {
      const canDraw = state.stock.length > 0 || state.discard.length > 1;
      if (!state.drewThisTurn && canDraw) {
        return fail('MUST_DRAW_FIRST', 'Draw a card before passing');
      }
      if (!canDraw) {
        const top = state.discard[state.discard.length - 1];
        const allBlocked = state.hands.every((h) => !h.some((c) => canPlayOn(c, top, state.activeSuit)));
        if (allBlocked) {
          const handValues = state.hands.map((h) => h.reduce((acc, c) => acc + cardPoints(c), 0));
          const minVal = Math.min(...handValues);
          const winner = handValues.indexOf(minVal);
          const points = handValues.reduce((acc, val, idx) => (idx === winner ? acc : acc + Math.max(0, val - minVal)), 0);
          const scores = state.scores.map((s, idx) => (idx === winner ? s + points : s));
          const phase: CrazyEightsState['phase'] = scores[winner] >= state.targetScore ? 'matchOver' : 'roundOver';
          return ok({
            ...state,
            version: state.version + 1,
            phase,
            drewThisTurn: false,
            scores,
            lastWinner: winner,
            lastPoints: points,
          });
        }
      }
      return ok({
        ...state,
        version: state.version + 1,
        drewThisTurn: false,
        turn: (seat + 1) % state.players.length,
      });
    }

    if (action.type === 'play') {
      const cardId = String(action.cardId ?? '');
      const hand = state.hands[seat];
      if (!hasCard(hand, cardId)) return fail('CARD_NOT_IN_HAND', 'Card is not in your hand');
      const card = hand.find((c) => c.id === cardId)!;
      const top = state.discard[state.discard.length - 1];
      if (!canPlayOn(card, top, state.activeSuit)) {
        return fail('ILLEGAL_PLAY', `Card must match ${state.activeSuit} or rank ${top.rank}`);
      }
      let nextSuit: Suit = card.suit;
      if (card.rank === '8') {
        const requested = action.suit;
        if (requested !== undefined) {
          if (typeof requested !== 'string' || !(SUITS as readonly string[]).includes(requested)) {
            return fail('INVALID_SUIT', 'Choose a valid suit (spades, hearts, diamonds, clubs)');
          }
          nextSuit = requested as Suit;
        }
      }
      const hands = state.hands.map((h, i) => (i === seat ? removeCard(h, card.id) : h));
      const discard = [...state.discard, card];

      if (hands[seat].length === 0) {
        let points = 0;
        hands.forEach((h, idx) => {
          if (idx !== seat) for (const c of h) points += cardPoints(c);
        });
        const scores = state.scores.map((s, idx) => (idx === seat ? s + points : s));
        const phase: CrazyEightsState['phase'] = scores[seat] >= state.targetScore ? 'matchOver' : 'roundOver';
        return ok({
          ...state,
          version: state.version + 1,
          phase,
          hands,
          discard,
          activeSuit: nextSuit,
          drewThisTurn: false,
          scores,
          lastWinner: seat,
          lastPoints: points,
        });
      }

      return ok({
        ...state,
        version: state.version + 1,
        hands,
        discard,
        activeSuit: nextSuit,
        drewThisTurn: false,
        turn: (seat + 1) % state.players.length,
      });
    }

    return fail('INVALID_ACTION', `Unknown Crazy Eights action "${action.type}"`);
  },

  view(state: CrazyEightsState, seat: number): CrazyEightsView {
    const hand = seat >= 0 && seat < state.hands.length ? state.hands[seat] : [];
    const top = state.discard[state.discard.length - 1];
    const legalCards = state.turn === seat ? hand.filter((c) => canPlayOn(c, top, state.activeSuit)) : [];
    const legal = seat >= 0 ? this.legalActions(state, seat) : [];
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
          ? {
              en: `${state.players[state.lastWinner ?? 0]?.name ?? ''} wins the round (+${state.lastPoints})`,
              fa: `${state.players[state.lastWinner ?? 0]?.name ?? ''} برنده دور شد (+${state.lastPoints})`,
            }
          : state.turn === seat
            ? { en: `Your turn — active suit: ${state.activeSuit}`, fa: `نوبت شما — خال فعال: ${state.activeSuit}` }
            : { en: `${who}'s turn`, fa: `نوبت ${who}` };

    return {
      gameId: 'crazy-eights',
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
      stockCount: state.stock.length,
      discardTop: top,
      activeSuit: state.activeSuit,
      drewThisTurn: state.drewThisTurn,
      lastWinner: state.lastWinner,
      lastPoints: state.lastPoints,
      targetScore: state.targetScore,
      legalCardIds: legalCards.map((c) => c.id),
    };
  },

  outcome(state: CrazyEightsState): Outcome | null {
    if (state.phase !== 'matchOver') return null;
    const max = Math.max(...state.scores);
    const winners = state.scores.map((s, i) => (s === max ? i : -1)).filter((i) => i >= 0);
    const names = winners.map((i) => state.players[i]?.name ?? 'Player').join(' & ');
    return {
      winners,
      byTeam: false,
      scores: state.scores,
      summary: { en: `${names} wins (${max} pts)`, fa: `${names} با ${max} امتیاز برنده شد` },
    };
  },

  ai(state: CrazyEightsState, seat: number, difficulty: Difficulty, rng: () => number): GameAction | null {
    const v = this.view(state, seat);
    if (v.phase === 'roundOver') return { type: 'nextRound' };
    if (v.phase !== 'playing' || v.turn !== seat) return null;
    const hand = v.hand;
    const legalIds = new Set(v.legalCardIds);
    const playable = hand.filter((c) => legalIds.has(c.id));

    if (playable.length === 0) {
      return v.legal.some((a) => a.type === 'draw') ? { type: 'draw' } : { type: 'pass' };
    }

    if (difficulty === 'easy') {
      const pick = playable[Math.floor(rng() * playable.length)];
      if (pick.rank === '8') return { type: 'play', cardId: pick.id, suit: SUITS[Math.floor(rng() * 4)] };
      return { type: 'play', cardId: pick.id };
    }

    // Save Eights for when no natural play exists; play highest-point natural card first.
    const naturals = playable.filter((c) => c.rank !== '8').sort((a, b) => cardPoints(b) - cardPoints(a));
    if (naturals.length > 0) return { type: 'play', cardId: naturals[0].id };

    const eight = playable[0];
    // Name the suit we hold the most of (excluding 8s).
    const counts: Record<Suit, number> = { spades: 0, hearts: 0, diamonds: 0, clubs: 0 };
    for (const c of hand) if (c.rank !== '8') counts[c.suit] += 1;
    const bestSuit = (Object.keys(counts) as Suit[]).sort((a, b) => counts[b] - counts[a])[0];
    return { type: 'play', cardId: eight.id, suit: bestSuit };
  },

  serialize: (state) => clone(state),
  deserialize: (data) => data as CrazyEightsState,
};
