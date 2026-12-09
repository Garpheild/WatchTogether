import type WebSocket from 'ws';

import { config } from '../config.js';
import { pool } from '../db.js';
import { ApiError } from '../lib/errors.js';
import { IntervalLimiter, TokenBucket } from '../lib/rateLimit.js';
import { iso } from '../lib/time.js';
import { parseYouTubeVideoId } from '../lib/youtube.js';
import {
  chatSendPayloadSchema,
  parseOrThrow,
  pingPayloadSchema,
  playbackCommandPayloadSchema,
  syncPayloadSchema,
  videoChangePayloadSchema,
  wsEnvelopeSchema,
} from '../schemas.js';
import { saveChatMessage } from '../services/messageService.js';
import { applyCommand, changeVideo, getPlaybackForRoom } from '../services/playbackService.js';
import {
  getActiveParticipant,
  getParticipants,
  getRoomSnapshot,
  touchActivity,
  updateConnectedAt,
  updateDisconnectedAt,
  type Actor,
  type ParticipantDto,
} from '../services/roomService.js';
import { presence, type ActiveConnection } from './presence.js';
import { errorPayload, serverEnvelope, WS_CLOSE, type ServerEnvelope } from './protocol.js';

interface ConnectionState {
  actor: Actor;
  connection: ActiveConnection;
  lastPongAt: number;
  violations: number[];
}

type ClientEnvelope = { type: string; request_id?: string; payload: unknown };

const PROTOCOL_VIOLATION_WINDOW_MS = 10_000;
const PROTOCOL_VIOLATION_LIMIT = 5;

function sendEnvelope(socket: WebSocket, envelope: ServerEnvelope): void {
  if (socket.readyState !== socket.OPEN) {
    return;
  }
  const timer = setTimeout(() => socket.terminate(), 5000);
  socket.send(JSON.stringify(envelope), (error) => {
    clearTimeout(timer);
    if (error) {
      socket.terminate();
    }
  });
}

export class RealtimeHub {
  private readonly states = new Map<WebSocket, ConnectionState>();
  private readonly chatBuckets = new Map<string, TokenBucket>();
  private readonly playbackBuckets = new Map<string, TokenBucket>();
  private readonly syncLimiter = new IntervalLimiter();
  private readonly videoLimiter = new IntervalLimiter();
  private readonly pingLimiter = new IntervalLimiter();
  private readonly graceTimers = new Map<string, NodeJS.Timeout>();
  private readonly departing = new Set<string>();
  private readonly closedRooms = new Set<string>();
  private heartbeatTimer: NodeJS.Timeout | null = null;

  start(): void {
    if (this.heartbeatTimer) {
      return;
    }
    this.heartbeatTimer = setInterval(() => this.checkHeartbeats(), config.wsHeartbeatIntervalMs);
    this.heartbeatTimer.unref();
  }

  stop(): void {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    for (const timer of this.graceTimers.values()) {
      clearTimeout(timer);
    }
    this.graceTimers.clear();
    for (const state of this.states.values()) {
      try {
        state.connection.socket.close(WS_CLOSE.serviceRestart, 'service restart');
      } catch {
        state.connection.socket.terminate();
      }
    }
  }

  async attach(socket: WebSocket, actor: Actor): Promise<void> {
    if (actor.roomStatus !== 'active' || this.closedRooms.has(actor.roomCode)) {
      socket.close(WS_CLOSE.roomClosed, 'room closed');
      return;
    }
    if (
      presence.countParticipant(actor.roomCode, actor.participantId) >= 3 ||
      presence.countRoom(actor.roomCode) >= 30
    ) {
      socket.close(WS_CLOSE.rateLimited, 'connection limit reached');
      return;
    }

    const connection: ActiveConnection = {
      socket,
      roomCode: actor.roomCode,
      participantId: actor.participantId,
      displayName: actor.displayName,
      role: actor.role,
      joinedAt: actor.joinedAt,
    };
    const state: ConnectionState = {
      actor,
      connection,
      lastPongAt: Date.now(),
      violations: [],
    };
    this.states.set(socket, state);
    const { first } = presence.add(connection);
    this.cancelGrace(actor.roomCode, actor.participantId);

    socket.on('pong', () => {
      state.lastPongAt = Date.now();
    });
    socket.on('message', (data) => {
      void this.handleRawMessage(state, data).catch((error: unknown) => {
        console.error('WebSocket message handling failed', error);
        this.sendError(state, 'internal_error', 'Internal server error', null, null);
      });
    });
    socket.on('close', () => {
      this.handleClose(state);
    });
    socket.on('error', () => {
      socket.terminate();
    });

    try {
      const snapshot = await getRoomSnapshot(actor.roomCode, actor.participantId);
      this.send(socket, 'room.snapshot', snapshot, null);
      await updateConnectedAt(actor.participantId);
      if (first) {
        const participants = await getParticipants(actor.roomCode, actor.roomId);
        const self = participants.find(
          (participant) => participant.participant_id === actor.participantId,
        );
        this.broadcast(
          actor.roomCode,
          'participant.joined',
          {
            participant: self ?? {
              participant_id: actor.participantId,
              display_name: actor.displayName,
              role: actor.role,
              is_online: true,
              joined_at: actor.joinedAt,
            },
            participants,
          },
          null,
          socket,
        );
      }
    } catch (error) {
      console.error('Failed to initialize WebSocket connection', error);
      this.sendError(state, 'internal_error', 'Failed to load room state', null, null);
      socket.close(WS_CLOSE.invalidTicket, 'failed to load room state');
    }
  }

  /** Immediately removes a participant after REST leave. */
  leaveParticipant(roomCode: string, participantId: string): void {
    const key = this.key(roomCode, participantId);
    this.departing.add(key);
    this.cancelGrace(roomCode, participantId);
    presence.closeParticipant(roomCode, participantId, WS_CLOSE.forbidden, 'participant left');
    void this.broadcastParticipantLeft(roomCode, participantId);
    setTimeout(() => this.departing.delete(key), 5000).unref();
  }

  /** Broadcasts room.closed and closes every socket with 4409. */
  closeRoom(roomCode: string, closedAt: string, closedByParticipantId: string): void {
    this.closedRooms.add(roomCode);
    for (const [key, timer] of this.graceTimers) {
      if (key.startsWith(`${roomCode}:`)) {
        clearTimeout(timer);
        this.graceTimers.delete(key);
      }
    }
    this.broadcast(roomCode, 'room.closed', {
      room_code: roomCode,
      closed_at: closedAt,
      closed_by_participant_id: closedByParticipantId,
    });
    setTimeout(() => {
      presence.closeRoom(roomCode, WS_CLOSE.roomClosed, 'room closed');
    }, 50).unref();
  }

  private handleClose(state: ConnectionState): void {
    this.states.delete(state.connection.socket);
    const { last } = presence.remove(state.connection);
    if (!last) {
      return;
    }
    const { roomCode, participantId } = state.connection;
    if (this.closedRooms.has(roomCode) || this.departing.has(this.key(roomCode, participantId))) {
      return;
    }
    this.scheduleGrace(roomCode, participantId);
  }

  private scheduleGrace(roomCode: string, participantId: string): void {
    const key = this.key(roomCode, participantId);
    this.cancelGrace(roomCode, participantId);
    const timer = setTimeout(() => {
      this.graceTimers.delete(key);
      if (presence.isOnline(roomCode, participantId)) {
        return;
      }
      void (async () => {
        try {
          await updateDisconnectedAt(participantId);
          await this.broadcastParticipantLeft(roomCode, participantId);
        } catch (error) {
          console.error('Failed to process presence grace expiry', error);
        }
      })();
    }, config.wsGracePeriodMs);
    timer.unref();
    this.graceTimers.set(key, timer);
  }

  private cancelGrace(roomCode: string, participantId: string): void {
    const key = this.key(roomCode, participantId);
    const timer = this.graceTimers.get(key);
    if (timer) {
      clearTimeout(timer);
      this.graceTimers.delete(key);
    }
  }

  private async broadcastParticipantLeft(roomCode: string, participantId: string): Promise<void> {
    const room = await this.findRoomId(roomCode);
    if (!room) {
      return;
    }
    const participants = await getParticipants(roomCode, room);
    this.broadcast(roomCode, 'participant.left', { participant_id: participantId, participants });
  }

  private async findRoomId(roomCode: string): Promise<string | null> {
    const connection = presence.connectionsForRoom(roomCode)[0];
    if (connection) {
      const found = await getActiveParticipant(roomCode, connection.participantId);
      return found?.room.id ?? null;
    }
    // No live connection left; resolve through any participant row.
    const result = await pool.query<{ id: string }>('SELECT id FROM rooms WHERE code = $1', [
      roomCode,
    ]);
    return result.rows[0]?.id ?? null;
  }

  private key(roomCode: string, participantId: string): string {
    return `${roomCode}:${participantId}`;
  }

  private send(
    socket: WebSocket,
    type: string,
    payload: unknown,
    requestId: string | null,
  ): void {
    const state = this.states.get(socket);
    const roomCode = state?.actor.roomCode ?? '';
    sendEnvelope(socket, serverEnvelope(type, roomCode, payload, requestId));
  }

  private broadcast(
    roomCode: string,
    type: string,
    payload: unknown,
    requestId: string | null = null,
    exclude?: WebSocket,
  ): void {
    for (const connection of presence.connectionsForRoom(roomCode)) {
      if (exclude && connection.socket === exclude) {
        continue;
      }
      sendEnvelope(
        connection.socket,
        serverEnvelope(type, roomCode, payload, requestId),
      );
    }
  }

  private sendError(
    state: ConnectionState,
    code: string,
    message: string,
    details: unknown,
    requestId: string | null,
  ): void {
    this.send(
      state.connection.socket,
      'error',
      errorPayload(code, message, details),
      requestId,
    );
  }

  private recordViolation(state: ConnectionState): void {
    const now = Date.now();
    state.violations = state.violations.filter(
      (timestamp) => now - timestamp < PROTOCOL_VIOLATION_WINDOW_MS,
    );
    state.violations.push(now);
    if (state.violations.length >= PROTOCOL_VIOLATION_LIMIT) {
      state.connection.socket.close(WS_CLOSE.policyViolation, 'protocol violation');
    }
  }

  private chatBucket(participantId: string): TokenBucket {
    let bucket = this.chatBuckets.get(participantId);
    if (!bucket) {
      bucket = new TokenBucket(5, 1);
      this.chatBuckets.set(participantId, bucket);
    }
    return bucket;
  }

  private playbackBucket(participantId: string): TokenBucket {
    let bucket = this.playbackBuckets.get(participantId);
    if (!bucket) {
      bucket = new TokenBucket(10, 5);
      this.playbackBuckets.set(participantId, bucket);
    }
    return bucket;
  }

  private async handleRawMessage(
    state: ConnectionState,
    data: unknown,
  ): Promise<void> {
    const text =
      typeof data === 'string'
        ? data
        : Buffer.isBuffer(data)
          ? data.toString('utf8')
          : Buffer.from(data as ArrayBuffer).toString('utf8');

    let raw: unknown;
    try {
      raw = JSON.parse(text);
    } catch {
      this.recordViolation(state);
      this.sendError(state, 'validation_error', 'Message is not valid JSON', null, null);
      return;
    }

    const rawRequestId =
      raw && typeof raw === 'object' && typeof (raw as { request_id?: unknown }).request_id === 'string'
        ? (raw as { request_id: string }).request_id
        : null;

    const parsed = wsEnvelopeSchema.safeParse(raw);
    if (!parsed.success) {
      this.recordViolation(state);
      this.sendError(
        state,
        'validation_error',
        'Message envelope is invalid',
        { fields: parsed.error.issues.map((issue) => ({ field: issue.path.join('.'), reason: issue.message })) },
        rawRequestId,
      );
      return;
    }

    const envelope = parsed.data as ClientEnvelope;
    const requestId = envelope.request_id ?? null;
    const { actor } = state;

    try {
      switch (envelope.type) {
        case 'room.sync.request': {
          parseOrThrow(syncPayloadSchema, envelope.payload);
          if (!this.syncLimiter.allow(`${actor.participantId}:room`, 5000)) {
            this.sendError(state, 'rate_limited', 'Sync requests are rate limited', null, requestId);
            return;
          }
          const snapshot = await getRoomSnapshot(actor.roomCode, actor.participantId);
          this.send(state.connection.socket, 'room.snapshot', snapshot, requestId);
          return;
        }
        case 'playback.sync.request': {
          parseOrThrow(syncPayloadSchema, envelope.payload);
          if (!this.syncLimiter.allow(`${actor.participantId}:playback`, 5000)) {
            this.sendError(state, 'rate_limited', 'Sync requests are rate limited', null, requestId);
            return;
          }
          const playback = await getPlaybackForRoom(actor.roomId);
          this.send(
            state.connection.socket,
            'playback.state',
            { reason: 'sync_request', playback },
            requestId,
          );
          return;
        }
        case 'playback.command': {
          if (state.actor.roomStatus !== 'active') {
            this.sendError(state, 'room_closed', 'Room is closed', null, requestId);
            return;
          }
          const payload = parseOrThrow(playbackCommandPayloadSchema, envelope.payload);
          if (!this.playbackBucket(actor.participantId).consume()) {
            this.sendError(state, 'rate_limited', 'Playback commands are rate limited', null, requestId);
            return;
          }
          const result = await applyCommand(actor, {
            action: payload.action,
            positionSeconds: payload.position_seconds,
          });
          if (result.noop) {
            this.send(
              state.connection.socket,
              'playback.state',
              { reason: 'command', playback: result.playback },
              requestId,
            );
          } else {
            this.broadcast(actor.roomCode, 'playback.state', {
              reason: 'command',
              playback: result.playback,
            });
          }
          void touchActivity(actor.roomId).catch(() => {});
          return;
        }
        case 'video.change': {
          if (state.actor.roomStatus !== 'active') {
            this.sendError(state, 'room_closed', 'Room is closed', null, requestId);
            return;
          }
          if (actor.role !== 'owner') {
            this.recordViolation(state);
            this.sendError(state, 'forbidden', 'Only the owner can change the video', null, requestId);
            return;
          }
          const payload = parseOrThrow(videoChangePayloadSchema, envelope.payload);
          if (!this.videoLimiter.allow(`${actor.participantId}:video`, 2000)) {
            this.sendError(state, 'rate_limited', 'Video changes are rate limited', null, requestId);
            return;
          }
          let videoId: string | null;
          try {
            videoId = parseYouTubeVideoId(payload.video_url);
          } catch {
            this.sendError(state, 'validation_error', 'Unsupported YouTube URL', null, requestId);
            return;
          }
          if (!videoId) {
            this.sendError(state, 'validation_error', 'Unsupported YouTube URL', null, requestId);
            return;
          }
          const playback = await changeVideo(actor, videoId);
          this.broadcast(actor.roomCode, 'playback.state', {
            reason: 'video_change',
            playback,
          });
          void touchActivity(actor.roomId).catch(() => {});
          return;
        }
        case 'chat.send': {
          if (state.actor.roomStatus !== 'active') {
            this.sendError(state, 'room_closed', 'Room is closed', null, requestId);
            return;
          }
          const payload = parseOrThrow(chatSendPayloadSchema, envelope.payload);
          if (!this.chatBucket(actor.participantId).consume()) {
            this.sendError(state, 'rate_limited', 'Chat messages are rate limited', null, requestId);
            return;
          }
          const message = await saveChatMessage(
            actor,
            payload.text,
            payload.client_message_id,
          );
          this.broadcast(actor.roomCode, 'chat.message', { message });
          void touchActivity(actor.roomId).catch(() => {});
          return;
        }
        case 'ping': {
          const payload = parseOrThrow(pingPayloadSchema, envelope.payload);
          if (!this.pingLimiter.allow(`${actor.participantId}:ping`, 5000)) {
            this.sendError(state, 'rate_limited', 'Ping is rate limited', null, requestId);
            return;
          }
          this.send(
            state.connection.socket,
            'pong',
            { client_time: payload.client_time ?? null },
            requestId,
          );
          return;
        }
        default: {
          this.recordViolation(state);
          this.sendError(state, 'unsupported_event', 'Unsupported event type', null, requestId);
        }
      }
    } catch (error) {
      if (error instanceof ApiError) {
        if (error.code === 'validation_error') {
          this.recordViolation(state);
        }
        this.sendError(state, error.code, error.message, error.details, requestId);
        return;
      }
      throw error;
    }
  }

  private checkHeartbeats(): void {
    const now = Date.now();
    for (const state of this.states.values()) {
      if (now - state.lastPongAt > config.wsHeartbeatIntervalMs + config.wsPongTimeoutMs) {
        state.connection.socket.terminate();
        continue;
      }
      try {
        state.connection.socket.ping();
      } catch {
        state.connection.socket.terminate();
      }
    }
  }
}

export const hub = new RealtimeHub();
