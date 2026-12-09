import { describe, expect, it } from 'vitest';

import { parseOrThrow, createRoomSchema, joinRoomSchema } from '../src/schemas.js';

describe('createRoomSchema', () => {
  it('normalizes names, titles and video URLs', () => {
    const parsed = parseOrThrow(createRoomSchema, {
      display_name: '  Аня  ',
      title: '  Вечер  ',
      video_url: 'https://youtu.be/dQw4w9WgXcQ?si=abc',
    });
    expect(parsed).toEqual({
      display_name: 'Аня',
      title: 'Вечер',
      video_url: 'dQw4w9WgXcQ',
    });
  });

  it('defaults optional fields to null', () => {
    expect(parseOrThrow(createRoomSchema, { display_name: 'Аня' })).toEqual({
      display_name: 'Аня',
      title: null,
      video_url: null,
    });
  });

  it('rejects blank names and unknown fields', () => {
    expect(() => parseOrThrow(createRoomSchema, { display_name: '   ' })).toThrow();
    expect(() =>
      parseOrThrow(createRoomSchema, { display_name: 'Аня', role: 'owner' }),
    ).toThrow();
  });

  it('rejects unsupported video URLs', () => {
    expect(() =>
      parseOrThrow(createRoomSchema, {
        display_name: 'Аня',
        video_url: 'https://example.com/watch?v=dQw4w9WgXcQ',
      }),
    ).toThrow();
  });
});

describe('joinRoomSchema', () => {
  it('trims the display name', () => {
    expect(parseOrThrow(joinRoomSchema, { display_name: ' Борис ' })).toEqual({
      display_name: 'Борис',
    });
  });

  it('rejects names with control characters', () => {
    expect(() => parseOrThrow(joinRoomSchema, { display_name: 'Бо\u0000рис' })).toThrow();
  });
});
