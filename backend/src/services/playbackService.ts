import { pool, withTransaction } from '../db.js';
import { ApiError } from '../lib/errors.js';
import {
  applyPlaybackCommand,
  PlaybackCommandError,
  type PlaybackAnchor,
  type PlaybackCommand,
} from '../lib/playback.js';
import { mapPlayback, type Actor, type PlaybackDto } from './roomService.js';

interface PlaybackRow {
  room_id: string;
  video_id: string | null;
  is_playing: boolean;
  position_seconds: number;
  revision: number;
  updated_at: Date;
  updated_by_participant_id: string | null;
}

function toAnchor(row: PlaybackRow): PlaybackAnchor {
  return {
    videoId: row.video_id,
    isPlaying: row.is_playing,
    positionSeconds: row.position_seconds,
    revision: row.revision,
    updatedAt: row.updated_at,
  };
}

export async function getPlaybackForRoom(roomId: string): Promise<PlaybackDto> {
  const result = await pool.query<PlaybackRow>(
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

export interface PlaybackCommandResult {
  playback: PlaybackDto;
  noop: boolean;
}

export async function applyCommand(
  actor: Actor,
  command: PlaybackCommand,
): Promise<PlaybackCommandResult> {
  return withTransaction(async (client) => {
    const result = await client.query<PlaybackRow>(
      `SELECT room_id, video_id, is_playing, position_seconds, revision,
              updated_at, updated_by_participant_id
       FROM playback_states WHERE room_id = $1 FOR UPDATE`,
      [actor.roomId],
    );
    const row = result.rows[0];
    if (!row) {
      throw new ApiError(500, 'internal_error', 'Playback state is missing');
    }

    const now = new Date();
    let update;
    try {
      update = applyPlaybackCommand(toAnchor(row), command, now);
    } catch (error) {
      if (error instanceof PlaybackCommandError) {
        throw new ApiError(409, error.code, error.message, error.details);
      }
      throw error;
    }

    if (update.noop) {
      return { playback: mapPlayback(row), noop: true };
    }

    const updated = await client.query<PlaybackRow>(
      `UPDATE playback_states
       SET position_seconds = $2,
           is_playing = $3,
           revision = $4,
           updated_at = $5,
           updated_by_participant_id = $6
       WHERE room_id = $1
       RETURNING room_id, video_id, is_playing, position_seconds, revision,
                 updated_at, updated_by_participant_id`,
      [
        actor.roomId,
        update.anchor.positionSeconds,
        update.anchor.isPlaying,
        update.anchor.revision,
        update.anchor.updatedAt,
        actor.participantId,
      ],
    );
    const updatedRow = updated.rows[0];
    if (!updatedRow) {
      throw new ApiError(500, 'internal_error', 'Failed to update playback');
    }
    return { playback: mapPlayback(updatedRow), noop: false };
  });
}

export async function changeVideo(
  actor: Actor,
  videoId: string,
): Promise<PlaybackDto> {
  return withTransaction(async (client) => {
    const result = await client.query<PlaybackRow>(
      `UPDATE playback_states
       SET video_id = $2,
           is_playing = false,
           position_seconds = 0,
           revision = revision + 1,
           updated_at = $3,
           updated_by_participant_id = $4
       WHERE room_id = $1
       RETURNING room_id, video_id, is_playing, position_seconds, revision,
                 updated_at, updated_by_participant_id`,
      [actor.roomId, videoId, new Date(), actor.participantId],
    );
    const row = result.rows[0];
    if (!row) {
      throw new ApiError(500, 'internal_error', 'Failed to change video');
    }
    return mapPlayback(row);
  });
}
