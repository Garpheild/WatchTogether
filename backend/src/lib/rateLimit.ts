export interface ConsumeResult {
  allowed: boolean;
  retryAfterSeconds: number;
}

/** Fixed-window limiter used for REST endpoints (in-memory, per process). */
export class FixedWindowRateLimiter {
  private readonly buckets = new Map<string, { count: number; resetAt: number }>();

  consume(key: string, limit: number, windowMs: number, nowMs: number = Date.now()): ConsumeResult {
    const bucket = this.buckets.get(key);
    if (!bucket || bucket.resetAt <= nowMs) {
      this.buckets.set(key, { count: 1, resetAt: nowMs + windowMs });
      this.cleanup(nowMs);
      return { allowed: true, retryAfterSeconds: 0 };
    }
    if (bucket.count >= limit) {
      return {
        allowed: false,
        retryAfterSeconds: Math.max(1, Math.ceil((bucket.resetAt - nowMs) / 1000)),
      };
    }
    bucket.count += 1;
    return { allowed: true, retryAfterSeconds: 0 };
  }

  private cleanup(nowMs: number): void {
    if (this.buckets.size < 1000) {
      return;
    }
    for (const [key, bucket] of this.buckets) {
      if (bucket.resetAt <= nowMs) {
        this.buckets.delete(key);
      }
    }
  }
}

/** Token bucket used for WebSocket events. */
export class TokenBucket {
  private tokens: number;
  private lastRefillMs: number;
  private readonly capacity: number;
  private readonly refillPerMs: number;

  constructor(capacity: number, refillPerSecond: number, nowMs: number = Date.now()) {
    this.capacity = capacity;
    this.tokens = capacity;
    this.refillPerMs = refillPerSecond / 1000;
    this.lastRefillMs = nowMs;
  }

  consume(nowMs: number = Date.now()): boolean {
    const elapsed = Math.max(0, nowMs - this.lastRefillMs);
    this.tokens = Math.min(this.capacity, this.tokens + elapsed * this.refillPerMs);
    this.lastRefillMs = nowMs;
    if (this.tokens < 1) {
      return false;
    }
    this.tokens -= 1;
    return true;
  }
}

/** Enforces a minimum interval between calls for a key. */
export class IntervalLimiter {
  private readonly lastAt = new Map<string, number>();

  allow(key: string, intervalMs: number, nowMs: number = Date.now()): boolean {
    const last = this.lastAt.get(key);
    if (last !== undefined && nowMs - last < intervalMs) {
      return false;
    }
    this.lastAt.set(key, nowMs);
    return true;
  }

  reset(key: string): void {
    this.lastAt.delete(key);
  }
}
