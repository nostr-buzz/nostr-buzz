import { useSyncExternalStore } from 'react';

import type { CustomEmoji } from '@/lib/customEmoji';
import { privateStore } from '@/lib/privateStore';

/**
 * Chat messages to send later, kept on this device per account like drafts. They are sent by
 * the app when their time comes (it encrypts them then), or when it next opens.
 */
export interface ScheduledMessage {
  id: string;
  conversationId: string;
  /** The text as it will be sent (mentions already encoded). */
  content: string;
  emojis: CustomEmoji[];
  replyId?: string;
  /** The part of the replied message it quotes. */
  quote?: string;
  subject?: string;
  /** The group topic it goes to. */
  topic?: string;
  /** It arrives without a sound. */
  silent?: boolean;
  /** When to send, in milliseconds. */
  at: number;
  /** The last try failed then (milliseconds), with this error. */
  failedAt?: number;
  error?: string;
}

const PREFIX = 'nostr-buzz:scheduled-messages:';
const keyFor = (owner: string) => PREFIX + owner;

const snapshots = new Map<string, { raw: string | null; list: ScheduledMessage[] }>();
const listeners = new Set<() => void>();
const NONE: ScheduledMessage[] = [];

function isScheduled(value: unknown): value is ScheduledMessage {
  const item = value as ScheduledMessage;
  return typeof item === 'object' && item !== null && typeof item.id === 'string' && typeof item.conversationId === 'string'
    && typeof item.content === 'string' && Number.isFinite(item.at) && Array.isArray(item.emojis);
}

/** An account's scheduled messages, soonest first. The same stored text gives the same list. */
export function listScheduledMessages(owner: string): ScheduledMessage[] {
  const key = keyFor(owner);
  let raw: string | null = null;
  try {
    raw = privateStore.getItem(key);
  } catch {
    // Storage blocked: nothing saved.
  }
  const cached = snapshots.get(key);
  if (cached && cached.raw === raw) return cached.list;
  let list = NONE;
  if (raw) {
    try {
      const value: unknown = JSON.parse(raw);
      if (Array.isArray(value)) list = value.filter(isScheduled).sort((a, b) => a.at - b.at);
    } catch {
      list = NONE;
    }
  }
  snapshots.set(key, { raw, list });
  return list;
}

function save(owner: string, list: ScheduledMessage[]): void {
  const key = keyFor(owner);
  try {
    if (list.length) privateStore.setItem(key, JSON.stringify(list));
    else privateStore.removeItem(key);
  } catch {
    // Full or blocked storage: the change lives until reload.
    snapshots.set(key, { raw: list.length ? JSON.stringify(list) : null, list });
  }
  for (const listener of listeners) listener();
}

export function putScheduledMessage(owner: string, message: ScheduledMessage): void {
  save(owner, [...listScheduledMessages(owner).filter((item) => item.id !== message.id), message]);
}

export function removeScheduledMessage(owner: string, id: string): void {
  save(owner, listScheduledMessages(owner).filter((item) => item.id !== id));
}

export function subscribeScheduledMessages(listener: () => void): () => void {
  listeners.add(listener);
  // Another tab changed the list.
  const storage = (event: StorageEvent) => {
    if (event.key?.startsWith(PREFIX)) listener();
  };
  window.addEventListener('storage', storage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener('storage', storage);
  };
}

const byChat = new WeakMap<ScheduledMessage[], Map<string, ScheduledMessage[]>>();

/** Scheduled messages of an account, or of one of its chats. */
export function useScheduledMessages(owner: string | undefined, conversationId?: string): ScheduledMessage[] {
  return useSyncExternalStore(subscribeScheduledMessages, () => {
    if (!owner) return NONE;
    const all = listScheduledMessages(owner);
    if (conversationId === undefined) return all;
    // One list object per chat for each stored value, so React sees no change between reads.
    let chats = byChat.get(all);
    if (!chats) {
      chats = new Map();
      byChat.set(all, chats);
    }
    let list = chats.get(conversationId);
    if (!list) {
      list = all.filter((item) => item.conversationId === conversationId);
      chats.set(conversationId, list);
    }
    return list;
  }, () => NONE);
}
