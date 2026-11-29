/** Deck, random and hand utilities shared by every game module. */
import {
  COMMITMENT_DOMAIN,
  DRBG_DOMAIN,
  RANKS,
  SUITS,
  computeDealCommitment,
  constantTimeEqualHex,
  createDeck,
  cryptoRandomInt,
  cryptoRng,
  cryptoShuffle,
  deriveCommittedDeck,
  generateShuffleSeedHex,
  isValidHex256,
  makeCard,
  mulberry32,
  randomSeed,
  serializeCanonicalDeck,
  sha256Bytes,
  sha256Hex,
  shuffle,
  sortHand,
  suitSymbol,
  verifyDealCommitment,
  type Card,
  type ComputeDealCommitmentInput,
  type DealCommitmentContext,
  type DealCommitmentVerificationInput,
  type DealCommitmentVerificationResult,
  type Rank,
  type Rng,
  type Suit,
} from '@cardarena/rules-engine';

export type {
  Card,
  ComputeDealCommitmentInput,
  DealCommitmentContext,
  DealCommitmentVerificationInput,
  DealCommitmentVerificationResult,
  Rank,
  Rng,
  Suit,
};
export {
  COMMITMENT_DOMAIN,
  DRBG_DOMAIN,
  RANKS,
  SUITS,
  computeDealCommitment,
  constantTimeEqualHex,
  createDeck,
  cryptoRandomInt,
  cryptoRng,
  cryptoShuffle,
  deriveCommittedDeck,
  generateShuffleSeedHex,
  isValidHex256,
  makeCard,
  serializeCanonicalDeck,
  sha256Bytes,
  sha256Hex,
  shuffle,
  sortHand,
  suitSymbol,
  verifyDealCommitment,
};

export const SUIT_ORDER: readonly Suit[] = ['spades', 'hearts', 'diamonds', 'clubs'];

/** Human-readable card label, e.g. `A♠`, `10♥`. Language independent. */
export function cardLabel(card: Card): string {
  return `${card.rank}${suitSymbol(card.suit)}`;
}

export function isRedCard(card: Card): boolean {
  return card.suit === 'hearts' || card.suit === 'diamonds';
}

/** Point value with face cards counting 10 (rummy, crazy eights). */
export function highPoints(card: Card): number {
  if (card.rank === 'A') return 1;
  if (card.rank === 'K' || card.rank === 'Q' || card.rank === 'J') return 10;
  return card.value;
}

/** Point value with ace low and face cards high (pasur capture maths). */
export function lowPoints(card: Card): number {
  return card.value;
}

export function rngFromSeed(seed: number): Rng {
  return mulberry32(seed >>> 0);
}

/**
 * Obtain a CSPRNG 32-bit unsigned integer (e.g., for offline AI tie-break seeds).
 * Throws if CSPRNG is unavailable — never falls back to `Date.now()` or `Math.random()`.
 */
export function randomSeedNow(): number {
  return randomSeed();
}

/**
 * Derive a deterministic round seed when a numeric test seed was supplied,
 * or return `null` so `buildDeck` uses full-entropy CSPRNG shuffling.
 */
export function deriveRoundSeed(seed: number | null | undefined, offset: number): number | null {
  return typeof seed === 'number' ? (seed + offset) >>> 0 : null;
}

/**
 * A shuffled 52-card deck.
 * - If `explicit` is supplied (tests), validates and copies it.
 * - If `seed` is a number (deterministic tests/replays), shuffles via `mulberry32(seed)`.
 * - If `seed` is `undefined` or `null` (online/unseeded play), shuffles via `cryptoShuffle` (CSPRNG).
 */
export function buildDeck(seed?: number | null, explicit?: readonly Card[]): Card[] {
  if (explicit) {
    if (explicit.length !== 52) throw new Error('An explicit deck must contain 52 cards');
    return explicit.slice();
  }
  if (typeof seed === 'number') {
    return shuffle(createDeck(), rngFromSeed(seed));
  }
  return cryptoShuffle(createDeck());
}

/** Deal `count` cards per player from the top of `deck` (mutates the deck copy). */
export function dealFrom(deck: Card[], counts: readonly number[]): Card[][] {
  const hands: Card[][] = counts.map(() => []);
  for (let round = 0; round < Math.max(...counts); round += 1) {
    counts.forEach((count, seat) => {
      if (round < count) {
        const card = deck.shift();
        if (card) hands[seat].push(card);
      }
    });
  }
  return hands;
}

export function groupByRank(cards: readonly Card[]): Map<Rank, Card[]> {
  const map = new Map<Rank, Card[]>();
  for (const card of cards) {
    const list = map.get(card.rank) ?? [];
    list.push(card);
    map.set(card.rank, list);
  }
  return map;
}

export function groupBySuit(cards: readonly Card[]): Map<Suit, Card[]> {
  const map = new Map<Suit, Card[]>();
  for (const card of cards) {
    const list = map.get(card.suit) ?? [];
    list.push(card);
    map.set(card.suit, list);
  }
  return map;
}

export function hasCard(cards: readonly Card[], id: string): boolean {
  return cards.some((card) => card.id === id);
}

export function removeCard(cards: readonly Card[], id: string): Card[] {
  return cards.filter((card) => card.id !== id);
}

export function takeCard(cards: readonly Card[], id: string): Card | undefined {
  return cards.find((card) => card.id === id);
}

export function sameRank(a: Card, b: Card): boolean {
  return a.rank === b.rank;
}

/** True when `cards` are all the same suit and form a gap-free ascending run. */
export function isRun(cards: readonly Card[]): boolean {
  if (cards.length < 3) return false;
  const suit = cards[0].suit;
  if (cards.some((card) => card.suit !== suit)) return false;
  const values = cards.map((card) => card.value).sort((a, b) => a - b);
  for (let i = 1; i < values.length; i += 1) {
    if (values[i] !== values[i - 1] + 1) return false;
  }
  return new Set(values).size === values.length;
}

/** True when every card shares a rank (a set), has distinct suits, and there are 3–4 of them. */
export function isSet(cards: readonly Card[]): boolean {
  if (cards.length < 3 || cards.length > 4) return false;
  return (
    new Set(cards.map((card) => card.rank)).size === 1 &&
    new Set(cards.map((card) => card.suit)).size === cards.length
  );
}

export function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

export function sum(values: readonly number[]): number {
  return values.reduce((total, value) => total + value, 0);
}

export function nextSeat(seat: number, playerCount: number): number {
  return (seat + 1) % playerCount;
}

export function seatsBetween(from: number, count: number): number[] {
  return Array.from({ length: count }, (_, index) => index);
}
