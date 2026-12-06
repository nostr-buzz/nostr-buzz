// Shared by the page and the worker. Only opaque room references and envelope IDs leave the device.
import { hmac } from '@noble/hashes/hmac.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { hex } from '@scure/base';
import { covers } from '../dm/readCursor';
import { closeExactNotifications, exactReads, EXACT_READ_LIMIT, EXACT_READ_TTL, isReceiptId, pushGet } from './store';

export interface ReadSession {
  owner: string;
  server: string;
  expires: number;
  token: string;
  roomKey: string;
}

export function roomReference(session: ReadSession, conversationId: string): string {
  return hex.encode(hmac(sha256, hex.decode(session.roomKey), new TextEncoder().encode(conversationId)));
}

export class ReadSessionExpired extends Error {}

export async function storedReadSession(owner: string): Promise<ReadSession | undefined> {
  const stored = await pushGet('dmReadSession', owner) ?? await pushGet('dmReadSession');
  if (stored?.owner === owner) return stored;
}

interface ReadSyncOptions {
  check?: string;
  checks?: string[];
  signal?: AbortSignal;
  firstSeen?: number;
  keepalive?: boolean;
}

export async function syncReadMarks(
  session: ReadSession, rooms: [string, number, string[]?][], events: string[],
  { check, checks, signal, firstSeen, keepalive }: ReadSyncOptions = {},
): Promise<{ baseline?: number; marks: Record<string, number>; ties: Record<string, string[]>; read: boolean; seen?: string[] }> {
  const deadline = AbortSignal.timeout(4000);
  const response = await fetch(session.server + '/dm-read/sync', {
    method: 'POST', credentials: 'omit', redirect: 'error', cache: 'no-store', keepalive,
    headers: { Authorization: 'Bearer ' + session.token, 'Content-Type': 'application/json' },
    body: JSON.stringify({ rooms, events, check, firstSeen, checks }), signal: signal ? AbortSignal.any([signal, deadline]) : deadline,
  });
  if (response.status === 401) throw new ReadSessionExpired();
  if (!response.ok) throw new Error('Read sync HTTP ' + response.status);
  return response.json();
}

export interface MessageAlertRef {
  owner: string;
  envelope: string;
  room?: string;
  at?: number;
  /** Additional opaque exact IDs for this event, e.g. a recipient-specific DM reaction key. */
  receiptIds?: readonly string[];
}

export function exactIds(ref: MessageAlertRef): string[] {
  return [...new Set([ref.envelope, ...(ref.receiptIds?.slice(0, 4) ?? [])].filter(isReceiptId))];
}

export async function locallyRead(ref: MessageAlertRef): Promise<boolean> {
  const ids = exactIds(ref);
  // A generic encrypted push does not yet know whether it contains a message or a reaction.
  const ledgers = await Promise.all([
    exactReads(ref.owner).catch(() => []),
    exactReads(ref.owner, undefined, 'messages').catch(() => []),
  ]);
  return ledgers.some(rows => rows.some(row => ids.includes(row.id)));
}

/** Ordinary messages expire without evicting long-lived reaction badges. */
export async function queueMessageReads(owner: string, ids: readonly string[]): Promise<void> {
  if (!ids.length) return;
  await exactReads(owner, rows => {
    const known = new Set(rows.map(row => row.id));
    const fresh = [...new Set(ids)].filter(id => isReceiptId(id) && !known.has(id));
    if (!fresh.length) return rows;
    const retryUntil = Date.now() + EXACT_READ_TTL;
    const updated = [...rows, ...fresh.map(id => ({ id, retryUntil, pending: true }))];
    if (updated.length <= EXACT_READ_LIMIT) return updated;
    // Keep unsent acknowledgments ahead of confirmations still cached for local lookups.
    const pending = updated.filter(row => row.pending);
    if (pending.length >= EXACT_READ_LIMIT) return pending.slice(-EXACT_READ_LIMIT);
    return [...updated.filter(row => !row.pending).slice(pending.length - EXACT_READ_LIMIT), ...pending];
  }, 'messages');
}

/** HTTP retries are idempotent. Confirm only the generations actually sent by this tab. */
async function flushPendingReads(session: ReadSession, kind: 'messages' | 'reactions', signal?: AbortSignal, keepalive = false): Promise<boolean> {
  const pending = (await exactReads(session.owner, undefined, kind)).filter(row => row.pending);
  // Give the newest visible messages priority before their delivery grace period expires.
  if (kind === 'messages') pending.reverse();
  for (let offset = 0; offset < Math.min(pending.length, 512); offset += 128) {
    signal?.throwIfAborted();
    const batch = pending.slice(offset, offset + 128);
    const sent = new Map(batch.map(row => [row.id, row.retryUntil]));
    const result = await syncReadMarks(session, [], [...sent.keys()], { signal, keepalive });
    if (!result?.marks || typeof result.read !== 'boolean') throw new Error('Invalid read acknowledgment');
    signal?.throwIfAborted();
    await exactReads(session.owner, rows => rows.map(row => row.pending && sent.get(row.id) === row.retryUntil
      ? { ...row, pending: false } : row), kind);
  }
  return pending.length > 512;
}

/** A small authenticated batch can finish even if the reader immediately closes the tab. */
export function flushVisibleMessageReads(session: ReadSession): Promise<boolean> {
  return flushPendingReads(session, 'messages', undefined, true);
}

export async function flushExactReads(session: ReadSession, signal: AbortSignal): Promise<boolean> {
  const moreMessages = await flushPendingReads(session, 'messages', signal);
  const moreReactions = await flushPendingReads(session, 'reactions', signal);
  return moreMessages || moreReactions;
}

/** Recheck at presentation time: even a push already queued at Apple or Google may now be read. */
export async function alreadyRead(ref: MessageAlertRef): Promise<boolean> {
  if (await locallyRead(ref)) return true;
  const session = await storedReadSession(ref.owner);
  if (session && session.expires > Date.now()) {
    try {
      const key = !ref.receiptIds && ref.room && roomReference(session, ref.room);
      const ids = exactIds(ref);
      const [first, ...aliases] = ids;
      const result = await syncReadMarks(session, key ? [[key, 0]] : [], [], { check: first, checks: aliases.length ? aliases : undefined });
      if (result.read || (key && ref.at && covers(result.marks[key], result.ties[key], ref.at, ref.envelope))) return true;
      if (Array.isArray(result.seen)) {
        if (result.seen.some(id => aliases.includes(id))) return true;
      } else {
        // The older server supports one exact check at a time.
        const rest = await Promise.allSettled(aliases.map(id => syncReadMarks(session, [], [], { check: id })));
        if (rest.some(check => check.status === 'fulfilled' && check.value.read)) return true;
      }
    } catch { /* Keep notification delivery available offline. */ }
  }
  // The read can commit while authentication or the network check is in flight.
  return locallyRead(ref);
}

export async function suppressReadNotification(registration: ServiceWorkerRegistration, ref: MessageAlertRef, localOnly = false) {
  if (!await (localOnly ? locallyRead(ref) : alreadyRead(ref))) return false;
  await closeExactNotifications(registration, ref.owner, new Set(exactIds(ref))).catch(() => {});
  return true;
}
