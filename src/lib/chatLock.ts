/**
 * Locked chats: chosen chats that stay out of sight until the PIN, face or fingerprint is given
 * (see appLock.ts). The choice belongs to this device, like the PIN itself.
 *
 * Once open they stay open while one of them, or their list, is on screen, and for a minute after.
 */
const KEY = 'nostr-buzz:locked-chats';
const AWAY_MS = 60_000;
const NONE: readonly string[] = [];

type Lists = Readonly<Record<string, readonly string[]>>;

function load(): Lists {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    if (!saved || typeof saved !== 'object') return {};
    return Object.fromEntries(Object.entries(saved).filter((entry): entry is [string, string[]] =>
      Array.isArray(entry[1]) && entry[1].length > 0 && entry[1].every((id) => typeof id === 'string')));
  } catch {
    return {};
  }
}

let lists = load();
let open = false;
let holders = 0;
let awaySince: number | undefined;
let timer: ReturnType<typeof setTimeout> | undefined;
const listeners = new Set<() => void>();
const changed = () => { for (const listener of listeners) listener(); };

export function subscribeChatLock(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
export const chatsOpen = () => open;
export const lockedChatsOf = (owner: string | undefined): readonly string[] => (owner && lists[owner]) || NONE;
export const anyLockedChats = () => Object.keys(lists).length > 0;

export function closeChats() {
  clearTimeout(timer);
  awaySince = undefined;
  if (!open) return;
  open = false;
  changed();
}

/** Starts or stops the minute after which they close. */
function watch() {
  clearTimeout(timer);
  if (!open) return;
  if (holders > 0 && document.visibilityState === 'visible') {
    awaySince = undefined;
    return;
  }
  awaySince ??= Date.now();
  timer = setTimeout(closeChats, Math.max(0, awaySince + AWAY_MS - Date.now()));
}

/** Only after the PIN, face or fingerprint was right. */
export function openChats() {
  open = true;
  awaySince = undefined;
  watch();
  changed();
}

/** A locked chat or their list is on screen, until the returned function is called. */
export function holdChats(): () => void {
  holders++;
  watch();
  return () => {
    holders--;
    watch();
  };
}

export function setChatLocked(owner: string, id: string, locked: boolean) {
  const rest = lockedChatsOf(owner).filter((other) => other !== id);
  const { [owner]: _old, ...others } = lists;
  const next = locked ? [...rest, id] : rest;
  save(next.length ? { ...others, [owner]: next } : others);
}

function save(next: Lists) {
  lists = next;
  try {
    if (anyLockedChats()) localStorage.setItem(KEY, JSON.stringify(next));
    else localStorage.removeItem(KEY);
  } catch {
    // Storage blocked: locked until the app closes.
  }
  changed();
}

export function forgetLockedChats() {
  save({});
  closeChats();
}

if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => {
    // Timers sleep with the device: look at the clock first.
    if (open && awaySince !== undefined && Date.now() - awaySince >= AWAY_MS) closeChats();
    else watch();
  });
  window.addEventListener('storage', (event) => {
    if (event.key !== null && event.key !== KEY) return;
    lists = load();
    changed();
  });
}
