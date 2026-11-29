/**
 * Cryptographic and deterministic random number generation.
 *
 * Online/server matches and unseeded games use unbiased CSPRNG Fisher–Yates
 * shuffling (`cryptoShuffle` / `cryptoRandomInt`) backed by Web Crypto
 * (`globalThis.crypto.getRandomValues`), providing the full 52! (~2^225.58)
 * permutation space with zero fallback to `Math.random()` or `Date.now()`.
 *
 * Deterministic `mulberry32(seed)` is retained strictly for unit tests and
 * explicitly seeded offline simulations/replays.
 */

export type Rng = () => number;

/**
 * Mulberry32 — small, fast, deterministic 32-bit PRNG for unit tests and
 * seeded offline simulations only. Never used for unseeded/online shuffles.
 */
export function mulberry32(seed: number): Rng {
  let a = seed >>> 0;
  return function next(): number {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function requireCrypto(): Crypto {
  const cryptoApi = (globalThis as { crypto?: Crypto }).crypto;
  if (!cryptoApi || typeof cryptoApi.getRandomValues !== 'function') {
    throw new Error('CSPRNG (globalThis.crypto.getRandomValues) is required; insecure RNG fallback is disabled');
  }
  return cryptoApi;
}

/**
 * Cryptographically secure unbiased integer in [0, maxExclusive) using
 * Web Crypto CSPRNG with rejection sampling to eliminate modulo bias.
 * Throws if CSPRNG is unavailable — never falls back to `Math.random()`.
 */
export function cryptoRandomInt(maxExclusive: number): number {
  if (!Number.isInteger(maxExclusive) || maxExclusive <= 0 || maxExclusive > 0x1_0000_0000) {
    throw new RangeError(`maxExclusive must be an integer in 1..2^32, got ${maxExclusive}`);
  }
  if (maxExclusive === 1) return 0;
  const cryptoApi = requireCrypto();
  const limit = 0x1_0000_0000 - (0x1_0000_0000 % maxExclusive);
  const buf = new Uint32Array(1);
  while (true) {
    cryptoApi.getRandomValues(buf);
    const val = buf[0]!;
    if (val < limit) {
      return val % maxExclusive;
    }
  }
}

/**
 * CSPRNG-backed `Rng` returning uniform floats in [0, 1).
 * Throws if Web Crypto is unavailable.
 */
export function cryptoRng(): Rng {
  const cryptoApi = requireCrypto();
  const buf = new Uint32Array(1);
  return function next(): number {
    cryptoApi.getRandomValues(buf);
    return buf[0]! / 0x1_0000_0000;
  };
}

/**
 * Cryptographically secure Fisher–Yates shuffle using unbiased `cryptoRandomInt`
 * at every swap step (full 52! entropy for a standard deck).
 * Returns a new array and leaves the input untouched.
 */
export function cryptoShuffle<T>(items: readonly T[]): T[] {
  const out = items.slice();
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = cryptoRandomInt(i + 1);
    const tmp = out[i]!;
    out[i] = out[j]!;
    out[j] = tmp;
  }
  return out;
}

/**
 * Fisher–Yates shuffle; returns a new array and leaves the input untouched.
 * When `rng` is omitted, uses `cryptoShuffle` (unbiased CSPRNG).
 * When `rng` is provided, uses the injected deterministic `rng`.
 */
export function shuffle<T>(items: readonly T[], rng?: Rng): T[] {
  if (!rng) {
    return cryptoShuffle(items);
  }
  const out = items.slice();
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = out[i]!;
    out[i] = out[j]!;
    out[j] = tmp;
  }
  return out;
}

/**
 * Obtain a CSPRNG 32-bit unsigned integer (e.g., for offline AI tie-break seeds).
 * Throws if CSPRNG is unavailable — never falls back to `Date.now()` or `Math.random()`.
 */
export function randomSeed(): number {
  const cryptoApi = requireCrypto();
  return cryptoApi.getRandomValues(new Uint32Array(1))[0]!;
}
