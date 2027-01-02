import { isImported } from '@/lib/move/imported';

import { DM_KIND, type ChatMessage } from './types';

export const MESSAGE_READ_WINDOW = 3 * 86400;

/** Push delivery uses the recipient's transport ID, not a private NIP-17 rumor ID. */
export function readEnvelope(message: ChatMessage, owner: string, now: number): string | undefined {
  if (message.pubkey === owner || isImported(message) || message.created_at < now - MESSAGE_READ_WINDOW ||
      message.kind === DM_KIND.call || message.kind === DM_KIND.read || message.kind === DM_KIND.reaction) return;
  return message.envelopeId ?? (message.protocol === 'nip04' ? message.id : undefined);
}

/** Existing installations used an inclusive timestamp without boundary IDs. */
export interface ReadCursors {
  read: Record<string, number>;
  readIds?: Record<string, string[]>;
}

export function covers(until: number, ids: string[] | undefined, at: number, envelope: string) {
  return at < until || (at === until && (!ids || ids.includes(envelope)));
}

export function advanceRead<T extends ReadCursors>(current: T, room: string, until: number, ids?: string[]): T {
  const before = current.read[room] ?? 0;
  if (until < before) return current;
  const previous = current.readIds?.[room];
  if (until === before && (!previous || (ids && ids.every(id => previous.includes(id))))) return current;
  const readIds = { ...current.readIds };
  if (ids) readIds[room] = [...new Set(until === before && previous ? [...previous, ...ids] : ids)].sort();
  else delete readIds[room];
  return { ...current, read: { ...current.read, [room]: until }, readIds };
}
