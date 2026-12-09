import { config } from '../config.js';
import { signWsTicket, verifyWsTicket, type WsTicketClaims } from '../lib/tokens.js';
import type { Actor } from './roomService.js';

const usedTickets = new Map<string, number>();

function cleanup(nowMs: number): void {
  for (const [jti, expiresAt] of usedTickets) {
    if (expiresAt <= nowMs) {
      usedTickets.delete(jti);
    }
  }
}

export interface IssuedTicket {
  ticket: string;
  expires_at: string;
}

export function issueWsTicket(actor: Actor): IssuedTicket {
  const { ticket, claims } = signWsTicket(
    config.appSecretKey,
    {
      sub: actor.participantId,
      room: actor.roomCode,
      role: actor.role,
    },
    config.wsTicketTtlSeconds,
  );
  return { ticket, expires_at: new Date(claims.exp * 1000).toISOString() };
}

export type TicketConsumeResult =
  | { ok: true; claims: WsTicketClaims }
  | { ok: false; reason: 'malformed' | 'signature' | 'expired' | 'claims' | 'used' };

/** Verifies the ticket signature/expiry and atomically marks its jti as used. */
export function consumeWsTicket(ticket: string): TicketConsumeResult {
  const verification = verifyWsTicket(config.appSecretKey, ticket);
  if (!verification.ok) {
    return verification;
  }
  const nowMs = Date.now();
  cleanup(nowMs);
  if (usedTickets.has(verification.claims.jti)) {
    return { ok: false, reason: 'used' };
  }
  usedTickets.set(verification.claims.jti, verification.claims.exp * 1000);
  return { ok: true, claims: verification.claims };
}
