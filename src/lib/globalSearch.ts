/** Opens the app-wide search from anywhere: a button, a menu, a shortcut. */
export const GLOBAL_SEARCH_EVENT = 'nostr-buzz:search';

export function openGlobalSearch(): void {
  window.dispatchEvent(new Event(GLOBAL_SEARCH_EVENT));
}
