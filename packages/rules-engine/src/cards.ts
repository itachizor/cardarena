/**
 * Card primitives for CardArena.
 *
 * A standard 52-card deck, no jokers. Cards are immutable value objects with a
 * stable, unique id (`s_A`, `h_10`, ...). The id is what travels over the
 * network for a player's own cards; the rules engine never trusts ids from
 * untrusted input without verifying them against the authoritative hand.
 */

export const SUITS = ['spades', 'hearts', 'diamonds', 'clubs'] as const;
export type Suit = (typeof SUITS)[number];

export const RANKS = ['2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A'] as const;
export type Rank = (typeof RANKS)[number];

export interface Card {
  /** Stable unique id, e.g. `s_A`, `h_10`. */
  readonly id: string;
  readonly suit: Suit;
  readonly rank: Rank;
  /** Ordering value: 2..14 (Ace high). */
  readonly value: number;
}

const SUIT_SHORT: Record<Suit, string> = {
  spades: 's',
  hearts: 'h',
  diamonds: 'd',
  clubs: 'c',
};

const SUIT_SYMBOL: Record<Suit, string> = {
  spades: '\u2660',
  hearts: '\u2665',
  diamonds: '\u2666',
  clubs: '\u2663',
};

export function suitSymbol(suit: Suit): string {
  return SUIT_SYMBOL[suit];
}

export function isSuit(value: unknown): value is Suit {
  return typeof value === 'string' && (SUITS as readonly string[]).includes(value);
}

const cardsById = new Map<string, Card>();

export function rankValue(rank: Rank): number {
  return RANKS.indexOf(rank) + 2;
}

export function makeCard(suit: Suit, rank: Rank): Card {
  const id = `${SUIT_SHORT[suit]}_${rank}`;
  const existing = cardsById.get(id);
  if (existing) return existing;
  const card: Card = Object.freeze({ id, suit, rank, value: rankValue(rank) });
  cardsById.set(id, card);
  return card;
}

/** The canonical 52-card deck, ordered by suit then rank. */
export function createDeck(): Card[] {
  const deck: Card[] = [];
  for (const suit of SUITS) {
    for (const rank of RANKS) {
      deck.push(makeCard(suit, rank));
    }
  }
  return deck;
}

export function cardById(id: string): Card | undefined {
  return cardsById.get(id) ?? createDeck().find((c) => c.id === id);
}

export function isRed(card: Card): boolean {
  return card.suit === 'hearts' || card.suit === 'diamonds';
}

/** Ascending sort used only for presentation (spades, hearts, diamonds, clubs). */
export function sortHand(cards: readonly Card[], suitOrder: readonly Suit[] = SUITS): Card[] {
  const order = new Map(suitOrder.map((s, i) => [s, i]));
  return [...cards].sort((a, b) => {
    const sa = order.get(a.suit) ?? 0;
    const sb = order.get(b.suit) ?? 0;
    if (sa !== sb) return sa - sb;
    return b.value - a.value;
  });
}

/** All cards that are not in `hand` — useful for simulations and tests. */
export function cardsNotIn(hand: readonly Card[]): Card[] {
  const held = new Set(hand.map((c) => c.id));
  return createDeck().filter((c) => !held.has(c.id));
}
