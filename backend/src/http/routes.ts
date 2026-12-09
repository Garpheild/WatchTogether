import type { Request, Response } from 'express';
import { Router } from 'express';

import { config } from '../config.js';
import { ApiError } from '../lib/errors.js';
import { FixedWindowRateLimiter } from '../lib/rateLimit.js';
import { generateAccessToken, hashToken } from '../lib/tokens.js';
import {
  createRoomSchema,
  joinRoomSchema,
  messageHistoryQuerySchema,
  parseOrThrow,
} from '../schemas.js';
import {
  authenticateAccessToken,
  closeRoom,
  createRoom,
  getMessagesPage,
  getRoomBundle,
  joinRoom,
  leaveRoom,
  type Actor,
} from '../services/roomService.js';
import { issueWsTicket } from '../services/ticketService.js';
import { hub } from '../realtime/hub.js';

const createLimiter = new FixedWindowRateLimiter();
const joinLimiter = new FixedWindowRateLimiter();
const ticketParticipantLimiter = new FixedWindowRateLimiter();
const ticketIpLimiter = new FixedWindowRateLimiter();

function clientIp(req: Request): string {
  return req.ip ?? req.socket.remoteAddress ?? 'unknown';
}

function enforceLimit(
  res: Response,
  limiter: FixedWindowRateLimiter,
  key: string,
  limit: number,
  windowMs: number,
): void {
  const result = limiter.consume(key, limit, windowMs);
  if (!result.allowed) {
    res.setHeader('Retry-After', String(result.retryAfterSeconds));
    throw new ApiError(429, 'rate_limited', 'Too many requests', {
      retry_after_seconds: result.retryAfterSeconds,
    });
  }
}

function bearerToken(req: Request): string {
  const header = req.get('authorization');
  if (!header) {
    throw new ApiError(401, 'invalid_token', 'Authorization header is missing');
  }
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  if (!match?.[1]) {
    throw new ApiError(401, 'invalid_token', 'Authorization header is malformed');
  }
  return match[1];
}

async function authenticate(req: Request, roomCode: string): Promise<Actor> {
  return authenticateAccessToken(bearerToken(req), roomCode);
}

function roomCode(req: Request): string {
  const value = req.params.room_code;
  if (Array.isArray(value)) {
    return value[0] ?? '';
  }
  return value ?? '';
}

export const apiRouter = Router();

apiRouter.get('/health', (_req, res) => {
  res.status(200).json({ status: 'ok', version: config.version });
});

apiRouter.post('/rooms', async (req, res) => {
  enforceLimit(res, createLimiter, `create:${clientIp(req)}`, 5, 60 * 60 * 1000);
  const input = parseOrThrow(createRoomSchema, req.body);
  const token = generateAccessToken();
  const { bundle } = await createRoom({
    displayName: input.display_name,
    title: input.title,
    videoId: input.video_url,
    token,
    tokenHash: hashToken(token),
  });
  res.status(201).json({ ...bundle, access_token: token });
});

apiRouter.post('/rooms/:room_code/join', async (req, res) => {
  enforceLimit(res, joinLimiter, `join:${clientIp(req)}`, 10, 60 * 1000);
  const input = parseOrThrow(joinRoomSchema, req.body);
  const token = generateAccessToken();
  const { bundle } = await joinRoom(roomCode(req), {
    displayName: input.display_name,
    tokenHash: hashToken(token),
  });
  res.status(201).json({ ...bundle, access_token: token });
});

apiRouter.get('/rooms/:room_code', async (req, res) => {
  const actor = await authenticate(req, roomCode(req));
  const bundle = await getRoomBundle(actor.roomCode, actor.participantId);
  res.status(200).json(bundle);
});

apiRouter.get('/rooms/:room_code/messages', async (req, res) => {
  const actor = await authenticate(req, roomCode(req));
  const query = parseOrThrow(messageHistoryQuerySchema, req.query, 'query.');
  const page = await getMessagesPage(
    actor.roomCode,
    actor.roomId,
    query.limit,
    query.before_id,
  );
  res.status(200).json(page);
});

apiRouter.post('/rooms/:room_code/ws-ticket', async (req, res) => {
  const actor = await authenticate(req, roomCode(req));
  if (actor.roomStatus !== 'active') {
    throw new ApiError(409, 'room_closed', 'Room is closed');
  }
  enforceLimit(
    res,
    ticketParticipantLimiter,
    `ticket-participant:${actor.participantId}`,
    10,
    60 * 1000,
  );
  enforceLimit(res, ticketIpLimiter, `ticket-ip:${clientIp(req)}`, 30, 60 * 1000);
  res.status(200).json(issueWsTicket(actor));
});

apiRouter.post('/rooms/:room_code/leave', async (req, res) => {
  const actor = await authenticate(req, roomCode(req));
  await leaveRoom(actor);
  hub.leaveParticipant(actor.roomCode, actor.participantId);
  res.status(204).end();
});

apiRouter.delete('/rooms/:room_code', async (req, res) => {
  const actor = await authenticate(req, roomCode(req));
  const result = await closeRoom(actor);
  if (result.changed) {
    hub.closeRoom(actor.roomCode, result.closedAt, actor.participantId);
  }
  res.status(204).end();
});
