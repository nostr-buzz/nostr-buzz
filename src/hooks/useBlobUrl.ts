import { t } from '@/lib/i18n';
import { type RefObject, useCallback, useContext, useEffect, useState } from 'react';

import { AppContext } from '@/contexts/AppContext';
import { DEFAULT_CHAT_SETTINGS } from '@/hooks/useChatSettings';
import { acquireBlobUrl, type BlobKind, EmojiNetworkError, peekBlobUrl, releaseBlobUrl } from '@/lib/media/blobs';

interface BlobState {
  key?: string;
  src?: string;
  error?: string;
  networkError?: boolean;
  progress?: number;
}

export interface BlobMedia {
  /** blob: URL to show, once downloaded. */
  src?: string;
  loading: boolean;
  error?: string;
  /** An emoji fetch failed before the browser exposed an HTTP response. */
  networkError?: boolean;
  /** 0..1 while a large file downloads, when its size is known. */
  progress?: number;
  retry: () => void;
}

/** 'avatar' and 'photo' load the original instead when smaller pictures are off in Settings. */
export function usePictureKind(kind: BlobKind): BlobKind {
  const small = useContext(AppContext)?.config.chat?.smallPictures ?? DEFAULT_CHAT_SETTINGS.smallPictures;
  if (!small && kind === 'avatar') return 'original-avatar';
  return !small && kind === 'photo' ? 'image' : kind;
}

/** Downloads `url` and gives a blob: URL for it, so the page never shows the original address. */
export function useBlobUrl(url: string | undefined, wanted: BlobKind, enabled = true): BlobMedia {
  const kind = usePictureKind(wanted);
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<BlobState>({});
  const key = url && enabled ? `${kind} ${url} ${attempt}` : undefined;

  useEffect(() => {
    if (!url || !enabled) return;
    let active = true;
    const stateKey = `${kind} ${url} ${attempt}`;
    const onProgress = (progress: number) => {
      if (active) setState((current) => ({ ...current, key: stateKey, progress }));
    };
    acquireBlobUrl(url, kind, onProgress).then(
      (src) => {
        if (active) setState({ key: stateKey, src });
      },
      (error: unknown) => {
        if (active) setState({
          key: stateKey, error: error instanceof Error ? error.message : t('Could not load it.'),
          networkError: error instanceof EmojiNetworkError,
        });
      },
    );
    return () => {
      active = false;
      releaseBlobUrl(url, kind, onProgress);
    };
  }, [url, kind, enabled, attempt]);

  const current = state.key === key ? state : {};
  const src = current.src ?? (url && enabled ? peekBlobUrl(url, kind) : undefined);
  const retry = useCallback(() => setAttempt((value) => value + 1), []);
  return { src, loading: !!key && !src && !current.error, error: current.error, networkError: current.networkError, progress: current.progress, retry };
}

/** True once the element comes near the screen (and stays true), so feeds load media lazily. */
export function useNearViewport(ref: RefObject<Element | null>, rootMargin = '1200px'): boolean {
  const [near, setNear] = useState(() => typeof IntersectionObserver === 'undefined');
  useEffect(() => {
    const element = ref.current;
    if (near || !element) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setNear(true);
          observer.disconnect();
        }
      },
      { rootMargin },
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, [ref, near, rootMargin]);
  return near;
}
