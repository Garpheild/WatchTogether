export interface PlaybackAnchor {
  videoId: string | null;
  isPlaying: boolean;
  positionSeconds: number;
  revision: number;
  updatedAt: Date;
}

export type PlaybackAction = 'play' | 'pause' | 'seek';

export interface PlaybackCommand {
  action: PlaybackAction;
  positionSeconds: number;
}

export interface PlaybackUpdate {
  anchor: PlaybackAnchor;
  noop: boolean;
}

export type PlaybackCommandFailure = 'video_not_set' | 'stale_position';

export class PlaybackCommandError extends Error {
  readonly code: PlaybackCommandFailure;
  readonly details: unknown;

  constructor(code: PlaybackCommandFailure, message: string, details: unknown = null) {
    super(message);
    this.name = 'PlaybackCommandError';
    this.code = code;
    this.details = details;
  }
}

export const NOOP_POSITION_EPSILON_SECONDS = 0.25;
export const STALE_POSITION_TOLERANCE_SECONDS = 3;
export const MAX_POSITION_SECONDS = 86400;

export function currentPosition(anchor: PlaybackAnchor, now: Date): number {
  if (!anchor.isPlaying) {
    return anchor.positionSeconds;
  }
  const elapsed = Math.max(0, (now.getTime() - anchor.updatedAt.getTime()) / 1000);
  return anchor.positionSeconds + elapsed;
}

function clampPosition(value: number): number {
  return Math.min(MAX_POSITION_SECONDS, Math.max(0, value));
}

/**
 * Applies a playback command to the authoritative anchor.
 * Pure function: all timing is passed in, persistence happens elsewhere.
 */
export function applyPlaybackCommand(
  anchor: PlaybackAnchor,
  command: PlaybackCommand,
  now: Date,
): PlaybackUpdate {
  if (anchor.videoId === null) {
    throw new PlaybackCommandError('video_not_set', 'No video has been selected');
  }

  const serverPosition = currentPosition(anchor, now);
  const clientPosition = clampPosition(command.positionSeconds);

  if (command.action !== 'seek') {
    const drift = Math.abs(clientPosition - serverPosition);
    if (drift > STALE_POSITION_TOLERANCE_SECONDS) {
      throw new PlaybackCommandError(
        'stale_position',
        'Client position is too far from the current playback position',
        { server_position_seconds: serverPosition },
      );
    }
  }

  const nextIsPlaying =
    command.action === 'play' ? true : command.action === 'pause' ? false : anchor.isPlaying;

  const unchanged =
    nextIsPlaying === anchor.isPlaying &&
    Math.abs(clientPosition - serverPosition) < NOOP_POSITION_EPSILON_SECONDS;

  if (unchanged) {
    return { anchor, noop: true };
  }

  return {
    anchor: {
      videoId: anchor.videoId,
      isPlaying: nextIsPlaying,
      positionSeconds: clientPosition,
      revision: anchor.revision + 1,
      updatedAt: now,
    },
    noop: false,
  };
}
