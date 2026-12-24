/**
 * The in-app back arrow steps back in history, which the router reports the same way as
 * the system back gesture. The gesture animates by itself; the arrow needs our slide.
 * The arrow leaves a short-lived mark here so the shell can tell the two apart.
 */
let markedAt = 0;

export function markInAppBack(): void {
  markedAt = Date.now();
}

/** True right after the back arrow was tapped. Reading it changes nothing. */
export function wasInAppBack(): boolean {
  return Date.now() - markedAt < 1000;
}

/** Where the chat list sits in this tab's history, while it is still there. */
let listAt: number | undefined;

const historyIndex = (): number | undefined => {
  const state: unknown = window.history.state;
  const idx = typeof state === 'object' && state !== null && 'idx' in state ? state.idx : undefined;
  return typeof idx === 'number' ? idx : undefined;
};

/** Told on every page change whether the page shown is the chat list. */
export function noteChatList(shown: boolean): void {
  const idx = historyIndex();
  if (shown) listAt = idx;
  // Another page took the list's place in history: there is nothing to step back to.
  else if (idx !== undefined && idx === listAt) listAt = undefined;
}

/** How many steps back (a negative number) the chat list is, when it is behind this page. */
export function stepsBackToChatList(): number | undefined {
  const idx = historyIndex();
  return idx !== undefined && listAt !== undefined && listAt < idx ? listAt - idx : undefined;
}
