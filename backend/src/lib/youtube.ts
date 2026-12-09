const YOUTUBE_ID = /^[A-Za-z0-9_-]{11}$/;

const ALLOWED_HOSTS = new Set([
  'youtube.com',
  'www.youtube.com',
  'm.youtube.com',
  'music.youtube.com',
  'youtu.be',
  'www.youtu.be',
  'youtube-nocookie.com',
  'www.youtube-nocookie.com',
]);

const PATH_PREFIXES = new Set(['embed', 'shorts', 'live']);

/**
 * Extracts an 11-character YouTube video id from a supported URL.
 * Returns null when the input is null/empty. Throws for unsupported URLs.
 */
export function parseYouTubeVideoId(input: string | null | undefined): string | null {
  if (input === null || input === undefined) {
    return null;
  }
  const value = input.trim();
  if (value === '') {
    return null;
  }

  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error('unsupported YouTube URL');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error('unsupported YouTube URL');
  }

  const host = url.hostname.toLowerCase();
  if (!ALLOWED_HOSTS.has(host)) {
    throw new Error('unsupported YouTube URL');
  }

  let candidate: string | null = null;
  if (host === 'youtu.be' || host === 'www.youtu.be') {
    const segment = url.pathname.split('/').filter(Boolean)[0];
    candidate = segment ?? null;
  } else if (url.pathname === '/watch') {
    candidate = url.searchParams.get('v');
  } else {
    const [prefix, id] = url.pathname.split('/').filter(Boolean);
    if (prefix && PATH_PREFIXES.has(prefix)) {
      candidate = id ?? null;
    }
  }

  if (!candidate || !YOUTUBE_ID.test(candidate)) {
    throw new Error('unsupported YouTube URL');
  }
  return candidate;
}

export function canonicalVideoUrl(videoId: string | null): string | null {
  return videoId === null ? null : `https://www.youtube.com/watch?v=${videoId}`;
}
