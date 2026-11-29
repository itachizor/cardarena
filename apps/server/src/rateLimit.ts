/**
 * Bounded in-memory fixed-window rate limiter with LRU eviction.
 * Adequate for a single-node deployment; swap for Redis when the server scales
 * horizontally (documented in docs/security.md).
 */
export interface RateLimitOptions {
  windowMs: number;
  max: number;
  /** Maximum tracked keys before expired sweep + LRU eviction. Default: 10,000. */
  maxKeys?: number;
  /** Periodic sweep interval in milliseconds. Default: min(60_000, windowMs). */
  sweepIntervalMs?: number;
}

interface Bucket {
  count: number;
  resetAt: number;
}

const DEFAULT_MAX_KEYS = 10_000;

export class RateLimiter {
  private buckets = new Map<string, Bucket>();
  private sweeper: NodeJS.Timeout | null;
  private readonly maxKeys: number;

  constructor(private readonly options: RateLimitOptions) {
    this.maxKeys = Math.max(1, options.maxKeys ?? DEFAULT_MAX_KEYS);
    const interval = options.sweepIntervalMs ?? Math.min(60_000, Math.max(1_000, options.windowMs));
    this.sweeper = setInterval(() => this.sweep(), interval);
    this.sweeper.unref?.();
  }

  /** Current number of tracked keys in memory. */
  size(): number {
    return this.buckets.size;
  }

  /** Returns true when the action is allowed. */
  hit(key: string, now = Date.now()): boolean {
    const existing = this.buckets.get(key);
    if (existing && existing.resetAt > now) {
      existing.count += 1;
      // Refresh Map insertion order so active keys are retained (LRU order).
      this.buckets.delete(key);
      this.buckets.set(key, existing);
      return existing.count <= this.options.max;
    }

    if (existing) {
      this.buckets.delete(key);
    }

    if (this.buckets.size >= this.maxKeys) {
      this.sweep(now);
      while (this.buckets.size >= this.maxKeys) {
        const oldestKey = this.buckets.keys().next().value;
        if (oldestKey === undefined) break;
        this.buckets.delete(oldestKey);
      }
    }

    this.buckets.set(key, { count: 1, resetAt: now + this.options.windowMs });
    return this.options.max >= 1;
  }

  remaining(key: string, now = Date.now()): number {
    const bucket = this.buckets.get(key);
    if (!bucket || bucket.resetAt <= now) return this.options.max;
    return Math.max(0, this.options.max - bucket.count);
  }

  retryAfterSeconds(key: string, now = Date.now()): number {
    const bucket = this.buckets.get(key);
    if (!bucket || bucket.resetAt <= now) return 1;
    return Math.max(1, Math.ceil((bucket.resetAt - now) / 1000));
  }

  reset(key: string): void {
    this.buckets.delete(key);
  }

  sweep(now = Date.now()): void {
    for (const [key, bucket] of this.buckets) {
      if (bucket.resetAt <= now) this.buckets.delete(key);
    }
  }

  dispose(): void {
    if (this.sweeper) clearInterval(this.sweeper);
    this.sweeper = null;
    this.buckets.clear();
  }
}
