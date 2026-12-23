import { useSyncExternalStore } from 'react';

/** How far each file of a chat has downloaded (0..1), by message id, while it downloads. */
const progress = new Map<string, number>();
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Whole percents only, so a bubble redraws at most a hundred times per file. */
export function setFileProgress(id: string, fraction: number | undefined): void {
  const next = fraction === undefined ? undefined : Math.min(1, Math.max(0, Math.floor(fraction * 100) / 100));
  if (progress.get(id) === next) return;
  if (next === undefined) progress.delete(id);
  else progress.set(id, next);
  for (const listener of listeners) listener();
}

/** 0..1 while the file of this message downloads and its size is known; otherwise nothing. */
export function useFileProgress(id: string): number | undefined {
  return useSyncExternalStore(subscribe, () => progress.get(id));
}
