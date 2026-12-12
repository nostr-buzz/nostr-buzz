/** Opens the app-wide search from anywhere: a button, a menu, a shortcut. */
export const GLOBAL_SEARCH_EVENT = 'nostr-buzz:search';

export function openGlobalSearch(opener?: HTMLElement | null): void {
  window.dispatchEvent(new CustomEvent(GLOBAL_SEARCH_EVENT, { detail: opener }));
}
