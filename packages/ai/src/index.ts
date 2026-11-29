/**
 * CardArena Hokm AI.
 *
 * Contract: every entry point takes only a `PlayerView`, which the rules engine
 * builds from the authoritative state. A PlayerView physically contains no other
 * player's hand, so the AI cannot cheat by construction. Every returned card is
 * validated against the view's legal move list before it leaves this module.
 */

import {
  sortHand,
  type Card,
  type PlayerView,
  type Suit,
} from '@cardarena/rules-engine';
import {
  beatsCurrentWinner,
  cardCost,
  chooseRandom,
  evaluateTrick,
  isBossCard,
  legalCards,
  partnerOf,
  pickTrump,
  sortedByCost,
  suitLengths,
  type Difficulty,
} from './heuristics.js';

export type { Difficulty } from './heuristics.js';
export { legalCards, unseenCards, isBossCard, evaluateTrick } from './heuristics.js';

export interface AiDecision {
  readonly card: Card;
  readonly reason: string;
}

function assertPlayable(view: PlayerView): Card[] {
  if (view.phase !== 'playing') throw new Error(`AI cannot act during phase ${view.phase}`);
  if (view.turn !== view.you) throw new Error('AI asked to play out of turn');
  const legal = legalCards(view);
  if (legal.length === 0) throw new Error('AI has no legal moves');
  return legal;
}

export function chooseTrump(
  view: PlayerView,
  difficulty: Difficulty = 'medium',
  rng: () => number = Math.random,
): Suit {
  return pickTrump(view, difficulty, rng);
}

/**
 * Select a card. Never mutates the view and never inspects hidden state.
 * `rng` is only consulted for tie-breaks and easy-mode noise, so seeded runs are
 * reproducible.
 */
export function chooseCard(
  view: PlayerView,
  difficulty: Difficulty = 'medium',
  rng: () => number = Math.random,
): AiDecision {
  const legal = assertPlayable(view);
  if (legal.length === 1) return { card: legal[0], reason: 'only legal card' };
  const decision =
    difficulty === 'easy'
      ? easy(view, legal, rng)
      : difficulty === 'hard'
        ? hard(view, legal, rng)
        : medium(view, legal, rng);
  if (!legal.some((c) => c.id === decision.card.id)) {
    throw new Error(`AI produced an illegal card ${decision.card.id}`);
  }
  return decision;
}

function lowest(cards: readonly Card[], trump: Suit | null): Card {
  return sortedByCost(cards, trump)[0];
}

function discardDecision(
  view: PlayerView,
  legal: readonly Card[],
  reason: string,
): AiDecision {
  const trump = view.trumpSuit;
  const nonTrump = legal.filter((c) => c.suit !== trump);
  const pool = nonTrump.length > 0 ? nonTrump : legal;
  const lengths = suitLengths(view.hand);
  // Shed from the shortest non-trump suit first to create a void.
  const ordered = [...pool].sort((a, b) => {
    const la = lengths.get(a.suit)?.length ?? 0;
    const lb = lengths.get(b.suit)?.length ?? 0;
    if (la !== lb) return la - lb;
    return cardCost(a, trump) - cardCost(b, trump);
  });
  return { card: ordered[0], reason };
}

function easy(view: PlayerView, legal: readonly Card[], rng: () => number): AiDecision {
  // Easy opponents mostly play at random but do follow suit (enforced by rules)
  // and never intentionally throw away their highest trump for no reason.
  if (rng() < 0.25) {
    const trump = view.trumpSuit;
    const nonTrump = legal.filter((c) => c.suit !== trump);
    if (nonTrump.length > 0) {
      return { card: chooseRandom(nonTrump, rng), reason: 'easy: random non-trump' };
    }
  }
  return { card: chooseRandom(legal, rng), reason: 'easy: random legal card' };
}

function medium(view: PlayerView, legal: readonly Card[], rng: () => number): AiDecision {
  const trump = view.trumpSuit;
  const evaluation = evaluateTrick(view);
  const partner = partnerOf(view.you);

  if (view.trick.length === 0) {
    return leadMedium(view, legal, rng);
  }

  if (evaluation.partnerWinning) {
    // Partner is winning: do not overtake, dump the cheapest card.
    const nonTrump = legal.filter((c) => c.suit !== trump);
    const pool = nonTrump.length > 0 ? nonTrump : legal;
    return { card: lowest(pool, trump), reason: 'medium: partner is winning, play low' };
  }

  const winners = legal.filter((card) => beatsCurrentWinner(view, card));
  if (winners.length > 0) {
    const cheapest = sortedByCost(winners, trump)[0];
    // Avoid burning a trump on a trick that a partner's low card could take later;
    // medium simply takes the cheapest available win.
    return { card: cheapest, reason: 'medium: cheapest winning card' };
  }

  if (partner === evaluation.winningSeat && evaluation.playersAfter === 0) {
    return { card: lowest(legal, trump), reason: 'medium: partner already secured the trick' };
  }

  return discardDecision(view, legal, 'medium: cannot win, discard low');
}

function leadMedium(view: PlayerView, legal: readonly Card[], rng: () => number): AiDecision {
  const trump = view.trumpSuit;
  const lengths = suitLengths(view.hand);
  const nonTrumpSuits = [...lengths.entries()].filter(([suit]) => suit !== trump);
  // Cash an ace.
  const ace = legal.find((c) => c.rank === 'A' && c.suit !== trump);
  if (ace) return { card: ace, reason: 'medium: lead an ace' };

  const pool = nonTrumpSuits.length > 0 ? nonTrumpSuits : [...lengths.entries()];
  pool.sort((a, b) => b[1].length - a[1].length);
  const target = pool[0][1].filter((c) => legal.some((l) => l.id === c.id));
  if (target.length === 0) return { card: chooseRandom(legal, rng), reason: 'medium: fallback lead' };
  return { card: lowest(target, trump), reason: 'medium: lead low from longest suit' };
}

function hard(view: PlayerView, legal: readonly Card[], rng: () => number): AiDecision {
  const trump = view.trumpSuit;
  const evaluation = evaluateTrick(view);
  const tricksPlayed = view.completedTrickCount;
  const trumpsHeld = view.hand.filter((c) => c.suit === trump).length;
  const boss = legal.filter((card) => isBossCard(view, card));

  // Leading: cash guaranteed winners first, then probe with a low card.
  if (view.trick.length === 0) {
    const bossNonTrump = boss.filter((c) => c.suit !== trump);
    if (bossNonTrump.length > 0 && tricksPlayed < 12) {
      const highest = [...bossNonTrump].sort((a, b) => b.value - a.value)[0];
      return { card: highest, reason: 'hard: cash a boss card' };
    }
    return leadMedium(view, legal, rng);
  }

  if (evaluation.partnerWinning) {
    const nonTrump = legal.filter((c) => c.suit !== trump);
    const pool = nonTrump.length > 0 ? nonTrump : legal;
    return { card: lowest(pool, trump), reason: 'hard: protect partner’s winner' };
  }

  const winners = legal.filter((card) => beatsCurrentWinner(view, card));
  const cheapestWinner = winners.length > 0 ? sortedByCost(winners, trump)[0] : null;

  if (cheapestWinner) {
    const winnerIsTrump = cheapestWinner.suit === trump;
    const worthTrumping = tricksPlayed >= 6 || trumpsHeld >= 4 || evaluation.playersAfter <= 1;
    if (!winnerIsTrump || worthTrumping || isBossCard(view, cheapestWinner)) {
      return { card: cheapestWinner, reason: 'hard: take the trick at the lowest cost' };
    }
  }

  // Void in the led suit with trumps in hand: ruff when it matters.
  const voidInLed = evaluation.ledSuit !== null && !view.hand.some((c) => c.suit === evaluation.ledSuit);
  if (voidInLed && trumpsHeld > 0 && (tricksPlayed >= 5 || trumpsHeld >= 3)) {
    const lowTrump = lowest(
      legal.filter((c) => c.suit === trump),
      trump,
    );
    if (lowTrump) return { card: lowTrump, reason: 'hard: ruff a late trick' };
  }

  return discardDecision(view, legal, 'hard: cannot win, shed from shortest suit');
}

/**
 * Convenience wrapper for UI/simulation code: returns a card id or null when
 * the seat is not allowed to act.
 */
export function chooseCardId(
  view: PlayerView,
  difficulty: Difficulty,
  rng: () => number,
): string | null {
  if (view.phase !== 'playing' || view.turn !== view.you) return null;
  return chooseCard(view, difficulty, rng).card.id;
}

/** Sorted hand for display; deterministic. */
export function sortForDisplay(cards: readonly Card[]): Card[] {
  return sortHand(cards);
}
