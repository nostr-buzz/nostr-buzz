// Shared by the page and the worker. Only opaque room references and envelope IDs leave the device.
import { hmac } from '@noble/hashes/hmac.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { hex } from '@scure/base';
import { covers } from '../dm/readCursor';
import { pushGet } from './store';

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

export async function syncReadMarks(
  session: ReadSession, rooms: [string, number, string[]?][], events: string[], check?: string, signal?: AbortSignal, firstSeen?: number,
): Promise<{ baseline?: number; marks: Record<string, number>; ties: Record<string, string[]>; read: boolean }> {
  const deadline = AbortSignal.timeout(4000);
  const response = await fetch(session.server + '/dm-read/sync', {
    method: 'POST', credentials: 'omit', redirect: 'error', cache: 'no-store',
    headers: { Authorization: 'Bearer ' + session.token, 'Content-Type': 'application/json' },
    body: JSON.stringify({ rooms, events, check, firstSeen }), signal: signal ? AbortSignal.any([signal, deadline]) : deadline,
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
}

/** Recheck at presentation time: even a push already queued at Apple or Google may now be read. */
export async function alreadyRead(ref: MessageAlertRef): Promise<boolean> {
  const session = await pushGet('dmReadSession');
  if (!session || session.owner !== ref.owner || session.expires <= Date.now()) return false;
  try {
    const key = ref.room && roomReference(session, ref.room);
    const result = await syncReadMarks(session, key ? [[key, 0]] : [], [], ref.envelope);
    return result.read || !!(key && ref.at && covers(result.marks[key], result.ties[key], ref.at, ref.envelope));
  } catch {
    // The server checked before handoff. Keep offline notification delivery available.
    return false;
  }
}
