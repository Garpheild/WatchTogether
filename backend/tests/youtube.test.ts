import { describe, expect, it } from 'vitest';

import { canonicalVideoUrl, parseYouTubeVideoId } from '../src/lib/youtube.js';

describe('parseYouTubeVideoId', () => {
  it.each([
    ['https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=30s', 'dQw4w9WgXcQ'],
    ['https://youtu.be/dQw4w9WgXcQ?si=abc', 'dQw4w9WgXcQ'],
    ['https://www.youtube.com/embed/dQw4w9WgXcQ', 'dQw4w9WgXcQ'],
    ['https://youtube.com/shorts/dQw4w9WgXcQ', 'dQw4w9WgXcQ'],
    ['https://www.youtube.com/live/dQw4w9WgXcQ', 'dQw4w9WgXcQ'],
    ['https://music.youtube.com/watch?v=dQw4w9WgXcQ', 'dQw4w9WgXcQ'],
    ['https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ', 'dQw4w9WgXcQ'],
  ])('accepts %s', (url, expected) => {
    expect(parseYouTubeVideoId(url)).toBe(expected);
  });

  it('treats null and blank as no video', () => {
    expect(parseYouTubeVideoId(null)).toBeNull();
    expect(parseYouTubeVideoId('')).toBeNull();
    expect(parseYouTubeVideoId('   ')).toBeNull();
  });

  it.each([
    'https://youtube.com.evil.tld/watch?v=dQw4w9WgXcQ',
    'https://192.168.0.1/watch?v=dQw4w9WgXcQ',
    'javascript:alert(1)',
    'https://www.youtube.com/watch?v=short',
    'https://www.youtube.com/watch',
    'https://example.com/watch?v=dQw4w9WgXcQ',
  ])('rejects %s', (url) => {
    expect(() => parseYouTubeVideoId(url)).toThrow();
  });

  it('builds the canonical URL', () => {
    expect(canonicalVideoUrl('dQw4w9WgXcQ')).toBe(
      'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
    );
    expect(canonicalVideoUrl(null)).toBeNull();
  });
});
