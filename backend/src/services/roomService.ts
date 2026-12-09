import type { PoolClient } from 'pg';

import { pool, withTransaction } from '../db.js';
import { ApiError } from '../lib/errors.js';
import { hashToken } from '../lib/tokens.js';
import { canonicalVideoUrl } from '../lib/youtube.js';
import { iso } from '../lib/time.js';
import { presence } from '../realtime/presence.js';

export type RoomStatus = 'active' | 'closed';
export type ParticipantRole = 'owner' | 'member';

export interface RoomDto {
  room_code: string;
  title: string | null;
  status: RoomStatus;
  max_participants: number;
  created_at: string;
  closed_at: string | null;
}

export interface ParticipantDto {
  participant_id: string;
  display_name: string;
  role: ParticipantRole;
  is_online: boolean;
  joined_at: string;
}

export interface PlaybackDto {
  video_id: string | null;
  video_url: string | null;
  is_playing: boolean;
  position_seconds: number;
  updated_at: string;
  revision: number;
  updated_by_participant_id: string | null;
}

export interface MessageDto {
  message_id: number;
  room_code: string;
  participant_id: string;
  display_name: string;
  text: string;
  created_at: string;
  client_message_id: string | null;
}

export interface YouDto {
  participant_id: string;
  role: ParticipantRole;
}

export interface RoomBundle {
  room: RoomDto;
  playback: PlaybackDto;
  participants: ParticipantDto[];
  you: YouDto;
}

export interface RoomSnapshot extends RoomBundle {
  messages: MessageDto[];
}

export interface Actor {
  participantId: string;
  roomId: string;
  roomCode: string;
  role: ParticipantRole;
  displayName: string;
  joinedAt: string;
  roomStatus: RoomStatus;
  leftAt: string | null;
}

interface RoomRow {
  id: string;
  code: string;
  title: string | null;
  status: RoomStatus;
  max_participants: number;
  created_at: Date;
  closed_at: Date | null;
}

interface ParticipantRow {
  id: string;
  room_id: string;
  display_name: string;
  role: ParticipantRole;
  joined_at: Date;
  left_at: Date | null;
}

interface PlaybackRow {
  room_id: string;
  video_id: string | null;
  is_playing: boolean;
  position_seconds: number;
  revision: number;
  updated_at: Date;
  updated_by_participant_id: string | null;
}

interface MessageRow {
  id: number;
  participant_id: string;
  display_name: string;
  text: string;
  created_at: Date;
  client_message_id: string | null;
}

function mapRoom(row: RoomRow): RoomDto {
  return {
    room_code: row.code,
    title: row.title,
    status: row.status,
    max_participants: row.max_participants,
    created_at: iso(row.created_at),
    closed_at: row.closed_at ? iso(row.closed_at) : null,
  };
}

function mapParticipant(row: ParticipantRow, roomCode: string): ParticipantDto {
  return {
    participant_id: row.id,
    display_name: row.display_name,
    role: row.role,
    is_online: presence.isOnline(roomCode, row.id),
    joined_at: iso(row.joined_at),
  };
}

export function mapPlayback(row: PlaybackRow): PlaybackDto {
  return {
    video_id: row.video_id,
    video_url: canonicalVideoUrl(row.video_id),
    is_playing: row.is_playing,
    position_seconds: row.position_seconds,
    updated_at: iso(row.updated_at),
    revision: row.revision,
    updated_by_participant_id: row.updated_by_participant_id,
  };
}

export function mapMessage(row: MessageRow, roomCode: string): MessageDto {
  return {
    message_id: row.id,
    room_code: roomCode,
    participant_id: row.participant_id,
    display_name: row.display_name,
    text: row.text,
    created_at: iso(row.created_at),
    client_message_id: row.client_message_id,
  };
}

async function findRoomByCode(roomCode: string): Promise<RoomRow | null> {
  const result = await pool.query<RoomRow>(
    `SELECT id, code, title, status, max_participants, created_at, closed_at
     FROM rooms WHERE code = $1`,
    [roomCode],
  );
  return result.rows[0] ?? null;
}

export async function getParticipants(roomCode: string, roomId: string): Promise<ParticipantDto[]> {
  const result = await pool.query<ParticipantRow>(
    `SELECT id, room_id, display_name, role, joined_at, left_at
     FROM participants
     WHERE room_id = $1 AND left_at IS NULL
     ORDER BY CASE role WHEN 'owner' THEN 0 ELSE 1 END, joined_at, id`,
    [roomId],
  );
  return result.rows.map((row) => mapParticipant(row, roomCode));
}

async function getPlayback(roomId: string, client: PoolClient | typeof pool = pool): Promise<PlaybackDto> {
  const result = await client.query<PlaybackRow>(
    `SELECT room_id, video_id, is_playing, position_seconds, revision,
            updated_at, updated_by_participant_id
     FROM playback_states WHERE room_id = $1`,
    [roomId],
  );
  const row = result.rows[0];
  if (!row) {
    throw new ApiError(500, 'internal_error', 'Playback state is missing');
  }
  return mapPlayback(row);
}

export async function getRoomBundle(
  roomCode: string,
  participantId: string,
): Promise<RoomBundle> {
  const room = await findRoomByCode(roomCode);
  if (!room) {
    throw new ApiError(404, 'room_not_found', 'Room not found');
  }
  const participantResult = await pool.query<ParticipantRow>(
    `SELECT id, room_id, display_name, role, joined_at, left_at
     FROM participants WHERE id = $1 AND room_id = $2`,
    [participantId, room.id],
  );
  const participant = participantResult.rows[0];
  if (!participant) {
    throw new ApiError(404, 'room_not_found', 'Participant not found in room');
  }

  const [playback, participants] = await Promise.all([
    getPlayback(room.id),
    getParticipants(roomCode, room.id),
  ]);

  return {
    room: mapRoom(room),
    playback,
    participants,
    you: { participant_id: participant.id, role: participant.role },
  };
}

export async function getRoomSnapshot(
  roomCode: string,
  participantId: string,
): Promise<RoomSnapshot> {
  const bundle = await getRoomBundle(roomCode, participantId);
  const room = await findRoomByCode(roomCode);
  if (!room) {
    throw new ApiError(404, 'room_not_found', 'Room not found');
  }
  const messages = await getRecentMessages(room.id, roomCode, 50);
  return { ...bundle, messages };
}

export async function getRecentMessages(
  roomId: string,
  roomCode: string,
  limit: number,
): Promise<MessageDto[]> {
  const result = await pool.query<MessageRow>(
    `SELECT m.id, m.participant_id, p.display_name, m.text, m.created_at,
            m.client_message_id
     FROM messages m
     JOIN participants p ON p.id = m.participant_id
     WHERE m.room_id = $1
     ORDER BY m.id DESC
     LIMIT $2`,
    [roomId, limit],
  );
  return result.rows.reverse().map((row) => mapMessage(row, roomCode));
}

export async function getMessagesPage(
  roomCode: string,
  roomId: string,
  limit: number,
  beforeId: number | undefined,
): Promise<{ messages: MessageDto[]; has_more: boolean }> {
  const result = await pool.query<MessageRow>(
    `SELECT m.id, m.participant_id, p.display_name, m.text, m.created_at,
            m.client_message_id
     FROM messages m
     JOIN participants p ON p.id = m.participant_id
     WHERE m.room_id = $1 AND ($2::bigint IS NULL OR m.id < $2)
     ORDER BY m.id DESC
     LIMIT $3`,
    [roomId, beforeId ?? null, limit + 1],
  );

  const hasMore = result.rows.length > limit;
  const page = hasMore ? result.rows.slice(0, limit) : result.rows;
  return {
    messages: page.reverse().map((row) => mapMessage(row, roomCode)),
    has_more: hasMore,
  };
}

const CODE_ALPHABET = 'abcdefghijklmnopqrstuvwxyz0123456789';

function generateRoomCode(): string {
  const bytes = new Uint8Array(8);
  globalThis.crypto.getRandomValues(bytes);
  let code = '';
  for (const byte of bytes) {
    code += CODE_ALPHABET[byte % CODE_ALPHABET.length];
  }
  return code;
}

function isUniqueViolation(error: unknown, constraint?: string): boolean {
  if (!error || typeof error !== 'object') {
    return false;
  }
  const pgError = error as { code?: string; constraint?: string };
  return pgError.code === '23505' && (!constraint || pgError.constraint === constraint);
}

export interface CreateRoomData {
  displayName: string;
  title: string | null;
  videoId: string | null;
  token: string;
  tokenHash: string;
}

export async function createRoom(
  data: CreateRoomData,
): Promise<{ bundle: RoomBundle; participantId: string }> {
  let lastError: unknown = null;

  for (let attempt = 0; attempt < 5; attempt += 1) {
    const code = generateRoomCode();
    try {
      const participantId = await withTransaction(async (client) => {
        const roomResult = await client.query<{ id: string }>(
          `INSERT INTO rooms (code, title, max_participants)
           VALUES ($1, $2, 10)
           RETURNING id`,
          [code, data.title],
        );
        const roomId = roomResult.rows[0]?.id;
        if (!roomId) {
          throw new ApiError(500, 'internal_error', 'Failed to create room');
        }

        const ownerResult = await client.query<{ id: string }>(
          `INSERT INTO participants (room_id, display_name, role, token_hash)
           VALUES ($1, $2, 'owner', $3)
           RETURNING id`,
          [roomId, data.displayName, data.tokenHash],
        );
        const ownerId = ownerResult.rows[0]?.id;
        if (!ownerId) {
          throw new ApiError(500, 'internal_error', 'Failed to create owner');
        }

        await client.query(
          `INSERT INTO playback_states (room_id, video_id)
           VALUES ($1, $2)`,
          [roomId, data.videoId],
        );

        return ownerId;
      });

      const bundle = await getRoomBundle(code, participantId);
      return { bundle, participantId };
    } catch (error) {
      lastError = error;
      if (isUniqueViolation(error, 'uq_rooms_code')) {
        continue;
      }
      throw error;
    }
  }

  throw lastError ?? new ApiError(500, 'internal_error', 'Could not allocate room code');
}

export interface JoinRoomData {
  displayName: string;
  tokenHash: string;
}

export async function joinRoom(
  roomCode: string,
  data: JoinRoomData,
): Promise<{ bundle: RoomBundle; participantId: string }> {
  const participantId = await withTransaction(async (client) => {
    const roomResult = await client.query<{
      id: string;
      status: RoomStatus;
      max_participants: number;
    }>(
      `SELECT id, status, max_participants
       FROM rooms WHERE code = $1 FOR UPDATE`,
      [roomCode],
    );
    const room = roomResult.rows[0];
    if (!room) {
      throw new ApiError(404, 'room_not_found', 'Room not found');
    }
    if (room.status !== 'active') {
      throw new ApiError(409, 'room_closed', 'Room is closed');
    }

    const countResult = await client.query<{ active_count: number }>(
      `SELECT count(*) AS active_count
       FROM participants WHERE room_id = $1 AND left_at IS NULL`,
      [room.id],
    );
    const activeCount = countResult.rows[0]?.active_count ?? 0;
    if (activeCount >= room.max_participants) {
      throw new ApiError(409, 'room_full', 'Room has reached the maximum number of participants', {
        max_participants: room.max_participants,
      });
    }

    try {
      const insertResult = await client.query<{ id: string }>(
        `INSERT INTO participants (room_id, display_name, role, token_hash)
         VALUES ($1, $2, 'member', $3)
         RETURNING id`,
        [room.id, data.displayName, data.tokenHash],
      );
      const id = insertResult.rows[0]?.id;
      if (!id) {
        throw new ApiError(500, 'internal_error', 'Failed to create participant');
      }
      return id;
    } catch (error) {
      if (isUniqueViolation(error, 'uq_participants_room_display_name')) {
        throw new ApiError(409, 'name_taken', 'Display name is already taken');
      }
      throw error;
    }
  });

  const bundle = await getRoomBundle(roomCode, participantId);
  return { bundle, participantId };
}

export async function authenticateAccessToken(
  token: string,
  roomCode: string,
): Promise<Actor> {
  const result = await pool.query<ParticipantRow & { room_code: string; room_status: RoomStatus }>(
    `SELECT p.id, p.room_id, p.display_name, p.role, p.joined_at, p.left_at,
            r.code AS room_code, r.status AS room_status
     FROM participants p
     JOIN rooms r ON r.id = p.room_id
     WHERE p.token_hash = $1`,
    [hashToken(token)],
  );
  const row = result.rows[0];
  if (!row) {
    throw new ApiError(401, 'invalid_token', 'Access token is not valid');
  }
  if (row.room_code !== roomCode) {
    throw new ApiError(403, 'forbidden', 'Access token belongs to another room');
  }
  if (row.left_at) {
    throw new ApiError(403, 'forbidden', 'Participant has left the room');
  }
  return {
    participantId: row.id,
    roomId: row.room_id,
    roomCode: row.room_code,
    role: row.role,
    displayName: row.display_name,
    joinedAt: iso(row.joined_at),
    roomStatus: row.room_status,
    leftAt: row.left_at ? iso(row.left_at) : null,
  };
}

export async function getRoomStatus(roomCode: string): Promise<RoomStatus | null> {
  const room = await findRoomByCode(roomCode);
  return room?.status ?? null;
}

interface ActiveParticipantRow {
  id: string;
  room_id: string;
  display_name: string;
  role: ParticipantRole;
  joined_at: Date;
  left_at: Date | null;
  r_id: string;
  code: string;
  title: string | null;
  status: RoomStatus;
  max_participants: number;
  r_created_at: Date;
  closed_at: Date | null;
}

export async function getActiveParticipant(
  roomCode: string,
  participantId: string,
): Promise<{ participant: ParticipantRow; room: RoomRow } | null> {
  const result = await pool.query<ActiveParticipantRow>(
    `SELECT p.id, p.room_id, p.display_name, p.role, p.joined_at, p.left_at,
            r.id AS r_id, r.code, r.title, r.status, r.max_participants,
            r.created_at AS r_created_at, r.closed_at
     FROM participants p
     JOIN rooms r ON r.id = p.room_id
     WHERE p.id = $1 AND r.code = $2`,
    [participantId, roomCode],
  );
  const row = result.rows[0];
  if (!row) {
    return null;
  }
  return {
    participant: {
      id: row.id,
      room_id: row.room_id,
      display_name: row.display_name,
      role: row.role,
      joined_at: row.joined_at,
      left_at: row.left_at,
    },
    room: {
      id: row.r_id,
      code: row.code,
      title: row.title,
      status: row.status,
      max_participants: row.max_participants,
      created_at: row.r_created_at,
      closed_at: row.closed_at,
    },
  };
}

export async function leaveRoom(actor: Actor): Promise<void> {
  if (actor.role === 'owner') {
    throw new ApiError(409, 'owner_must_close', 'Owner must close the room instead of leaving');
  }
  const result = await pool.query(
    `UPDATE participants
     SET left_at = now(), disconnected_at = COALESCE(disconnected_at, now())
     WHERE id = $1 AND left_at IS NULL`,
    [actor.participantId],
  );
  if (result.rowCount === 0) {
    throw new ApiError(403, 'forbidden', 'Participant has already left the room');
  }
}

export async function closeRoom(
  actor: Actor,
): Promise<{ closedAt: string; changed: boolean }> {
  if (actor.role !== 'owner') {
    throw new ApiError(403, 'forbidden', 'Only the owner can close the room');
  }
  const result = await pool.query<{ closed_at: Date }>(
    `UPDATE rooms
     SET status = 'closed', closed_at = now(), last_activity_at = now()
     WHERE code = $1 AND status = 'active'
     RETURNING closed_at`,
    [actor.roomCode],
  );
  const row = result.rows[0];
  if (!row) {
    const current = await findRoomByCode(actor.roomCode);
    if (!current) {
      throw new ApiError(404, 'room_not_found', 'Room not found');
    }
    return { closedAt: current.closed_at ? iso(current.closed_at) : new Date().toISOString(), changed: false };
  }
  return { closedAt: iso(row.closed_at), changed: true };
}

export async function touchActivity(roomId: string): Promise<void> {
  await pool.query(
    `UPDATE rooms SET last_activity_at = now()
     WHERE id = $1 AND last_activity_at < now() - interval '60 seconds'`,
    [roomId],
  );
}

export async function updateConnectedAt(participantId: string): Promise<void> {
  await pool.query(
    `UPDATE participants
     SET connected_at = now(), last_seen_at = now()
     WHERE id = $1`,
    [participantId],
  );
}

export async function updateDisconnectedAt(participantId: string): Promise<void> {
  await pool.query(
    `UPDATE participants SET disconnected_at = now() WHERE id = $1`,
    [participantId],
  );
}

export async function findRoomCodeByParticipant(
  participantId: string,
): Promise<string | null> {
  const result = await pool.query<{ code: string }>(
    `SELECT r.code FROM participants p JOIN rooms r ON r.id = p.room_id WHERE p.id = $1`,
    [participantId],
  );
  return result.rows[0]?.code ?? null;
}
