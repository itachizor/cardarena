import {
  createDeck,
  SUITS,
  type Card,
  type PlayerIndex,
  type PlayerView,
  type Suit,
} from '@cardarena/rules-engine';

export type Difficulty = 'easy' | 'medium' | 'hard';

export function legalCards(view: PlayerView): Card[] {
  const legal = new Set(view.legalCardIds);
  return view.hand.filter((c) => legal.has(c.id));
}

export function partnerOf(seat: PlayerIndex): PlayerIndex {
  return ((seat + 2) % 4) as PlayerIndex;
}

export function isOpponent(seat: PlayerIndex, other: PlayerIndex): boolean {
  return partnerOf(seat) !== other && seat !== other;
}

/** Cards not visible to this seat: opponents' hands plus anything unrevealed. */
export function unseenCards(view: PlayerView): Card[] {
  const seen = new Set<string>([
    ...view.hand.map((c) => c.id),
    ...view.playedCards.map((c) => c.id),
    ...view.trick.map((p) => p.card.id),
    ...(view.lastTrick?.plays.map((p) => p.card.id) ?? []),
  ]);
  return createDeck().filter((c) => !seen.has(c.id));
}

/** True when no unseen card of the same suit outranks `card`. */
export function isBossCard(view: PlayerView, card: Card): boolean {
  return !unseenCards(view).some((c) => c.suit === card.suit && c.value > card.value);
}

export interface TrickEvaluation {
  readonly winningSeat: PlayerIndex | null;
  readonly winningCard: Card | null;
  readonly ledSuit: Suit | null;
  readonly partnerWinning: boolean;
  /** Seats still to act after the AI seat. */
  readonly playersAfter: number;
}

export function evaluateTrick(view: PlayerView): TrickEvaluation {
  const plays = view.trick;
  if (plays.length === 0) {
    return {
      winningSeat: null,
      winningCard: null,
      ledSuit: null,
      partnerWinning: false,
      playersAfter: 3,
    };
  }
  const ledSuit = plays[0].card.suit;
  const trump = view.trumpSuit;
  let best = plays[0];
  for (const play of plays.slice(1)) {
    const playTrumps = trump !== null && play.card.suit === trump && best.card.suit !== trump;
    const bothTrump = trump !== null && play.card.suit === trump && best.card.suit === trump;
    const sameSuitHigher =
      play.card.suit === best.card.suit &&
      best.card.suit === ledSuit &&
      play.card.value > best.card.value;
    if (bothTrump && play.card.value > best.card.value) best = play;
    else if (playTrumps) best = play;
    else if (sameSuitHigher) best = play;
  }
  return {
    winningSeat: best.player,
    winningCard: best.card,
    ledSuit,
    partnerWinning: best.player === partnerOf(view.you),
    playersAfter: 4 - plays.length,
  };
}

/** Would `card` win the trick if it were played right now? */
export function beatsCurrentWinner(view: PlayerView, card: Card): boolean {
  const evaluation = evaluateTrick(view);
  if (evaluation.winningSeat === null || evaluation.winningCard === null || evaluation.ledSuit === null) {
    return true; // leading: any card "wins" until contested
  }
  const trump = view.trumpSuit;
  const best = evaluation.winningCard;
  if (trump !== null && card.suit === trump) {
    return best.suit !== trump || card.value > best.value;
  }
  return card.suit === best.suit && card.value > best.value;
}

/** Lower is cheaper: prefer non-trump and low ranks. */
export function cardCost(card: Card, trump: Suit | null): number {
  const trumpPenalty = trump !== null && card.suit === trump ? 100 : 0;
  return trumpPenalty + card.value;
}

export function sortedByCost(cards: readonly Card[], trump: Suit | null): Card[] {
  return [...cards].sort((a, b) => cardCost(a, trump) - cardCost(b, trump));
}

export function suitLengths(hand: readonly Card[]): Map<Suit, Card[]> {
  const map = new Map<Suit, Card[]>();
  for (const suit of SUITS) map.set(suit, hand.filter((c) => c.suit === suit));
  return map;
}

/** Value of holding a suit, used for trump selection. */
export function suitStrength(cards: readonly Card[]): number {
  let strength = cards.length * 2;
  for (const card of cards) {
    if (card.rank === 'A') strength += 4;
    else if (card.rank === 'K') strength += 2.5;
    else if (card.rank === 'Q') strength += 1.5;
    else if (card.rank === 'J') strength += 0.5;
  }
  return strength;
}

export function chooseRandom<T>(items: readonly T[], rng: () => number): T {
  return items[Math.floor(rng() * items.length)];
}

export function pickTrump(view: PlayerView, difficulty: Difficulty, rng: () => number): Suit {
  if (!view.canDeclareTrump) throw new Error('AI asked to declare trump when not the hakem');
  const lengths = suitLengths(view.hand);
  const candidates = SUITS.map((suit) => ({ suit, cards: lengths.get(suit) ?? [] }));
  if (difficulty === 'easy') {
    const max = Math.max(...candidates.map((c) => c.cards.length));
    const longest = candidates.filter((c) => c.cards.length === max);
    return chooseRandom(longest, rng).suit;
  }
  let best = candidates[0];
  let bestScore = Number.NEGATIVE_INFINITY;
  for (const candidate of candidates) {
    const score = suitStrength(candidate.cards);
    if (score > bestScore) {
      bestScore = score;
      best = candidate;
    }
  }
  return best.suit;
}
