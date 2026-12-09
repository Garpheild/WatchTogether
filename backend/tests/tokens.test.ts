import { describe, expect, it } from 'vitest';

import {
  generateAccessToken,
  hashToken,
  signWsTicket,
  verifyWsTicket,
} from '../src/lib/tokens.js';

describe('access tokens', () => {
  it('generates wt_ tokens with 43 base64url characters', () => {
    const token = generateAccessToken();
    expect(token).toMatch(/^wt_[A-Za-z0-9_-]{43}$/);
  });

  it('hashes deterministically to 64 lowercase hex characters', () => {
    const token = 'wt_example';
    const hash = hashToken(token);
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(hashToken(token)).toBe(hash);
    expect(hashToken(`${token}x`)).not.toBe(hash);
  });
});

describe('WebSocket tickets', () => {
  const secret = 'test-secret';
  const now = new Date('2026-01-01T00:00:00.000Z');

  it('signs and verifies claims', () => {
    const { ticket, claims } = signWsTicket(
      secret,
      { sub: 'participant', room: 'k7m2p9qx', role: 'member' },
      60,
      now,
    );
    const verified = verifyWsTicket(secret, ticket, new Date(now.getTime() + 1000));
    expect(verified.ok).toBe(true);
    if (verified.ok) {
      expect(verified.claims).toEqual(claims);
      expect(verified.claims.exp - verified.claims.iat).toBe(60);
    }
  });

  it('rejects expiry, tampering and a wrong secret', () => {
    const { ticket } = signWsTicket(
      secret,
      { sub: 'participant', room: 'k7m2p9qx', role: 'member' },
      60,
      now,
    );
    expect(verifyWsTicket(secret, ticket, new Date(now.getTime() + 61_000))).toEqual({
      ok: false,
      reason: 'expired',
    });
    expect(verifyWsTicket('other-secret', ticket, now)).toEqual({
      ok: false,
      reason: 'signature',
    });
    expect(verifyWsTicket(secret, `${ticket}x`, now)).toEqual({
      ok: false,
      reason: 'signature',
    });
    expect(verifyWsTicket(secret, 'not-a-ticket', now)).toEqual({
      ok: false,
      reason: 'malformed',
    });
  });
});
