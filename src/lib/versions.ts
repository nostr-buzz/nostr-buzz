/**
 * Earlier versions of what an account keeps only the newest of: its profile, follow list, mute
 * list and so on. This device keeps each one it publishes; relays that were not told of a change
 * still have older ones, and a few keep them all.
 */
import type { NostrEvent } from '@nostrify/nostrify';

import { t } from '@/lib/i18n';

export const VERSIONED_KINDS = [0, 3, 10002, 10000, 10003, 10001, 10015, 30000, 10030, 10063, 10050] as const;
export type VersionedKind = (typeof VERSIONED_KINDS)[number];

/** Keeps every version of follow lists it was ever sent. */
export const HISTORY_RELAYS = ['wss://hist.nostr.land/'];
const KEPT = 30;

export function versionedLabel(kind: VersionedKind): string {
  switch (kind) {
    case 0: return t('Profile');
    case 3: return t('Following');
    case 10002: return t('Relays');
    case 10000: return t('Blocked and muted');
    case 10003: return t('Bookmarks');
    case 10001: return t('Pinned posts');
    case 10015: return t('Followed topics');
    case 30000: return t('Lists');
    case 10030: return t('Emoji');
    case 10063: return t('Media servers');
    case 10050: return t('Private message inbox');
  }
}

const isVersioned = (kind: number): kind is VersionedKind => (VERSIONED_KINDS as readonly number[]).includes(kind);
const named = (event: NostrEvent) => event.tags.find(([name]) => name === 'd')?.[1] ?? '';
/** Versions replace each other only within the same address. */
export const versionAddress = (event: NostrEvent): string => `${event.kind}:${event.pubkey}:${event.kind >= 30000 ? named(event) : ''}`;

interface Row { id: string; address: string; owner: string; event: NostrEvent }

let opening: Promise<IDBDatabase> | undefined;
function open(): Promise<IDBDatabase> {
  opening ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('nostr-buzz-versions', 1);
    request.onupgradeneeded = () => {
      const store = request.result.createObjectStore('versions', { keyPath: 'id' });
      store.createIndex('address', 'address');
      store.createIndex('owner', 'owner');
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('No storage'));
  }).catch((error: unknown) => {
    opening = undefined;
    throw error;
  });
  return opening;
}

const done = <T>(request: IDBRequest<T>): Promise<T> => new Promise((resolve, reject) => {
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error ?? new Error('No storage'));
});

/** Keeps a version on this device. Never fails: a device without storage only has what relays keep. */
export async function keepVersion(event: NostrEvent): Promise<void> {
  if (!isVersioned(event.kind) || typeof indexedDB === 'undefined') return;
  try {
    const store = (await open()).transaction('versions', 'readwrite').objectStore('versions');
    const address = versionAddress(event);
    const { id, pubkey, kind, created_at, content, tags, sig } = event;
    store.put({ id, address, owner: pubkey, event: { id, pubkey, kind, created_at, content, tags, sig } } satisfies Row);
    const rows = await done(store.index('address').getAll(address) as IDBRequest<Row[]>);
    for (const row of rows.sort((a, b) => b.event.created_at - a.event.created_at).slice(KEPT)) store.delete(row.id);
  } catch {
    // Not kept.
  }
}

export async function keptVersions(owner: string, kind: number): Promise<NostrEvent[]> {
  try {
    const store = (await open()).transaction('versions').objectStore('versions');
    const rows = await done(store.index('owner').getAll(owner) as IDBRequest<Row[]>);
    return rows.map((row) => row.event).filter((event) => event.kind === kind && event.pubkey === owner);
  } catch {
    return [];
  }
}

const EXTRA = new Set(['client', 'alt', 'd', 'title', 'name', 'description', 'image', 'published_at']);
const itemsOf = (event: NostrEvent) => new Set(event.tags.filter(([name, value]) => value && !EXTRA.has(name)).map(([name, value]) => `${name}:${value}`));

/** How many entries a list has, and how it differs from the one in use now. */
export function versionChange(event: NostrEvent, current: NostrEvent | undefined): { count: number; missing: number; extra: number } {
  const items = itemsOf(event);
  const now = current ? itemsOf(current) : new Set<string>();
  return {
    count: items.size,
    extra: [...items].filter((item) => !now.has(item)).length,
    missing: [...now].filter((item) => !items.has(item)).length,
  };
}

/** What a version of the profile says, for telling them apart. */
export function profileLine(event: NostrEvent): { name?: string; about?: string; picture?: string } {
  try {
    const data: unknown = JSON.parse(event.content);
    if (!data || typeof data !== 'object') return {};
    const text = (key: string) => {
      const value = (data as Record<string, unknown>)[key];
      return typeof value === 'string' && value.trim() ? value.trim() : undefined;
    };
    return { name: text('display_name') ?? text('name'), about: text('about'), picture: text('picture') };
  } catch {
    return {};
  }
}
