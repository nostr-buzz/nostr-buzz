import type { NostrEvent, NostrMetadata } from '@nostrify/nostrify';

import type { ChatMessage } from '@/lib/dm/types';

/**
 * Messages brought over from another app. They are on this device only (and in chat backups): nobody
 * signed them, so nothing about them goes to a relay. What marks one is how this device stored it,
 * never a tag: a tag could come from anyone.
 */

export const IMPORT_PREFIX = 'local:import:';
/** `['imported', app, who wrote it, when it was brought here]`. */
export const IMPORT_TAG = 'imported';

const HEX64 = /^[0-9a-f]{64}$/;

export const isImported = (message: Pick<ChatMessage, 'envelopeId'>): boolean => !!message.envelopeId?.startsWith(IMPORT_PREFIX);

/** The app it came from. */
export function importedFrom(message: Pick<ChatMessage, 'envelopeId' | 'tags'>): string | undefined {
  return isImported(message) ? message.tags.find(([name]) => name === IMPORT_TAG)?.[1] : undefined;
}

/** Whether "Delete chat" took this message. One brought here later is older than that, and stays. */
export function isCleared(message: ChatMessage, clearedAt: number): boolean {
  if (message.created_at > clearedAt) return false;
  return !isImported(message) || Number(message.tags.find(([name]) => name === IMPORT_TAG)?.[3]) <= clearedAt;
}

/** People of brought chats who have no account here: their code, made up on this device, and their name. */
const people = new Map<string, string>();

export const importedPerson = (pubkey: string): string | undefined => people.get(pubkey);

/** Learns the names in these messages. `real`: everyone with an account, whose name comes from their profile. */
export function meetImported(messages: readonly ChatMessage[], owner: string | undefined): void {
  for (const message of messages) {
    if (!isImported(message) || message.pubkey === owner || message.pubkey === message.conversationId || !HEX64.test(message.pubkey)) continue;
    const name = message.tags.find(([tag]) => tag === IMPORT_TAG)?.[2];
    if (name) people.set(message.pubkey, name);
  }
}

/** The name of such a person, in the shape of a profile. */
export function importedProfile(pubkey: string): { event: NostrEvent; metadata: NostrMetadata } | undefined {
  const name = people.get(pubkey);
  return name === undefined ? undefined : { event: { id: '', pubkey, created_at: 0, kind: 0, tags: [], content: '', sig: '' }, metadata: { name } };
}
