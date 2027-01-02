import { z } from 'zod';

import type { CacheRecord } from '@/lib/dm/cache';
import { expirationOf, isTimerMessage } from '@/lib/dm/disappearing';
import { type ChatMessage, DM_KIND, VISIBLE_KINDS } from '@/lib/dm/types';
import { type GroupKeyring, keyringSchema, mergeInvite, pubkeyOf } from '@/lib/groups/groups';
import { t } from '@/lib/i18n';
import { isCleared } from '@/lib/move/imported';

/**
 * A backup of every chat, in one encrypted file.
 *
 * The file is one line of JSON (the header), a line break, and the content: JSON, gzipped where the
 * browser can, encrypted with AES-GCM under a key made for this file. The header holds that key,
 * encrypted by the account to itself (NIP-44), so any device logged in to the account opens it and
 * nobody else does. The header is authenticated with the content.
 *
 * Left out: disappearing messages, messages being sent, and what the person or the sender deleted.
 * Photos and files stay on their servers; the backup has their addresses and keys.
 */

/** The parts of the chat list's state that belong to the messages. */
export interface BackupMarks {
  read: Record<string, number>;
  cleared?: Record<string, number>;
  hidden?: Record<string, number>;
  starred?: Record<string, number>;
}

type BackupEntry = Pick<CacheRecord, 'eventId' | 'message'>;

export interface ChatBackup {
  v: 1;
  messages: BackupEntry[];
  groups: GroupKeyring;
  marks: BackupMarks;
}

/** The account's own encryption (NIP-44), from whichever signer it uses. */
export interface SelfCipher {
  encrypt(pubkey: string, plaintext: string): Promise<string>;
  decrypt(pubkey: string, ciphertext: string): Promise<string>;
}

const APP = 'nostr.buzz chat backup';
const HEX64 = /^[0-9a-f]{64}$/;
/** More than this in a header is not one of ours. */
const MAX_HEADER = 4096;

const headerSchema = z.object({
  app: z.literal(APP),
  v: z.number(),
  account: z.string().regex(HEX64),
  key: z.string(),
  nonce: z.string(),
  gzip: z.boolean(),
});

const times = z.record(z.string(), z.number());
const messageSchema = z.object({
  id: z.string().min(1).max(100),
  pubkey: z.string().regex(HEX64),
  created_at: z.number(),
  kind: z.number(),
  tags: z.array(z.array(z.string())),
  content: z.string(),
  protocol: z.enum(['nip17', 'nip04']),
  conversationId: z.string().regex(/^[0-9a-f]{64}(?:,[0-9a-f]{64})*$/),
  envelopeId: z.string().optional(),
  via: z.string().optional(),
});
const backupSchema = z.object({
  v: z.literal(1),
  messages: z.array(z.object({ eventId: z.string().min(1).max(200), message: messageSchema })),
  groups: keyringSchema,
  marks: z.object({ read: times, cleared: times.optional(), hidden: times.optional(), starred: times.optional() }),
});

const toBase64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));
const fromBase64 = (text: string) => Uint8Array.from(atob(text), (char) => char.charCodeAt(0));

async function through(bytes: Uint8Array<ArrayBuffer>, stream: GenericTransformStream): Promise<Uint8Array<ArrayBuffer>> {
  return new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(stream as ReadableWritablePair<Uint8Array<ArrayBuffer>, Uint8Array<ArrayBuffer>>)).arrayBuffer());
}

/** What goes into a backup, out of everything this device holds. */
export function collectBackup(records: readonly BackupEntry[], groups: GroupKeyring, marks: BackupMarks): ChatBackup {
  const deleted = new Set<string>();
  for (const { message } of records) {
    if (message.kind !== DM_KIND.deletion) continue;
    for (const [name, value] of message.tags) if (name === 'e' && value) deleted.add(`${message.pubkey}:${value}`);
  }
  const messages = records.flatMap(({ eventId, message }): BackupEntry[] => {
    if (eventId.startsWith('outbox:') || expirationOf(message) !== undefined || marks.hidden?.[message.id]) return [];
    // A timer set before the chat was deleted still counts.
    if (isCleared({ ...message, envelopeId: eventId }, marks.cleared?.[message.conversationId] ?? 0) && !isTimerMessage(message)) return [];
    // An empty shell stays where the sender took a message back: an edited one is told by it.
    return [{ eventId, message: deleted.has(`${message.pubkey}:${message.id}`) ? { ...message, content: '', tags: [] } : message }];
  });
  return { v: 1, messages, groups, marks: { read: marks.read, cleared: marks.cleared, hidden: marks.hidden, starred: marks.starred } };
}

export async function sealBackup(backup: ChatBackup, account: string, cipher: SelfCipher): Promise<Blob> {
  const key = crypto.getRandomValues(new Uint8Array(32));
  const nonce = crypto.getRandomValues(new Uint8Array(12));
  const gzip = typeof CompressionStream !== 'undefined';
  const plain = new TextEncoder().encode(JSON.stringify(backup));
  const header = new TextEncoder().encode(JSON.stringify({
    app: APP, v: 1, account, key: await cipher.encrypt(account, toBase64(key)), nonce: toBase64(nonce), gzip,
  } satisfies z.infer<typeof headerSchema>));
  const aes = await crypto.subtle.importKey('raw', key, 'AES-GCM', false, ['encrypt']);
  const sealed = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: nonce, additionalData: header }, aes, gzip ? await through(plain, new CompressionStream('gzip')) : plain);
  return new Blob([header, '\n', sealed], { type: 'application/octet-stream' });
}

export async function openBackup(file: Blob, account: string, cipher: SelfCipher): Promise<ChatBackup> {
  const start = new Uint8Array(await file.slice(0, MAX_HEADER).arrayBuffer());
  const end = start.indexOf(10);
  let header: z.infer<typeof headerSchema>;
  try {
    header = headerSchema.parse(JSON.parse(new TextDecoder().decode(start.subarray(0, Math.max(0, end)))));
  } catch {
    throw new Error(t('This is not a chat backup.'));
  }
  if (header.v !== 1) throw new Error(t('Update the app to open this backup.'));
  if (header.account !== account) throw new Error(t('This backup is from another account.'));
  // Said as it is when the person turns the request down in their signer.
  const key = await cipher.decrypt(account, header.key);
  try {
    const aes = await crypto.subtle.importKey('raw', fromBase64(key), 'AES-GCM', false, ['decrypt']);
    const opened = new Uint8Array(await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: fromBase64(header.nonce), additionalData: start.slice(0, end) }, aes, await file.slice(end + 1).arrayBuffer()));
    const plain = header.gzip ? await through(opened, new DecompressionStream('gzip')) : opened;
    return backupSchema.parse(JSON.parse(new TextDecoder().decode(plain)));
  } catch {
    throw new Error(t('This backup is damaged.'));
  }
}

/** The groups of a backup beside those already here. What this device knows about a group wins. */
export function mergeGroups(current: GroupKeyring, saved: GroupKeyring): GroupKeyring {
  let next = current;
  for (const [id, group] of Object.entries(saved)) {
    if (group.id !== id) continue;
    const here = current[id];
    if (!here) {
      next = { ...next, [id]: group };
      continue;
    }
    for (const [epochPubkey, epoch] of Object.entries(group.epochs)) {
      if (here.epochs[epochPubkey] || pubkeyOf(epoch.secret) !== epochPubkey) continue;
      next = mergeInvite(next, {
        groupId: id, epochSecret: epoch.secret, epochPubkey, identitySecret: group.identitySecret,
        relays: here.relays, name: here.name ?? group.name,
        // An old key never brings back a group the person left.
        createdAt: here.leftAt === undefined ? epoch.since : Math.min(epoch.since, here.leftAt),
      });
    }
    if (group.identitySecret && !next[id].identitySecret) next = { ...next, [id]: { ...next[id], identitySecret: group.identitySecret } };
  }
  return next;
}

/**
 * The marks after a restore. Chats and messages in the backup show again even if they were
 * deleted here since: getting them back is why someone restores.
 */
export function mergeMarks<T extends BackupMarks>(current: T, { messages, marks }: ChatBackup): T {
  const chats = new Set(messages.map(({ message }) => message.conversationId));
  const ids = new Set(messages.map(({ message }) => message.id));
  const newest = (a: Record<string, number> = {}, b: Record<string, number> = {}) => {
    const all = { ...a };
    for (const [id, at] of Object.entries(b)) all[id] = Math.max(all[id] ?? 0, at);
    return all;
  };
  const without = (from: Record<string, number> = {}, gone: ReadonlySet<string>) => Object.fromEntries(Object.entries(from).filter(([id]) => !gone.has(id)));
  return {
    ...current,
    cleared: newest(without(current.cleared, chats), marks.cleared),
    hidden: newest(without(current.hidden, ids), marks.hidden),
    starred: newest(current.starred, marks.starred),
  };
}

/** How many messages a restore brings back to the screen: not here at all, or deleted here since. */
export function newMessages(here: readonly ChatMessage[], marks: BackupMarks, saved: readonly BackupEntry[]): number {
  const shown = new Set(here.flatMap((message) =>
    marks.hidden?.[message.id] || isCleared(message, marks.cleared?.[message.conversationId] ?? 0) ? [] : [message.id]));
  return new Set(saved.flatMap(({ message }) =>
    !VISIBLE_KINDS.has(message.kind) || (!message.content && !message.tags.length) || shown.has(message.id) ? [] : [message.id])).size;
}
