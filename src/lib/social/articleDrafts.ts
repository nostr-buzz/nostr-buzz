import { z } from 'zod';

// Keep the writer's original keys and schema so previously saved drafts open in place.
const schema = z.object({
  identifier: z.uuid(), title: z.string(), summary: z.string(), topics: z.string(), image: z.string(), body: z.string(),
  updated: z.number(), emojiTags: z.array(z.array(z.string())).optional(), publishedAt: z.number().int().optional(),
});
export type ArticleDraft = z.infer<typeof schema>;
const prefix = (pubkey: string) => `nostr-buzz:article-draft:${pubkey}:`;
const transient = new Map<string, { draft: ArticleDraft; previous: string | null | undefined }>();
const removals = new EventTarget();

export const draftLibraryRoute = '/social/reads?drafts=1';
export const newDraftRoute = '/social/reads/write';
export const editDraftRoute = (identifier: string) => `${newDraftRoute}?draft=${encodeURIComponent(identifier)}`;

export function emptyDraft(identifier: string): ArticleDraft {
  return { identifier, title: '', summary: '', topics: '', image: '', body: '', updated: 0 };
}

function parseDraft(raw: string | null, identifier: string) {
  if (!raw) return;
  try {
    const result = schema.safeParse(JSON.parse(raw));
    if (result.success && result.data.identifier === identifier) return result.data;
  } catch { /* Ignore a damaged entry without hiding other drafts. */ }
}

export function readDraft(pubkey: string, identifier: string) {
  const key = prefix(pubkey) + identifier;
  const memory = transient.get(key);
  if (memory) return memory.draft;
  try {
    return parseDraft(localStorage.getItem(key), identifier);
  } catch { /* Storage may be unavailable in this browser. */ }
}

export function readDrafts(pubkey: string): ArticleDraft[] {
  const accountPrefix = prefix(pubkey);
  const keys = new Set(transient.keys());
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key?.startsWith(accountPrefix)) keys.add(key);
    }
  } catch { /* Drafts kept in this tab are still available. */ }
  const drafts: ArticleDraft[] = [];
  for (const key of keys) {
    if (!key.startsWith(accountPrefix)) continue;
    const draft = readDraft(pubkey, key.slice(accountPrefix.length));
    if (draft) drafts.push(draft);
  }
  return drafts.sort((a, b) => b.updated - a.updated);
}

export function watchDrafts(pubkey: string, refresh: () => void) {
  function onStorage(event: StorageEvent) {
    if (event.key === null || event.key.startsWith(prefix(pubkey))) refresh();
  }
  window.addEventListener('storage', onStorage);
  // A publish can finish after the writer has navigated back to the local library.
  removals.addEventListener(pubkey, refresh);
  return () => {
    window.removeEventListener('storage', onStorage);
    removals.removeEventListener(pubkey, refresh);
  };
}

export function isTabOnlyDraft(pubkey: string, identifier: string) {
  return transient.has(prefix(pubkey) + identifier);
}

export function storeDraft(pubkey: string, draft: ArticleDraft) {
  const key = prefix(pubkey) + draft.identifier;
  try {
    localStorage.setItem(key, JSON.stringify(draft));
    transient.delete(key);
  } catch {
    // Keep track of the last disk copy in case a quota failure left it behind.
    let previous = transient.get(key)?.previous;
    if (previous === undefined) {
      try { previous = localStorage.getItem(key); } catch { /* Storage is blocked. */ }
    }
    transient.set(key, { draft, previous });
  }
}

// The dialog or signer can stay open while another tab edits the same draft.
export function removeDraft(pubkey: string, expected: ArticleDraft): 'removed' | 'changed' | 'unavailable' {
  const key = prefix(pubkey) + expected.identifier;
  const memory = transient.get(key);
  if (memory && memory.draft !== expected) return 'changed';
  try {
    const raw = localStorage.getItem(key);
    if (raw !== null) {
      const stored = parseDraft(raw, expected.identifier);
      if (raw !== memory?.previous && JSON.stringify(stored) !== JSON.stringify(schema.parse(expected))) return 'changed';
      localStorage.removeItem(key);
    }
  } catch {
    if (!memory || memory.previous != null) return 'unavailable';
  }
  transient.delete(key);
  removals.dispatchEvent(new Event(pubkey));
  return 'removed';
}
