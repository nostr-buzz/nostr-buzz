/**
 * Answers the user often writes, ready to put in a message. Kept on the device (encrypted while the
 * app lock is on) and sent to the account's other devices with its encrypted settings.
 */
import { privateStore } from '@/lib/privateStore';
import { foldText } from '@/lib/search';

export const MAX_SAVED_REPLIES = 30;
/** All of them travel in one event with the settings, which relays limit in size. */
export const MAX_REPLY_LENGTH = 500;

export interface SavedReply {
  id: string;
  text: string;
}

const NONE: readonly SavedReply[] = [];
const key = (owner: string) => `nostr-buzz:saved-replies:${owner}`;
const listeners = new Set<() => void>();
const loaded = new Map<string, readonly SavedReply[]>();

/** A saved or synced list, checked; undefined for anything else. */
export function readReplies(value: unknown): SavedReply[] | undefined {
  if (!Array.isArray(value) || value.length > MAX_SAVED_REPLIES) return undefined;
  const clean: SavedReply[] = [];
  for (const item of value as Partial<Record<keyof SavedReply, unknown> | null>[]) {
    if (typeof item?.id !== 'string' || !item.id || item.id.length > 64) return undefined;
    if (typeof item.text !== 'string' || !item.text.trim() || item.text.length > MAX_REPLY_LENGTH) return undefined;
    clean.push({ id: item.id, text: item.text });
  }
  return clean;
}

export function savedReplies(owner: string): readonly SavedReply[] {
  let replies = loaded.get(owner);
  if (!replies) {
    try {
      replies = readReplies(JSON.parse(privateStore.getItem(key(owner)) ?? '[]')) ?? NONE;
    } catch {
      replies = NONE;
    }
    loaded.set(owner, replies);
  }
  return replies;
}

/** Throws when it can't be saved, so nothing is shown that would be gone after a reload. */
export function setSavedReplies(owner: string, replies: readonly SavedReply[]): void {
  privateStore.setItem(key(owner), JSON.stringify(replies));
  loaded.set(owner, replies);
  for (const listener of listeners) listener();
}

/** Saves a new reply at the top, or changes one where it is. */
export function putSavedReply(owner: string, { id, text }: SavedReply): void {
  const replies = savedReplies(owner);
  const reply = { id, text: text.trim().slice(0, MAX_REPLY_LENGTH) };
  if (!reply.text) return;
  setSavedReplies(owner, replies.some((item) => item.id === id) ? replies.map((item) => (item.id === id ? reply : item)) : [reply, ...replies].slice(0, MAX_SAVED_REPLIES));
}

export function subscribeSavedReplies(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** Replies for a message that is so far only "/" and the start of a word in the reply. */
export function repliesFor(replies: readonly SavedReply[], text: string): readonly SavedReply[] {
  if (!text.startsWith('/') || text.includes('\n')) return NONE;
  const words = foldText(text.slice(1).trim());
  if (!words) return replies;
  return replies.filter((reply) => ` ${foldText(reply.text).replace(/\s+/g, ' ')}`.includes(` ${words}`));
}

if (typeof window !== 'undefined') {
  // Another tab changed them.
  window.addEventListener('storage', (event) => {
    if (event.key !== null && !event.key.startsWith(key(''))) return;
    loaded.clear();
    for (const listener of listeners) listener();
  });
}
