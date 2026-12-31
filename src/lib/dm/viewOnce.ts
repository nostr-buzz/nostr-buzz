import { DM_KIND, type ChatMessage, type Rumor } from '@/lib/dm/types';

/**
 * View once: a photo, video or voice message each receiver can open one time.
 *
 * The file message carries `["view-once", "1"]`. Opening it writes an "opened" note (kind 9491 with
 * an `opened` tag) for the reader's own other devices and, unless they turned read receipts off, for
 * the sender. The reader's device then forgets the file's address and key; once everyone has opened
 * it, the sender's app deletes the upload. See NIP.md.
 */
const VIEW_ONCE = 'view-once';
const OPENED = 'opened';

/** One nobody opened goes away after this long, from the relays too. */
export const VIEW_ONCE_SECONDS = 14 * 24 * 60 * 60;

export const VIEW_ONCE_TAG = [VIEW_ONCE, '1'];

/** What opens the file: gone from this device once it was seen, and never part of an export. */
const FILE_KEYS: ReadonlySet<string> = new Set(['decryption-key', 'decryption-nonce', 'thumb', 'blurhash']);

const tagOf = (message: Pick<Rumor, 'tags'>, name: string) => message.tags.find(([tag]) => tag === name)?.[1];

export function isViewOnce(message: Pick<Rumor, 'kind' | 'tags'>): boolean {
  return message.kind === DM_KIND.file && tagOf(message, VIEW_ONCE) === '1';
}

export function openedNoteTags(message: Pick<Rumor, 'id' | 'pubkey'>, expiration?: number): string[][] {
  return [
    ['p', message.pubkey],
    [OPENED, message.id],
    ['alt', 'Opened a view once message'],
    ...(expiration ? [['expiration', String(expiration)]] : []),
  ];
}

/** The message an "opened" note is about; undefined for anything else. */
export function openedMessageId(message: Pick<Rumor, 'kind' | 'tags'>): string | undefined {
  if (message.kind !== DM_KIND.read) return undefined;
  const id = tagOf(message, OPENED);
  return id && /^[0-9a-f]{64}$/.test(id) ? id : undefined;
}

/** Message id -> who says they opened it. */
export type OpenedNotes = ReadonlyMap<string, readonly string[]>;

export function collectOpened(messages: readonly ChatMessage[]): OpenedNotes {
  const opened = new Map<string, string[]>();
  for (const message of messages) {
    const id = openedMessageId(message);
    if (!id) continue;
    const by = opened.get(id);
    if (!by) opened.set(id, [message.pubkey]);
    else if (!by.includes(message.pubkey)) by.push(message.pubkey);
  }
  return opened;
}

const marked = new WeakMap<ChatMessage, ChatMessage>();

/**
 * The message with who opened it, counting only people who can read this chat. The same object comes
 * back while nothing changed, so its bubble has nothing to redraw.
 */
export function withOpened(message: ChatMessage, opened: OpenedNotes, reads: (pubkey: string) => boolean): ChatMessage {
  const by = isViewOnce(message) ? opened.get(message.id)?.filter(reads) : undefined;
  if (!by?.length) return message;
  const before = marked.get(message);
  if (before?.openedBy?.join() === by.join()) return before;
  const next = { ...message, openedBy: by };
  marked.set(message, next);
  return next;
}

/** Whether the message still says where its file is and how to open it. */
export function holdsFile(message: Pick<Rumor, 'tags' | 'content'>): boolean {
  return !!message.content || message.tags.some(([name]) => FILE_KEYS.has(name));
}

/** The message without its file: who sent what kind, and when, stays. */
export function withoutFile<T extends Pick<Rumor, 'tags' | 'content'>>(message: T): T {
  return { ...message, content: '', tags: message.tags.filter(([name]) => !FILE_KEYS.has(name)) };
}
