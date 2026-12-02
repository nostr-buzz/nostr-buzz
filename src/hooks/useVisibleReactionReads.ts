import { useCallback } from 'react';

import { recordVisibleReactions } from '@/lib/push/reactionReads';

interface Watch {
  owner: string;
  ids: string[];
  intersecting: boolean;
  saving: boolean;
  retryDelay: number;
  retryAt: number;
}

const watches = new Map<Element, Watch>();
let observer: IntersectionObserver | undefined;
let retry: ReturnType<typeof setTimeout> | undefined;

function stopWatching(element: Element, watch: Watch) {
  if (watches.get(element) !== watch) return;
  watches.delete(element);
  observer?.unobserve(element);
  if (watches.size) return;
  observer?.disconnect();
  observer = undefined;
  clearTimeout(retry);
  retry = undefined;
  window.removeEventListener('focus', checkVisible);
  document.removeEventListener('visibilitychange', checkVisible);
}

function checkVisible() {
  if (document.visibilityState !== 'visible' || !document.hasFocus()) return;
  for (const [element, watch] of watches) {
    if (!watch.intersecting || watch.saving) continue;
    if (watch.retryAt > Date.now()) {
      retryCheck();
      continue;
    }
    const rect = element.getBoundingClientRect();
    const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
    if (hit && element.contains(hit)) {
      watch.saving = true;
      void recordVisibleReactions(watch.owner, watch.ids).then(() => stopWatching(element, watch)).catch(() => {
        watch.saving = false;
        watch.retryAt = Date.now() + watch.retryDelay;
        watch.retryDelay = Math.min(30_000, watch.retryDelay * 2);
        retryCheck();
      });
    } else {
      // A dialog or sticky header may currently cover an otherwise intersecting control.
      retryCheck();
    }
  }
}

function retryCheck() {
  if (retry !== undefined) return;
  retry = setTimeout(() => {
    retry = undefined;
    checkVisible();
  }, 750);
}

/** Record the events behind a rendered control once the person can actually see it. */
export function useVisibleReactionReads<T extends HTMLElement>(owner?: string, ids?: readonly string[]) {
  const key = ids?.join(' ') ?? '';
  return useCallback((element: T | null) => {
    if (!element || !owner || !key || typeof IntersectionObserver === 'undefined') return;
    if (!observer) {
      observer = new IntersectionObserver(entries => {
        for (const entry of entries) {
          const watch = watches.get(entry.target);
          if (watch) watch.intersecting = entry.isIntersecting && entry.intersectionRatio >= 0.5;
        }
        checkVisible();
      }, { threshold: 0.5 });
      window.addEventListener('focus', checkVisible);
      document.addEventListener('visibilitychange', checkVisible);
    }
    const watch: Watch = { owner, ids: key.split(' '), intersecting: false, saving: false, retryAt: 0, retryDelay: 1000 };
    watches.set(element, watch);
    observer.observe(element);
    return () => stopWatching(element, watch);
  }, [owner, key]);
}
