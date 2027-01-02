import { type NostrEvent, type NostrMetadata, NSchema as n } from '@nostrify/nostrify';
import type { QueryClient } from '@tanstack/react-query';
import { verifyEvent } from 'nostr-tools';

import { importedProfile } from '@/lib/move/imported';

export interface AuthorProfile {
  event: NostrEvent;
  metadata: NostrMetadata;
}

export const authorKey = (pubkey: string) => ['nostr', 'author', pubkey] as const;
const metadataSchema = n.json().pipe(n.metadata());

function newer(candidate: NostrEvent, current: NostrEvent) {
  return candidate.created_at > current.created_at || (candidate.created_at === current.created_at && candidate.id < current.id);
}

// Small independent buckets keep the first render synchronous without parsing every known profile.
// The entire cache occupies at most 1 Mi UTF-16 code units, leaving room for other app settings.
const BUCKET_LIMIT = 16 * 1024;
const bucketKey = (pubkey: string) => 'nostr-buzz:profiles:v1:' + (parseInt(pubkey.slice(0, 2), 16) % 64);
const parsedBuckets = new Map<string, { raw: string; entries: NostrEvent[] }>();
function bucket(pubkey: string): NostrEvent[] {
  try {
    const key = bucketKey(pubkey);
    const raw = localStorage.getItem(key);
    if (!raw) return [];
    const previous = parsedBuckets.get(key);
    if (previous?.raw === raw) return previous.entries;
    const data: unknown = JSON.parse(raw);
    const entries: NostrEvent[] = Array.isArray(data) ? data.filter(entry => entry && typeof entry.pubkey === 'string') : [];
    parsedBuckets.set(key, { raw, entries });
    return entries;
  } catch {
    return [];
  }
}

function profile(event: NostrEvent | undefined, pubkey: string): AuthorProfile | undefined {
  if (!event || event.kind !== 0 || event.pubkey !== pubkey) return;
  try {
    if (!verifyEvent(event)) return;
    const parsed = metadataSchema.safeParse(event.content);
    return parsed.success ? { event, metadata: parsed.data } : undefined;
  } catch {
    return;
  }
}

export function storedAuthor(pubkey: string) {
  if (!pubkey) return;
  const brought = importedProfile(pubkey);
  if (brought) return brought;
  return profile(bucket(pubkey).find(event => event.pubkey === pubkey), pubkey);
}

export function cachedAuthor(client: QueryClient, pubkey: string) {
  return client.getQueryData<AuthorProfile>(authorKey(pubkey)) ?? storedAuthor(pubkey);
}

/** Merge at response time, so concurrent searches and relay reads cannot roll back a profile. */
export function rememberAuthor(client: QueryClient, pubkey: string, event: NostrEvent): AuthorProfile | undefined {
  const cached = cachedAuthor(client, pubkey);
  if (cached && !newer(event, cached.event)) return cached;
  const next = profile(event, pubkey);
  if (!next) return cached;

  const save = () => {
    const entries = bucket(pubkey);
    const previous = entries.find(row => row.pubkey === pubkey);
    if (previous && !newer(event, previous) && profile(previous, pubkey)) return;
    const remaining = entries.filter(row => row.pubkey !== pubkey);
    remaining.unshift(event);
    let encoded = JSON.stringify(remaining);
    while (encoded.length > BUCKET_LIMIT && remaining.length > 1) {
      remaining.pop();
      encoded = JSON.stringify(remaining);
    }
    if (encoded.length <= BUCKET_LIMIT) localStorage.setItem(bucketKey(pubkey), encoded);
    else if (previous) localStorage.setItem(bucketKey(pubkey), JSON.stringify(entries.filter(row => row.pubkey !== pubkey)));
  };
  try {
    // Serialize changes to a shared bucket across open tabs.
    if (navigator.locks) void navigator.locks.request(bucketKey(pubkey), save).catch(() => undefined);
    else save();
  } catch { /* Storage is optional in private windows. */ }
  client.setQueryData(authorKey(pubkey), next);
  return next;
}
