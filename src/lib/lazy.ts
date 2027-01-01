import { lazy as reactLazy } from 'react';

/** Waits between tries, about a minute in all. Coming back online ends a wait early. */
const WAITS = [500, 1000, 2000, 4000, 8000, 15_000, 15_000, 15_000];

/** A part of the app that never arrived. React keeps the failure, so only a reload asks again. */
export class PartLoadError extends Error {}

function pause(ms: number): Promise<void> {
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      // In tests the page can be gone before the wait ends.
      if (typeof window !== 'undefined') window.removeEventListener('online', done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    window.addEventListener('online', done);
  });
}

/** Downloads a part of the app, trying again when a weak connection drops it. */
export async function loadPart<T>(load: () => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await load();
    } catch (error) {
      if (attempt >= WAITS.length || typeof window === 'undefined') throw new PartLoadError(error instanceof Error ? error.message : String(error), { cause: error });
      await pause(WAITS[attempt]);
    }
  }
}

/** React's `lazy`, for a phone's connection: one lost download must not take the whole app down. */
export const lazy: typeof reactLazy = (load) => reactLazy(() => loadPart(load));
