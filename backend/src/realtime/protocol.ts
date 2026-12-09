import { randomUUID } from 'node:crypto';

import { nowIso } from '../lib/time.js';

export const WS_CLOSE = {
  normal: 1000,
  goingAway: 1001,
  policyViolation: 1008,
  messageTooBig: 1009,
  serviceRestart: 1012,
  invalidTicket: 4401,
  forbidden: 4403,
  roomNotFound: 4404,
  roomClosed: 4409,
  rateLimited: 4429,
} as const;

export interface ServerEnvelope<T = unknown> {
  type: string;
  event_id: string;
  room_code: string;
  server_time: string;
  request_id: string | null;
  payload: T;
}

export function serverEnvelope<T>(
  type: string,
  roomCode: string,
  payload: T,
  requestId: string | null = null,
): ServerEnvelope<T> {
  return {
    type,
    event_id: randomUUID(),
    room_code: roomCode,
    server_time: nowIso(),
    request_id: requestId,
    payload,
  };
}

export function errorPayload(code: string, message: string, details: unknown = null) {
  return { code, message, details };
}
