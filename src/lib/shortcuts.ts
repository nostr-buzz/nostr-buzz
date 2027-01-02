/** Asks the Hive layout to start a new post. Cancelled (preventDefault) by whoever takes it. */
export const NEW_POST_EVENT = 'nostr-buzz:new-post';
/** Opens the list of keyboard shortcuts. */
export const SHORTCUTS_EVENT = 'nostr-buzz:shortcuts';

export function openShortcuts(): void {
  window.dispatchEvent(new Event(SHORTCUTS_EVENT));
}

/** What the keyboard can do, as shown in the help sheet. `keys` are pressed one after another. */
export const SHORTCUT_GROUPS: { title: string; items: { keys: string[]; label: string }[] }[] = [
  {
    title: 'Posts',
    items: [
      { keys: ['J'], label: 'Next post' },
      { keys: ['K'], label: 'Previous post' },
      { keys: ['Enter'], label: 'Open post' },
      { keys: ['L'], label: 'Like' },
      { keys: ['R'], label: 'Reply' },
      { keys: ['T'], label: 'Repost' },
      { keys: ['N'], label: 'New post' },
    ],
  },
  {
    title: 'Chats',
    items: [
      { keys: ['Esc'], label: 'Close chat' },
      { keys: ['Alt', '↓'], label: 'Next chat' },
      { keys: ['Alt', '↑'], label: 'Previous chat' },
      { keys: ['Ctrl', 'F'], label: 'Search in chat' },
    ],
  },
  {
    title: 'Go to',
    items: [
      { keys: ['G', 'H'], label: 'Hive' },
      { keys: ['G', 'M'], label: 'Chats' },
      { keys: ['G', 'N'], label: 'Notifications' },
      { keys: ['G', 'E'], label: 'Explore' },
      { keys: ['G', 'P'], label: 'Profile' },
      { keys: ['G', 'W'], label: 'Wallet' },
      { keys: ['G', 'S'], label: 'Settings' },
    ],
  },
  {
    title: 'General',
    items: [
      { keys: ['/'], label: 'Search' },
      { keys: ['A'], label: 'Assistant' },
      { keys: ['?'], label: 'Keyboard shortcuts' },
    ],
  },
];
