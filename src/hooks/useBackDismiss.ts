import { useEffect, useEffectEvent } from 'react';

/**
 * Back (the Android button, the iOS swipe, the browser arrow) closes the photo viewer or
 * sheet on top instead of leaving the page under it.
 *
 * While an overlay is open it owns one extra history entry: the same URL and router state,
 * plus a marker. Back lands on the entry below, which closes the overlay. Closing it another
 * way steps back over its entry, but only while that entry is still the current one: after
 * a link inside the overlay moved on, stepping back would undo that navigation. The entry it
 * leaves behind then is skipped when Back or Forward lands on it later.
 */

const KEY = 'buzzOverlay';

interface Overlay {
  close: () => void;
  /** False while waiting for one of our own steps through history to finish. */
  pushed: boolean;
}

/**
 * Where the page is, seen from the entry of an overlay that is gone:
 * `after` it (a link moved on), `before` it with more entries beyond it,
 * or `end`: before it, and it is the last entry.
 */
type Side = 'after' | 'before' | 'end';

const open = new Map<number, Overlay>();
const leftovers = new Map<number, Side>();
const MAX_LEFTOVERS = 50;
// Grows with the clock, so entries made by this page never collide with older ones.
let seq = Date.now();
/** Our own steps through history whose popstate has not arrived yet. */
let traversals = 0;
let listening = false;

function markerOf(state: unknown): number | undefined {
  if (typeof state !== 'object' || state === null) return undefined;
  const value = (state as Record<string, unknown>)[KEY];
  return typeof value === 'number' ? value : undefined;
}

function currentMarker(): number | undefined {
  return markerOf(window.history.state);
}

function remember(id: number, side: Side): void {
  leftovers.delete(id);
  leftovers.set(id, side);
  if (leftovers.size > MAX_LEFTOVERS) leftovers.delete(leftovers.keys().next().value!);
}

function traverse(step: -1 | 1): void {
  traversals++;
  window.history.go(step);
}

function push(id: number, overlay: Overlay): void {
  overlay.pushed = true;
  // Keep the router's state (key, index), so the page under the overlay stays the same entry.
  const state: unknown = window.history.state;
  const base = typeof state === 'object' && state !== null ? state : {};
  window.history.pushState({ ...base, [KEY]: id }, '');
}

function onPopState(): void {
  if (traversals > 0) traversals--;
  const at = currentMarker();
  // Every overlay opened after the entry we landed on closes.
  for (const [id, overlay] of open) {
    if (!overlay.pushed || (at !== undefined && at >= id)) continue;
    open.delete(id);
    remember(id, 'end');
    overlay.close();
  }
  // An entry left by an overlay that is gone: step over it, in the direction of travel.
  // Landing on one that ends the history means Forward reached it: go back where we were.
  if (at !== undefined && !open.has(at)) {
    const side = leftovers.get(at) ?? 'after';
    if (side === 'before') {
      remember(at, 'after');
      traverse(1);
    } else {
      if (side === 'after') remember(at, 'before');
      traverse(-1);
    }
    return;
  }
  if (traversals > 0) return;
  for (const [id, overlay] of open) if (!overlay.pushed) push(id, overlay);
}

/** Close the overlay with Back while `active`. `onClose` must close it (set state). */
export function useBackDismiss(active: boolean, onClose: () => void): void {
  const close = useEffectEvent(onClose);

  useEffect(() => {
    if (!active) return;
    if (!listening) {
      listening = true;
      window.addEventListener('popstate', onPopState);
    }
    const id = ++seq;
    const overlay: Overlay = { close: () => close(), pushed: false };
    open.set(id, overlay);
    if (traversals === 0) push(id, overlay);
    return () => {
      // Already closed by Back, or never got its entry.
      if (!open.delete(id) || !overlay.pushed) return;
      if (currentMarker() === id) {
        remember(id, 'end');
        traverse(-1);
      } else {
        remember(id, 'after');
      }
    };
  }, [active]);
}
