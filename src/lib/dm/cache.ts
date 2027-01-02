import { keyVault, type VaultBox } from '@/lib/keyVault';

import { IMPORT_PREFIX } from '@/lib/move/imported';

import { isExpired } from './disappearing';
import type { ChatMessage } from './types';

/**
 * Tiny IndexedDB cache of decrypted DMs, so returning users don't have to
 * re-decrypt (and re-approve, for extension / remote signers) every gift wrap.
 *
 * Records are keyed by `<owner>:<eventId>` where `eventId` is the gift wrap id
 * (NIP-17) or the kind 4 event id (NIP-04).
 *
 * While the app lock is on, each message is stored encrypted with the key vault's key; only
 * its record id, its account and when it was saved stay readable.
 */
export interface CacheRecord {
  key: string;
  owner: string;
  eventId: string;
  message: ChatMessage;
  at: number;
}

/** A record as it is on disk: the message as it is, or sealed. */
type StoredRecord = Omit<CacheRecord, 'message'> & ({ message: ChatMessage; sealed?: undefined } | { sealed: Uint8Array; message?: undefined });

const DB_NAME = 'nostr-buzz';
const DB_VERSION = 1;
const STORE = 'dm-events';

let dbPromise: Promise<IDBDatabase | undefined> | undefined;

function openDb(): Promise<IDBDatabase | undefined> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve) => {
    try {
      if (typeof indexedDB === 'undefined') {
        resolve(undefined);
        return;
      }
      const request = indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(STORE)) {
          const store = db.createObjectStore(STORE, { keyPath: 'key' });
          store.createIndex('owner', 'owner', { unique: false });
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(undefined);
      request.onblocked = () => resolve(undefined);
    } catch {
      resolve(undefined);
    }
  });
  return dbPromise;
}

/** Strip local-only fields before persisting. */
function persistable(message: ChatMessage): ChatMessage {
  const { status: _status, localPreviewUrl: _url, localPreviewType: _type, compressing: _compressing, openedBy: _openedBy, list: _list, ...rest } = message;
  return rest;
}

/** The record with its message readable, or undefined when it can't be opened here. */
function opened(record: StoredRecord, box: VaultBox | undefined): CacheRecord | undefined {
  if (!record.sealed) return record;
  if (!box) return undefined;
  try {
    const { sealed, ...rest } = record;
    return { ...rest, message: JSON.parse(box.open(record.key, sealed)) as ChatMessage };
  } catch {
    return undefined;
  }
}

function sealedRecord({ message, ...rest }: CacheRecord, box: VaultBox): StoredRecord {
  return { ...rest, sealed: box.seal(rest.key, JSON.stringify(message)) };
}

/** Goes over every saved record, of one account or all, in one transaction. */
async function eachRecord(owner: string | undefined, visit: (record: StoredRecord, cursor: IDBCursorWithValue) => void): Promise<void> {
  const db = await openDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE, 'readwrite');
      const store = tx.objectStore(STORE);
      const request = owner === undefined ? store.openCursor() : store.index('owner').openCursor(IDBKeyRange.only(owner));
      request.onsuccess = () => {
        const cursor = request.result;
        if (!cursor) return;
        visit(cursor.value as StoredRecord, cursor);
        cursor.continue();
      };
      tx.oncomplete = tx.onerror = tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}

/** Encrypts every message saved before the app lock was on. */
export const sealMessages = (box: VaultBox) => eachRecord(undefined, (record, cursor) => {
  if (!record.sealed) cursor.update(sealedRecord(record, box));
});

/** Makes them readable again, before the lock goes off. */
export const unsealMessages = (box: VaultBox) => eachRecord(undefined, (record, cursor) => {
  if (!record.sealed) return;
  const plain = opened(record, box);
  if (plain) cursor.update(plain);
  else cursor.delete();
});

/** Removes every account's saved messages, for a forgotten PIN. */
export const forgetMessages = () => eachRecord(undefined, (_record, cursor) => { cursor.delete(); });

export async function loadCachedMessages(owner: string): Promise<CacheRecord[]> {
  const db = await openDb();
  if (!db) return [];
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE, 'readonly');
      const request = tx.objectStore(STORE).index('owner').getAll(owner);
      request.onsuccess = () => {
        const box = keyVault.box();
        resolve((request.result as StoredRecord[]).flatMap((record) => opened(record, box) ?? []));
      };
      request.onerror = () => resolve([]);
    } catch {
      resolve([]);
    }
  });
}

export async function saveCachedMessages(
  owner: string,
  entries: { eventId: string; message: ChatMessage }[],
): Promise<void> {
  if (entries.length === 0) return;
  const db = await openDb();
  // Locked in this tab: never saved in the clear. The relays still have it.
  const writer = keyVault.writer();
  if (!db || writer === 'closed') return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE, 'readwrite');
      const store = tx.objectStore(STORE);
      const at = Date.now();
      for (const { eventId, message } of entries) {
        const record: CacheRecord = {
          key: `${owner}:${eventId}`,
          owner,
          eventId,
          message: persistable(message),
          at,
        };
        store.put(writer === 'plain' ? record : sealedRecord(record, writer));
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}

/** Record id for a text message that is being sent or could not be sent. See DMProvider. */
export const OUTBOX_PREFIX = 'outbox:';

/**
 * Turn what the cache held into the messages to show when the app starts.
 *
 * A text that was still being sent, or had failed, when the app closed comes back as "not
 * delivered" (so it is retried), unless its delivered copy is here too: then its outbox entry
 * is only a leftover, returned in `sent` for the caller to delete. Expired disappearing
 * messages are not shown again.
 */
export function restoreCached(records: Pick<CacheRecord, 'eventId' | 'message'>[], now: number): { messages: ChatMessage[]; sent: string[] } {
  const delivered = new Set(records.filter(record => !record.eventId.startsWith(OUTBOX_PREFIX)).map(record => record.message.id));
  const messages: ChatMessage[] = [];
  const sent: string[] = [];
  for (const { eventId, message } of records) {
    if (isExpired(message, now)) continue;
    if (!eventId.startsWith(OUTBOX_PREFIX)) messages.push({ ...message, envelopeId: eventId });
    else if (delivered.has(message.id)) sent.push(eventId);
    else messages.push({ ...message, status: 'failed' });
  }
  return { messages, sent };
}

export async function deleteCachedMessage(owner: string, eventId: string): Promise<void> {
  const db = await openDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).delete(`${owner}:${eventId}`);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}

/** Remove cached messages whose NIP-40 expiration has passed (disappearing messages). */
export async function deleteExpiredMessages(owner: string, now: number): Promise<void> {
  const box = keyVault.box();
  await eachRecord(owner, (record, cursor) => {
    const message = opened(record, box)?.message;
    if (message && isExpired(message, now)) cursor.delete();
  });
}

/** Remove a user's cached messages (used by "Clear local cache"), except those brought from another app: no relay has them. */
export async function clearCachedMessages(owner: string): Promise<void> {
  await eachRecord(owner, (record, cursor) => { if (!record.eventId.startsWith(IMPORT_PREFIX)) cursor.delete(); });
}

/** Remove these records, in one go. */
export async function deleteCachedMessages(owner: string, eventIds: ReadonlySet<string>): Promise<void> {
  if (eventIds.size) await eachRecord(owner, (record, cursor) => { if (eventIds.has(record.eventId)) cursor.delete(); });
}

/** Kept only on this device: messages being sent and call history. No relay can give these back. */
const LOCAL_ONLY = /^(?:outbox|local):/;

export interface ChatUsage {
  conversationId: string;
  messages: number;
  bytes: number;
}

/** About how much each chat's saved messages take, the biggest first. */
export async function cachedChatUsage(owner: string): Promise<ChatUsage[]> {
  const chats = new Map<string, ChatUsage>();
  const encoder = new TextEncoder();
  for (const { eventId, message } of await loadCachedMessages(owner)) {
    if (LOCAL_ONLY.test(eventId)) continue;
    const chat = chats.get(message.conversationId) ?? { conversationId: message.conversationId, messages: 0, bytes: 0 };
    chat.messages++;
    chat.bytes += encoder.encode(JSON.stringify(message)).length;
    chats.set(message.conversationId, chat);
  }
  return [...chats.values()].sort((a, b) => b.bytes - a.bytes);
}

/** Remove the saved messages of some chats, except what exists only on this device. */
export async function clearCachedChats(owner: string, conversationIds: ReadonlySet<string>): Promise<void> {
  const box = keyVault.box();
  await eachRecord(owner, (record, cursor) => {
    if (LOCAL_ONLY.test(record.eventId)) return;
    const message = opened(record, box)?.message;
    if (message && conversationIds.has(message.conversationId)) cursor.delete();
  });
}
