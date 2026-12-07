/**
 * The router numbers the history entries it makes (`idx` in `history.state`). Entries below
 * the one this page was loaded on belong to an earlier load or another site: going Back to
 * them unloads the app, and with it any call in progress.
 */

function routerIndex(): number | undefined {
  const state: unknown = window.history.state;
  if (typeof state !== 'object' || state === null) return undefined;
  const index = (state as { idx?: unknown }).idx;
  return typeof index === 'number' ? index : undefined;
}

// Read when the app starts, before the router has written its first entry.
const firstIndex = typeof window === 'undefined' ? 0 : routerIndex() ?? 0;

/** Back from here would leave the app (or reload it). */
export function backLeavesApp(): boolean {
  const index = routerIndex();
  return index === undefined || index <= firstIndex;
}
