import { createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';

const TOKEN_PREFIX = 'wt_';

/** Generates an access token: `wt_` followed by 43 base64url characters. */
export function generateAccessToken(): string {
  return `${TOKEN_PREFIX}${randomBytes(32).toString('base64url')}`;
}

export function hashToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

export interface WsTicketClaims {
  sub: string;
  room: string;
  role: 'owner' | 'member';
  jti: string;
  iat: number;
  exp: number;
}

function base64urlJson(value: unknown): string {
  return Buffer.from(JSON.stringify(value), 'utf8').toString('base64url');
}

function sign(secret: string, input: string): string {
  return createHmac('sha256', secret).update(input, 'utf8').digest('base64url');
}

export function signWsTicket(
  secret: string,
  claims: Omit<WsTicketClaims, 'iat' | 'exp' | 'jti'>,
  ttlSeconds: number,
  now: Date = new Date(),
): { ticket: string; claims: WsTicketClaims } {
  const iat = Math.floor(now.getTime() / 1000);
  const fullClaims: WsTicketClaims = {
    ...claims,
    jti: randomUUID(),
    iat,
    exp: iat + ttlSeconds,
  };
  const header = base64urlJson({ alg: 'HS256', typ: 'JWT' });
  const payload = base64urlJson(fullClaims);
  const signature = sign(secret, `${header}.${payload}`);
  return { ticket: `${header}.${payload}.${signature}`, claims: fullClaims };
}

export type TicketVerification =
  | { ok: true; claims: WsTicketClaims }
  | { ok: false; reason: 'malformed' | 'signature' | 'expired' | 'claims' };

export function verifyWsTicket(
  secret: string,
  ticket: string,
  now: Date = new Date(),
): TicketVerification {
  const parts = ticket.split('.');
  if (parts.length !== 3) {
    return { ok: false, reason: 'malformed' };
  }
  const [header, payload, signature] = parts as [string, string, string];
  const expected = sign(secret, `${header}.${payload}`);
  const actualBuffer = Buffer.from(signature, 'utf8');
  const expectedBuffer = Buffer.from(expected, 'utf8');
  if (
    actualBuffer.length !== expectedBuffer.length ||
    !timingSafeEqual(actualBuffer, expectedBuffer)
  ) {
    return { ok: false, reason: 'signature' };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
  } catch {
    return { ok: false, reason: 'malformed' };
  }

  if (!parsed || typeof parsed !== 'object') {
    return { ok: false, reason: 'claims' };
  }
  const claims = parsed as Partial<WsTicketClaims>;
  if (
    typeof claims.sub !== 'string' ||
    typeof claims.room !== 'string' ||
    (claims.role !== 'owner' && claims.role !== 'member') ||
    typeof claims.jti !== 'string' ||
    typeof claims.iat !== 'number' ||
    typeof claims.exp !== 'number'
  ) {
    return { ok: false, reason: 'claims' };
  }
  if (claims.exp * 1000 <= now.getTime()) {
    return { ok: false, reason: 'expired' };
  }
  return { ok: true, claims: claims as WsTicketClaims };
}
