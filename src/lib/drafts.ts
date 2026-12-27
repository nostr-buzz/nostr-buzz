/**
 * Unsent message drafts, kept per conversation. Private social replies are scoped to the authoring account and tab.
 * The composer writes them; the chat list shows them ("Draft: …").
 */
import { useSyncExternalStore } from 'react';

import { type CustomEmoji, emojiTagsForText, readCustomEmoji } from '@/lib/customEmoji';
import { privateStore } from '@/lib/privateStore';

export const privateReplyDraftId = (owner: string, peer: string) => `private-reply:${owner}:${peer}`;
const storageForDraft = (id: string) => id.startsWith('private-reply:') ? sessionStorage : privateStore;
const draftKey = (id: string) => `nostr-buzz:draft:${id}`;

/** Drafts read so far, so the chat list doesn't hit localStorage on every render. */
const cache = new Map<string, string>();
const listeners = new Set<() => void>();

export function loadDraft(id: string): string {
  const cached = cache.get(id);
  if (cached !== undefined) return cached;
  let value = '';
  try {
    value = storageForDraft(id).getItem(draftKey(id)) ?? '';
  } catch {
    // Storage blocked: no drafts.
  }
  cache.set(id, value);
  return value;
}

const emojiKey = (id: string) => `nostr-buzz:draft-emoji:${id}`;

/** Remember exactly which images the writer picked, even before packs reload. */
export function loadDraftEmoji(id: string): CustomEmoji[] {
  try {
    const tags: unknown = JSON.parse(storageForDraft(id).getItem(emojiKey(id)) ?? '[]');
    return Array.isArray(tags) ? readCustomEmoji(tags) : [];
  } catch { return []; }
}

export function saveDraftEmoji(id: string, text: string, picked: readonly CustomEmoji[]) {
  const tags = emojiTagsForText(text, picked);
  try {
    if (tags.length) storageForDraft(id).setItem(emojiKey(id), JSON.stringify(tags));
    else storageForDraft(id).removeItem(emojiKey(id));
  } catch { /* Drafts also work in memory. */ }
}

export function saveDraft(id: string, value: string): void {
  const next = value.trim() ? value : '';
  if (loadDraft(id) === next) return;
  cache.set(id, next);
  try {
    if (next) storageForDraft(id).setItem(draftKey(id), next);
    else {
      storageForDraft(id).removeItem(draftKey(id));
      storageForDraft(id).removeItem(emojiKey(id));
    }
  } catch {
    // Drafts are a convenience.
  }
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** The saved draft for a conversation (empty when there is none). Updates as it changes. */
export function useDraft(id: string, owner?: string): string {
  return useSyncExternalStore(
    subscribe,
    () => loadDraft(owner && readSocialReplySource(owner, id) ? privateReplyDraftId(owner, id) : id),
    () => '',
  );
}

// Keep the public source beside the unsent reply across navigation and reloads in this tab.
// The sender and recipient are both part of the key, including on a shared browser.
const socialDrafts = new Map<string, string>();
const socialKey = (owner: string, recipient: string) => `nostr-buzz:reply-source:${owner}:${recipient}`;

function readSocialReplySource(owner: string, recipient: string): string {
  const key = socialKey(owner, recipient);
  const cached = socialDrafts.get(key);
  if (cached !== undefined) return cached;
  try { return sessionStorage.getItem(key) ?? ''; } catch { return ''; }
}

export function setSocialReplyDraft(owner: string, recipient: string, uri: string) {
  const key = socialKey(owner, recipient);
  if (uri === readSocialReplySource(owner, recipient)) return;
  socialDrafts.set(key, uri);
  try {
    if (uri) sessionStorage.setItem(key, uri);
    else sessionStorage.removeItem(key);
  } catch { /* The in-memory draft remains available in this tab. */ }
  saveDraft(privateReplyDraftId(owner, recipient), '');
  for (const listener of listeners) listener();
}

/**
 * Brings back a private reply that failed to send: its post and its text. Skipped when another
 * reply or a new message was started meanwhile, so nothing typed since is replaced.
 */
export function restoreSocialReplyDraft(owner: string, recipient: string, uri: string, text: string, emojis: readonly CustomEmoji[]): boolean {
  if (readSocialReplySource(owner, recipient) || loadDraft(recipient).trim()) return false;
  setSocialReplyDraft(owner, recipient, uri);
  const id = privateReplyDraftId(owner, recipient);
  saveDraft(id, text);
  if (emojis.length) saveDraftEmoji(id, text, emojis);
  return true;
}

export function useSocialReplyDraft(owner: string, recipient: string): string {
  return useSyncExternalStore(subscribe, () => readSocialReplySource(owner, recipient), () => '');
}
