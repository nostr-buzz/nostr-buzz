/**
 * Posts that are not out yet, kept on this device per account: drafts to finish later, the
 * text being typed in the home composer, and scheduled posts. A scheduled post is signed when
 * it is scheduled, with its time as `created_at`, so it can go out without asking the signer
 * again (a remote signer or extension may not be around at that moment).
 */
import type { NostrEvent } from '@nostrify/nostrify';
import { useSyncExternalStore } from 'react';

import { locale } from '@/lib/i18n';

/** A photo or video already uploaded; restoring it needs no file. */
export interface DraftMedia {
  url: string;
  /** NIP-94 tags for its imeta tag. */
  tags: string[][];
  name: string;
  type: string;
}

export interface PostDraft {
  id: string;
  text: string;
  /** Set when it is a thread (NIP-7D). */
  title?: string;
  media: DraftMedia[];
  /** NIP-30 emoji tags used in the text. */
  emojis: string[][];
  /** Milliseconds. */
  savedAt: number;
}

export interface ScheduledPost {
  id: string;
  /** Signed, with `created_at` at the chosen time. */
  event: NostrEvent;
  /** What was written, to edit it or post it at once instead. */
  draft: PostDraft;
  /** The last failed try, in milliseconds, and why. Retried later. */
  failedAt?: number;
  error?: string;
}

const PREFIX = 'nostr-buzz:';
const draftsKey = (owner: string) => `${PREFIX}post-drafts:${owner}`;
const scheduledKey = (owner: string) => `${PREFIX}scheduled-posts:${owner}`;
const autosaveKey = (owner: string) => `${PREFIX}post-autosave:${owner}`;
const SCHEDULED_PREFIX = `${PREFIX}scheduled-posts:`;

/** At most this many drafts per account; the oldest go first. */
export const MAX_DRAFTS = 50;

const snapshots = new Map<string, { raw: string | null; value: unknown }>();
const listeners = new Set<() => void>();

function read<T>(key: string, fallback: T): T {
  let raw: string | null = null;
  try {
    raw = localStorage.getItem(key);
  } catch {
    // Storage blocked: nothing saved.
  }
  const cached = snapshots.get(key);
  // The same text gives the same object, so React sees no change.
  if (cached && cached.raw === raw) return cached.value as T;
  let value: T = fallback;
  if (raw) {
    try {
      value = JSON.parse(raw) as T;
    } catch {
      value = fallback;
    }
  }
  snapshots.set(key, { raw, value });
  return value;
}

function write(key: string, value: unknown, empty: boolean): void {
  try {
    if (empty) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Full or blocked storage: the change lives until reload.
    snapshots.set(key, { raw: empty ? null : JSON.stringify(value), value });
  }
  for (const listener of listeners) listener();
}

export function subscribePostQueue(listener: () => void): () => void {
  listeners.add(listener);
  // Another tab changed a list.
  const storage = (event: StorageEvent) => {
    if (event.key?.startsWith(PREFIX)) listener();
  };
  window.addEventListener('storage', storage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener('storage', storage);
  };
}

const NO_DRAFTS: PostDraft[] = [];
const NO_SCHEDULED: ScheduledPost[] = [];

function isDraft(value: unknown): value is PostDraft {
  const draft = value as PostDraft;
  return typeof draft === 'object' && draft !== null && typeof draft.id === 'string' && typeof draft.text === 'string' && Array.isArray(draft.media);
}

export function listDrafts(owner: string): PostDraft[] {
  const value = read<unknown>(draftsKey(owner), NO_DRAFTS);
  return Array.isArray(value) && value.every(isDraft) ? value : NO_DRAFTS;
}

const scheduledLists = new WeakMap<object, ScheduledPost[]>();

export function listScheduled(owner: string): ScheduledPost[] {
  const value = read<unknown>(scheduledKey(owner), NO_SCHEDULED);
  if (!Array.isArray(value)) return NO_SCHEDULED;
  // Filtered once per stored value, so every read returns the same list.
  let list = scheduledLists.get(value);
  if (!list) {
    list = (value as ScheduledPost[]).filter(item => item?.event?.pubkey === owner && isDraft(item.draft));
    scheduledLists.set(value, list);
  }
  return list;
}

/** Adds a draft, or replaces the one with the same id. Newest first. */
export function putDraft(owner: string, draft: PostDraft): void {
  const rest = listDrafts(owner).filter(item => item.id !== draft.id);
  write(draftsKey(owner), [draft, ...rest].slice(0, MAX_DRAFTS), false);
}

export function removeDraft(owner: string, id: string): void {
  const next = listDrafts(owner).filter(item => item.id !== id);
  write(draftsKey(owner), next, next.length === 0);
}

/** Soonest first. */
export function putScheduled(owner: string, post: ScheduledPost): void {
  const next = [...listScheduled(owner).filter(item => item.id !== post.id), post]
    .sort((a, b) => a.event.created_at - b.event.created_at);
  write(scheduledKey(owner), next, false);
}

export function removeScheduled(owner: string, id: string): void {
  const next = listScheduled(owner).filter(item => item.id !== id);
  write(scheduledKey(owner), next, next.length === 0);
}

export function loadAutosave(owner: string): PostDraft | undefined {
  const value = read<unknown>(autosaveKey(owner), undefined);
  return isDraft(value) ? value : undefined;
}

export function saveAutosave(owner: string, draft: PostDraft | undefined): void {
  const empty = !draft || (!draft.text.trim() && draft.media.length === 0);
  if (empty && !loadAutosave(owner)) return;
  write(autosaveKey(owner), draft, empty);
}

const replyAutosaveKey = (owner: string) => `${PREFIX}reply-autosave:${owner}`;
/** Unfinished replies and quotes kept per account; the oldest go first. */
const MAX_REPLY_AUTOSAVES = 20;

function replyAutosaves(owner: string): Record<string, PostDraft> {
  const value = read<unknown>(replyAutosaveKey(owner), undefined);
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  return Object.fromEntries(Object.entries(value).filter((entry): entry is [string, PostDraft] => isDraft(entry[1])));
}

/** What was being written as a reply to (or quote of) a post. `slot` names that post. */
export function loadReplyAutosave(owner: string, slot: string): PostDraft | undefined {
  return replyAutosaves(owner)[slot];
}

export function saveReplyAutosave(owner: string, slot: string, draft: PostDraft | undefined): void {
  const all = replyAutosaves(owner);
  const empty = !draft || (!draft.text.trim() && draft.media.length === 0);
  if (empty && !(slot in all)) return;
  if (empty) delete all[slot];
  else all[slot] = draft;
  const kept = Object.entries(all).sort((a, b) => b[1].savedAt - a[1].savedAt).slice(0, MAX_REPLY_AUTOSAVES);
  write(replyAutosaveKey(owner), Object.fromEntries(kept), kept.length === 0);
}

/** Accounts on this device with scheduled posts. */
export function scheduledOwners(): string[] {
  const owners: string[] = [];
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key?.startsWith(SCHEDULED_PREFIX)) owners.push(key.slice(SCHEDULED_PREFIX.length));
    }
  } catch {
    // Nothing to send.
  }
  return owners;
}

export function usePostDrafts(owner: string | undefined): PostDraft[] {
  return useSyncExternalStore(subscribePostQueue, () => owner ? listDrafts(owner) : NO_DRAFTS, () => NO_DRAFTS);
}

export function useScheduledPosts(owner: string | undefined): ScheduledPost[] {
  return useSyncExternalStore(subscribePostQueue, () => owner ? listScheduled(owner) : NO_SCHEDULED, () => NO_SCHEDULED);
}

/** "Tue, Dec 8, 9:00 AM" in the app's language. */
export function formatPostTime(ms: number): string {
  return new Intl.DateTimeFormat(locale(), { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(ms);
}
