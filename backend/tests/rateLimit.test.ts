import { describe, expect, it } from 'vitest';

import { FixedWindowRateLimiter, IntervalLimiter, TokenBucket } from '../src/lib/rateLimit.js';

describe('FixedWindowRateLimiter', () => {
  it('allows up to the limit and reports retry-after', () => {
    const limiter = new FixedWindowRateLimiter();
    expect(limiter.consume('ip', 2, 1000, 0).allowed).toBe(true);
    expect(limiter.consume('ip', 2, 1000, 100).allowed).toBe(true);
    const blocked = limiter.consume('ip', 2, 1000, 200);
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterSeconds).toBe(1);
    expect(limiter.consume('ip', 2, 1000, 1000).allowed).toBe(true);
  });
});

describe('TokenBucket', () => {
  it('refills over time', () => {
    const bucket = new TokenBucket(2, 1, 0);
    expect(bucket.consume(0)).toBe(true);
    expect(bucket.consume(0)).toBe(true);
    expect(bucket.consume(0)).toBe(false);
    expect(bucket.consume(1000)).toBe(true);
  });
});

describe('IntervalLimiter', () => {
  it('enforces a minimum interval per key', () => {
    const limiter = new IntervalLimiter();
    expect(limiter.allow('a', 5000, 0)).toBe(true);
    expect(limiter.allow('a', 5000, 4999)).toBe(false);
    expect(limiter.allow('b', 5000, 4999)).toBe(true);
    expect(limiter.allow('a', 5000, 5000)).toBe(true);
  });
});
