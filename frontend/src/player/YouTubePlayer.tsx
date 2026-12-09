import { useEffect, useRef, useState } from 'react';

import { Spinner } from '@/components/ui/Spinner';

import { createYouTubePlayer } from './YouTubePlayerAdapter';
import type { YouTubePlayerAdapter } from './YouTubePlayerAdapter';
import type { PlayerAdapter } from './types';

export interface YouTubePlayerProps {
  videoId: string;
  onReady: (adapter: PlayerAdapter | null) => void;
  onEmbedError?: (message: string) => void;
  retryToken?: number;
}

const OFFLINE_MESSAGE =
  'Нет подключения к интернету. Проверьте сеть и нажмите «Повторить».';

const BLOCKED_MESSAGE =
  'Не удалось загрузить плеер YouTube: браузер не получил доступ к youtube.com. ' +
  'Включите обход блокировок (zapret/VPN) или «Безопасный DNS» (DoH) в настройках браузера ' +
  'и нажмите «Повторить».';

export function YouTubePlayer({
  videoId,
  onReady,
  onEmbedError,
  retryToken = 0,
}: YouTubePlayerProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const onReadyRef = useRef(onReady);
  const onEmbedErrorRef = useRef(onEmbedError);
  const videoIdRef = useRef(videoId);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    videoIdRef.current = videoId;
  }, [videoId]);

  useEffect(() => {
    onReadyRef.current = onReady;
  }, [onReady]);

  useEffect(() => {
    onEmbedErrorRef.current = onEmbedError;
  }, [onEmbedError]);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) {
      return;
    }

    let disposed = false;
    let adapter: YouTubePlayerAdapter | null = null;
    setLoading(true);

    const fail = (message: string) => {
      if (disposed) {
        return;
      }
      setLoading(false);
      onEmbedErrorRef.current?.(message);
      onReadyRef.current(null);
    };

    createYouTubePlayer(host, {
      videoId: videoIdRef.current,
      onError: (message) => onEmbedErrorRef.current?.(message),
    })
      .then((created) => {
        if (disposed) {
          created.destroy();
          return;
        }
        adapter = created;
        setLoading(false);
        onReadyRef.current(created);
      })
      .catch((error: unknown) => {
        console.error('[player] failed to create YouTube player', error);
        const detail = error instanceof Error ? error.message : String(error);
        fail(`${navigator.onLine ? BLOCKED_MESSAGE : OFFLINE_MESSAGE} [${detail}]`);
      });

    return () => {
      disposed = true;
      adapter?.destroy();
      adapter = null;
      onReadyRef.current(null);
    };
  }, [retryToken]);

  return (
    <div className="relative h-full w-full">
      <div ref={hostRef} className="h-full w-full" />
      {loading ? (
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-3 bg-slate-950/70 text-sm text-slate-300">
          <Spinner size="lg" className="text-indigo-300" />
          Загружаю плеер YouTube
        </div>
      ) : null}
    </div>
  );
}
