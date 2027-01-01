import { useSyncExternalStore } from 'react';

const motion = typeof window === 'undefined' ? undefined : window.matchMedia?.('(prefers-reduced-motion: reduce)');
function subscribe(notify: () => void) {
  motion?.addEventListener('change', notify);
  return () => motion?.removeEventListener('change', notify);
}

/** Whether the person asked their device for less motion, kept current. */
export const useLessMotion = (): boolean => useSyncExternalStore(subscribe, () => motion?.matches ?? false, () => false);
