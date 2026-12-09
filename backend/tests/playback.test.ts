import { describe, expect, it } from 'vitest';

import {
  applyPlaybackCommand,
  currentPosition,
  PlaybackCommandError,
  type PlaybackAnchor,
} from '../src/lib/playback.js';

const created = new Date('2026-01-01T12:00:00.000Z');

function anchor(overrides: Partial<PlaybackAnchor> = {}): PlaybackAnchor {
  return {
    videoId: 'dQw4w9WgXcQ',
    isPlaying: false,
    positionSeconds: 10,
    revision: 5,
    updatedAt: created,
    ...overrides,
  };
}

describe('currentPosition', () => {
  it('does not advance while paused', () => {
    expect(currentPosition(anchor(), new Date(created.getTime() + 10_000))).toBe(10);
  });

  it('advances from the anchor while playing', () => {
    const state = anchor({ isPlaying: true });
    expect(currentPosition(state, new Date(created.getTime() + 2_500))).toBe(12.5);
  });
});

describe('applyPlaybackCommand', () => {
  it('starts playback and increments revision', () => {
    const now = new Date(created.getTime() + 1000);
    const result = applyPlaybackCommand(anchor(), { action: 'play', positionSeconds: 10.2 }, now);
    expect(result.noop).toBe(false);
    expect(result.anchor.isPlaying).toBe(true);
    expect(result.anchor.revision).toBe(6);
    expect(result.anchor.updatedAt).toBe(now);
  });

  it('pauses at the client position', () => {
    const now = new Date(created.getTime() + 2000);
    const state = anchor({ isPlaying: true });
    const result = applyPlaybackCommand(state, { action: 'pause', positionSeconds: 12 }, now);
    expect(result.anchor.isPlaying).toBe(false);
    expect(result.anchor.positionSeconds).toBe(12);
    expect(result.anchor.revision).toBe(6);
  });

  it('seek keeps the playing flag', () => {
    const state = anchor({ isPlaying: true, positionSeconds: 22 });
    const result = applyPlaybackCommand(
      state,
      { action: 'seek', positionSeconds: 120 },
      created,
    );
    expect(result.anchor.isPlaying).toBe(true);
    expect(result.anchor.positionSeconds).toBe(120);
  });

  it('treats an unchanged state as a no-op', () => {
    const state = anchor({ isPlaying: true });
    const result = applyPlaybackCommand(
      state,
      { action: 'play', positionSeconds: 10.1 },
      new Date(created.getTime() + 100),
    );
    expect(result.noop).toBe(true);
    expect(result.anchor).toBe(state);
  });

  it('rejects stale play/pause positions', () => {
    const state = anchor({ isPlaying: true });
    const invoke = () =>
      applyPlaybackCommand(
        state,
        { action: 'pause', positionSeconds: 2 },
        new Date(created.getTime() + 1000),
      );
    expect(invoke).toThrow(PlaybackCommandError);
    try {
      invoke();
    } catch (error) {
      expect(error).toBeInstanceOf(PlaybackCommandError);
      expect((error as PlaybackCommandError).code).toBe('stale_position');
      expect((error as PlaybackCommandError).details).toEqual({
        server_position_seconds: 11,
      });
    }
  });

  it('does not apply stale checks to seek', () => {
    const state = anchor({ isPlaying: true });
    expect(() =>
      applyPlaybackCommand(state, { action: 'seek', positionSeconds: 1 }, created),
    ).not.toThrow();
  });

  it('rejects commands when no video is selected', () => {
    const invoke = () =>
      applyPlaybackCommand(
        anchor({ videoId: null, positionSeconds: 0 }),
        { action: 'play', positionSeconds: 0 },
        created,
      );
    expect(invoke).toThrow(PlaybackCommandError);
    try {
      invoke();
    } catch (error) {
      expect((error as PlaybackCommandError).code).toBe('video_not_set');
    }
  });
});
