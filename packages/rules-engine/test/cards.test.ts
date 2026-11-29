import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import {
  COMMITMENT_DOMAIN,
  cardById,
  cardsNotIn,
  computeDealCommitment,
  createDeck,
  createMatch,
  cryptoRandomInt,
  cryptoShuffle,
  deriveCommittedDeck,
  generateShuffleSeedHex,
  isRed,
  makeCard,
  mulberry32,
  RANKS,
  randomSeed,
  serializeCanonicalDeck,
  sha256Hex,
  shuffle,
  sortHand,
  SUITS,
  suitSymbol,
  verifyDealCommitment,
} from '../src/index.js';
import { TEST_PLAYERS } from './helpers.js';

describe('deck invariants', () => {
  it('contains exactly 52 unique cards', () => {
    const deck = createDeck();
    expect(deck).toHaveLength(52);
    expect(new Set(deck.map((c) => c.id)).size).toBe(52);
  });

  it('contains every suit/rank combination exactly once', () => {
    const deck = createDeck();
    for (const suit of SUITS) {
      for (const rank of RANKS) {
        const matches = deck.filter((c) => c.suit === suit && c.rank === rank);
        expect(matches, `${suit}/${rank}`).toHaveLength(1);
      }
    }
  });

  it('has no jokers and no duplicate ids', () => {
    const ids = createDeck().map((c) => c.id);
    expect(ids.some((id) => id.toLowerCase().includes('joker'))).toBe(false);
    expect(ids).toEqual([...new Set(ids)]);
  });

  it('creates stable identities for identical cards', () => {
    expect(makeCard('spades', 'A').id).toBe('s_A');
    expect(makeCard('hearts', '10').id).toBe('h_10');
    expect(makeCard('hearts', '10')).toBe(makeCard('hearts', '10'));
  });

  it('looks cards up by id', () => {
    expect(cardById('c_K')?.suit).toBe('clubs');
    expect(cardById('c_K')?.value).toBe(13);
    expect(cardById('nope')).toBeUndefined();
  });

  it('orders values ace-high', () => {
    const values = createDeck()
      .filter((c) => c.suit === 'hearts')
      .map((c) => c.value);
    expect(Math.min(...values)).toBe(2);
    expect(Math.max(...values)).toBe(14);
  });

  it('identifies red suits', () => {
    expect(isRed(makeCard('hearts', '2'))).toBe(true);
    expect(isRed(makeCard('diamonds', 'Q'))).toBe(true);
    expect(isRed(makeCard('clubs', 'Q'))).toBe(false);
  });

  it('exposes suit symbols', () => {
    expect(suitSymbol('hearts')).toBe('\u2665');
    expect(suitSymbol('spades')).toBe('\u2660');
  });

  it('sorts a hand without mutating it', () => {
    const hand = [makeCard('clubs', 'A'), makeCard('spades', '2'), makeCard('spades', 'K')];
    const sorted = sortHand(hand);
    expect(sorted.map((c) => c.id)).toEqual(['s_K', 's_2', 'c_A']);
    expect(hand.map((c) => c.id)).toEqual(['c_A', 's_2', 's_K']);
  });

  it('computes the complement of a hand', () => {
    const hand = createDeck().slice(0, 13);
    expect(cardsNotIn(hand)).toHaveLength(39);
    expect(cardsNotIn(hand).some((c) => hand.some((h) => h.id === c.id))).toBe(false);
  });

  it('produces distinct permutations on consecutive unseeded CSPRNG shuffles and matches', () => {
    const deck = createDeck();
    const s1 = cryptoShuffle(deck).map((c) => c.id).join(',');
    const s2 = cryptoShuffle(deck).map((c) => c.id).join(',');
    const s3 = shuffle(deck).map((c) => c.id).join(',');
    expect(s1).not.toBe(s2);
    expect(s2).not.toBe(s3);

    const m1 = createMatch({ players: TEST_PLAYERS, startingHakem: 0 });
    const m2 = createMatch({ players: TEST_PLAYERS, startingHakem: 0 });
    expect(m1.seed).toBeNull();
    expect(m2.seed).toBeNull();
    const d1 = [...m1.hands[0], ...m1.undealt].map((c) => c.id).join(',');
    const d2 = [...m2.hands[0], ...m2.undealt].map((c) => c.id).join(',');
    expect(d1).not.toBe(d2);
  });

  it('distributes all 52 cards uniformly across all deck positions and preserves deck integrity on CSPRNG and committed shuffles', () => {
    const deck = createDeck();
    const canonicalIds = deck.map((c) => c.id);
    const canonicalSet = new Set(canonicalIds);
    const trials = 600;

    const positionsByCard = new Map<string, Set<number>>();
    const quartilesByCard = new Map<string, [number, number, number, number]>();
    const positionSumByCard = new Map<string, number>();

    for (const id of canonicalIds) {
      positionsByCard.set(id, new Set<number>());
      quartilesByCard.set(id, [0, 0, 0, 0]);
      positionSumByCard.set(id, 0);
    }

    for (let trial = 0; trial < trials; trial += 1) {
      const shuffled = cryptoShuffle(deck);
      expect(shuffled).toHaveLength(52);
      const seenInTrial = new Set<string>();
      for (let pos = 0; pos < shuffled.length; pos += 1) {
        const card = shuffled[pos]!;
        expect(canonicalSet.has(card.id)).toBe(true);
        expect(seenInTrial.has(card.id)).toBe(false);
        seenInTrial.add(card.id);

        positionsByCard.get(card.id)!.add(pos);
        const q = Math.min(3, Math.floor(pos / 13)) as 0 | 1 | 2 | 3;
        quartilesByCard.get(card.id)![q] += 1;
        positionSumByCard.set(card.id, positionSumByCard.get(card.id)! + pos);
      }
      expect(seenInTrial.size).toBe(52);
    }

    // Input deck must never be mutated
    expect(deck.map((c) => c.id)).toEqual(canonicalIds);

    // Every single one of the 52 cards must exhibit uniform spread across positions and quartiles
    // Expected per-quartile count = 600 / 4 = 150 (std dev ≈ 10.6; [95, 205] is > 5.1 sigma)
    for (const id of canonicalIds) {
      const visited = positionsByCard.get(id)!;
      const quartiles = quartilesByCard.get(id)!;
      const meanPos = positionSumByCard.get(id)! / trials;
      expect(visited.size, `card ${id} distinct positions`).toBeGreaterThanOrEqual(42);
      for (let q = 0; q < 4; q += 1) {
        expect(quartiles[q], `card ${id} quartile ${q}`).toBeGreaterThanOrEqual(95);
        expect(quartiles[q], `card ${id} quartile ${q}`).toBeLessThanOrEqual(205);
      }
      expect(meanPos, `card ${id} mean position`).toBeGreaterThanOrEqual(20.5);
      expect(meanPos, `card ${id} mean position`).toBeLessThanOrEqual(30.5);
    }

    // Online committed shuffle path (deriveCommittedDeck with fresh CSPRNG seeds) also preserves all 52 cards and spreads every card across all 4 quartiles
    const committedQuartilesByCard = new Map<string, [number, number, number, number]>();
    for (const id of canonicalIds) {
      committedQuartilesByCard.set(id, [0, 0, 0, 0]);
    }
    const committedTrials = 240;
    for (let t = 0; t < committedTrials; t += 1) {
      const seedHex = generateShuffleSeedHex();
      const committed = deriveCommittedDeck(seedHex, {
        matchId: `stat-${t}`,
        roomCode: 'STAT01',
        gameType: 'hokm',
        roundNumber: 1,
      });
      expect(committed).toHaveLength(52);
      expect(new Set(committed.map((c) => c.id)).size).toBe(52);
      for (let pos = 0; pos < committed.length; pos += 1) {
        const q = Math.min(3, Math.floor(pos / 13)) as 0 | 1 | 2 | 3;
        committedQuartilesByCard.get(committed[pos]!.id)![q] += 1;
      }
    }
    for (const id of canonicalIds) {
      const qs = committedQuartilesByCard.get(id)!;
      for (let q = 0; q < 4; q += 1) {
        // Expected = 60, std dev ≈ 6.7; [28, 92] is ~4.8 sigma
        expect(qs[q], `committed card ${id} quartile ${q}`).toBeGreaterThanOrEqual(28);
        expect(qs[q], `committed card ${id} quartile ${q}`).toBeLessThanOrEqual(92);
      }
    }
  });

  it('supports multiple deck sizes (1, 24, 32, 36, 40, 48, 52, 104) and detects duplicate or missing cards', () => {
    const fullDeck = createDeck();
    for (const size of [1, 24, 32, 36, 40, 48, 52]) {
      const subDeck = fullDeck.slice(0, size);
      const csShuffled = cryptoShuffle(subDeck);
      const detShuffled = shuffle(subDeck, mulberry32(424242));
      const committed = deriveCommittedDeck(
        generateShuffleSeedHex(),
        { matchId: `size-${size}`, roomCode: 'SIZE01', gameType: 'hokm', roundNumber: 1 },
        subDeck,
      );
      for (const candidate of [csShuffled, detShuffled, committed]) {
        expect(candidate).toHaveLength(size);
        expect(new Set(candidate.map((c) => c.id)).size).toBe(size);
        expect(candidate.map((c) => c.id).sort()).toEqual(subDeck.map((c) => c.id).sort());
      }
    }

    // 104-card double deck (used by 2-deck games like Canasta / Spite & Malice)
    const doubleDeck = [
      ...fullDeck,
      ...fullDeck.map((c) => ({ ...c, id: `${c.id}_2` })),
    ];
    const shuffledDouble = cryptoShuffle(doubleDeck);
    expect(shuffledDouble).toHaveLength(104);
    expect(new Set(shuffledDouble.map((c) => c.id)).size).toBe(104);

    // Duplicate card detection in serializeCanonicalDeck
    const withDuplicate = fullDeck.slice();
    withDuplicate[51] = withDuplicate[0]!;
    expect(() => serializeCanonicalDeck(withDuplicate, { expectedLength: 52 })).toThrow(/duplicate/i);

    // Missing card / wrong deck length detection in serializeCanonicalDeck
    expect(() => serializeCanonicalDeck(fullDeck.slice(0, 51), { expectedLength: 52 })).toThrow(
      /Expected deck of 52 cards/i,
    );
  });

  it('supports deterministic RNG injection for reproducible tests', () => {
    const deck = createDeck();
    const a = shuffle(deck, mulberry32(987654321)).map((c) => c.id);
    const b = shuffle(deck, mulberry32(987654321)).map((c) => c.id);
    const c = shuffle(deck, mulberry32(123456789)).map((c) => c.id);
    expect(a).toEqual(b);
    expect(a).not.toEqual(c);
  });

  it('refuses to fall back to predictable RNG when Web Crypto CSPRNG is unavailable', () => {
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'crypto');
    try {
      Object.defineProperty(globalThis, 'crypto', {
        value: undefined,
        configurable: true,
        writable: true,
      });
      expect(() => cryptoRandomInt(52)).toThrow(/CSPRNG/i);
      expect(() => cryptoShuffle(createDeck())).toThrow(/CSPRNG/i);
      expect(() => randomSeed()).toThrow(/CSPRNG/i);
      expect(() => createMatch({ players: TEST_PLAYERS })).toThrow(/CSPRNG/i);
    } finally {
      if (descriptor) {
        Object.defineProperty(globalThis, 'crypto', descriptor);
      }
    }
  });

  it('implements FIPS 180-4 sha256Hex matching Node crypto and binds commitments to deck order and context', () => {
    const sample = `${COMMITMENT_DOMAIN}|matchId=m1|roomCode=ABC123|gameType=hokm|round=1`;
    expect(sha256Hex(sample)).toBe(createHash('sha256').update(sample).digest('hex'));
    expect(sha256Hex('')).toBe(createHash('sha256').update('').digest('hex'));

    const seedA = generateShuffleSeedHex();
    const seedB = generateShuffleSeedHex();
    expect(seedA).toMatch(/^[0-9a-f]{64}$/);
    expect(seedB).toMatch(/^[0-9a-f]{64}$/);
    expect(seedA).not.toBe(seedB);

    const ctx = { matchId: 'match-001', roomCode: 'ROOM42', gameType: 'hokm', roundNumber: 1 };
    const deckA1 = deriveCommittedDeck(seedA, ctx);
    const deckA2 = deriveCommittedDeck(seedA, ctx);
    const deckB = deriveCommittedDeck(seedB, ctx);
    expect(serializeCanonicalDeck(deckA1)).toBe(serializeCanonicalDeck(deckA2));
    expect(serializeCanonicalDeck(deckA1)).not.toBe(serializeCanonicalDeck(deckB));

    const commitmentA = computeDealCommitment({ shuffleSeedHex: seedA, deck: deckA1, context: ctx });
    expect(commitmentA).toMatch(/^[0-9a-f]{64}$/);

    // Changing deck order changes the commitment
    const swappedDeck = deckA1.slice();
    [swappedDeck[0], swappedDeck[1]] = [swappedDeck[1]!, swappedDeck[0]!];
    const commitmentSwapped = computeDealCommitment({
      shuffleSeedHex: seedA,
      deck: swappedDeck,
      context: ctx,
    });
    expect(commitmentSwapped).not.toBe(commitmentA);

    // Changing any context field changes both derived deck and commitment
    expect(
      computeDealCommitment({
        shuffleSeedHex: seedA,
        deck: deckA1,
        context: { ...ctx, matchId: 'match-002' },
      }),
    ).not.toBe(commitmentA);
    expect(
      computeDealCommitment({
        shuffleSeedHex: seedA,
        deck: deckA1,
        context: { ...ctx, roomCode: 'OTHER1' },
      }),
    ).not.toBe(commitmentA);
    expect(
      computeDealCommitment({
        shuffleSeedHex: seedA,
        deck: deckA1,
        context: { ...ctx, gameType: 'spades' },
      }),
    ).not.toBe(commitmentA);
    expect(
      computeDealCommitment({
        shuffleSeedHex: seedA,
        deck: deckA1,
        context: { ...ctx, roundNumber: 2 },
      }),
    ).not.toBe(commitmentA);
  });

  it('verifies valid reveals and rejects altered seeds, decks, contexts, commitments, and malformed payloads', () => {
    const seed = generateShuffleSeedHex();
    const ctx = { matchId: 'match-verify-1', roomCode: 'VRFY01', gameType: 'hokm', roundNumber: 1 };
    const deck = deriveCommittedDeck(seed, ctx);
    const commitment = computeDealCommitment({ shuffleSeedHex: seed, deck, context: ctx });

    // 1. Valid reveal passes
    const okResult = verifyDealCommitment({
      commitment,
      shuffleSeedHex: seed,
      deck,
      context: ctx,
    });
    expect(okResult.valid).toBe(true);
    expect(okResult.recomputedCommitment).toBe(commitment);
    expect(okResult.canonicalDeck).toBe(serializeCanonicalDeck(deck));

    // 2. Altered seed fails
    const otherSeed = generateShuffleSeedHex();
    const badSeed = verifyDealCommitment({
      commitment,
      shuffleSeedHex: otherSeed,
      deck,
      context: ctx,
    });
    expect(badSeed.valid).toBe(false);
    expect(badSeed.reason).toBe('DECK_ORDER_MISMATCH');

    // 3. Altered deck order fails
    const tamperedDeck = deck.slice();
    [tamperedDeck[0], tamperedDeck[51]] = [tamperedDeck[51]!, tamperedDeck[0]!];
    const badDeck = verifyDealCommitment({
      commitment,
      shuffleSeedHex: seed,
      deck: tamperedDeck,
      context: ctx,
    });
    expect(badDeck.valid).toBe(false);
    expect(badDeck.reason).toBe('DECK_ORDER_MISMATCH');

    // 4. Altered context fails
    const badContext = verifyDealCommitment({
      commitment,
      shuffleSeedHex: seed,
      deck,
      context: { ...ctx, gameType: 'pasur' },
    });
    expect(badContext.valid).toBe(false);

    // 5. Altered commitment digest fails
    const badCommitment = verifyDealCommitment({
      commitment: commitment.replace(/^[0-9a-f]/, (ch) => (ch === '0' ? '1' : '0')),
      shuffleSeedHex: seed,
      deck,
      context: ctx,
    });
    expect(badCommitment.valid).toBe(false);
    expect(badCommitment.reason).toBe('COMMITMENT_MISMATCH');

    // 6. Malformed payloads are handled safely without throwing
    for (const malformed of [
      null,
      undefined,
      'not-an-object',
      123,
      {},
      { commitment: 'short', shuffleSeedHex: seed, deck, context: ctx },
      { commitment, shuffleSeedHex: 'NOT_HEX', deck, context: ctx },
      { commitment, shuffleSeedHex: seed, deck: [], context: ctx },
      { commitment, shuffleSeedHex: seed, deck: deck.slice(0, 10), context: ctx },
      { commitment, shuffleSeedHex: seed, deck: [{ id: 'bad' }], context: ctx },
      { commitment, shuffleSeedHex: seed, deck, context: { matchId: '', roomCode: '', gameType: '' } },
    ]) {
      const res = verifyDealCommitment(malformed);
      expect(res.valid).toBe(false);
    }
  });
});
