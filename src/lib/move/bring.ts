import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js';

import { encryptFile } from '@/lib/dm/fileCrypto';
import { type ChatMessage, DM_KIND } from '@/lib/dm/types';
import { t } from '@/lib/i18n';
import { dropMovedFiles, hasMovedFile, keepMovedFile, movedFileAddress } from '@/lib/move/files';
import { IMPORT_PREFIX, IMPORT_TAG } from '@/lib/move/imported';
import type { MovedChat, MovedExport, MovedFile, MovedMessage } from '@/lib/move/types';

const hash = (...parts: (string | number)[]) => bytesToHex(sha256(utf8ToBytes(parts.join('\n'))));
/** Read whole to encrypt it: larger ones stay out, by name only. */
const MAX_FILE = 300 * 1024 * 1024;
const AT_ONCE = 4;

export interface BringOptions {
  owner: string;
  chat: MovedChat;
  open: MovedExport['open'];
  /** Which of its people is the user. */
  me: string | undefined;
  /** The chat here it goes into. Left out: a chat of its own. */
  into?: string;
  files: boolean;
  /** Brought before: left as it is, unless its file is missing and comes along now. */
  here(id: string): ChatMessage | undefined;
  signal: AbortSignal;
  onProgress(done: number, total: number): void;
}

/** The code of the chat it makes here: the same each time, so a later export adds to it. */
export const movedChatId = (owner: string, { app, id }: MovedChat) => hash('nostr.buzz moved chat', owner, app, id);

export async function bringChat({ owner, chat, open, me, into, files, here, signal, onProgress }: BringOptions): Promise<{ conversationId: string; messages: ChatMessage[] }> {
  const conversationId = into ?? movedChatId(owner, chat);
  const now = String(Math.floor(Date.now() / 1000));
  const person = new Map(chat.people.map(({ id, name }) => [id, {
    name, pubkey: id === me ? owner : into && into !== owner ? into : hash('nostr.buzz moved person', owner, chat.app, chat.id, id),
  }]));
  // Several in one second (or one minute, in WhatsApp) keep their order by their number in it, which
  // starts the id: messages of the same time are sorted by that.
  const inTime = new Map<number, number>();
  const ids = chat.messages.map(({ at, from, text, number, caption, source }) => {
    const nth = (inTime.get(at) ?? -1) + (caption ? 0 : 1);
    inTime.set(at, nth);
    const place = (number ?? nth) * 2 + (caption ? 1 : 0);
    return place.toString(16).padStart(8, '0').slice(-8) + hash(conversationId, chat.app, chat.id, at, from, number === undefined ? source ?? text : '', place).slice(8);
  });
  const byNumber = new Map(chat.messages.flatMap(({ number, caption }, index) => number === undefined || caption ? [] : [[number, ids[index]] as const]));

  const build = (message: MovedMessage, id: string, kind: number, content: string, more: string[][]): ChatMessage => {
    const { name, pubkey } = person.get(message.from)!;
    const answered = message.answers === undefined ? undefined : byNumber.get(message.answers);
    return {
      id, pubkey, created_at: message.at, kind, content, protocol: 'nip17', conversationId, envelopeId: IMPORT_PREFIX + id,
      tags: [
        [IMPORT_TAG, chat.app, name, now], ...(into ? [] : [['subject', chat.title]]),
        ...(answered ? [['e', answered, '', 'reply']] : []), ...more,
      ],
    };
  };

  const stored: string[] = [];
  const keep = async (file: MovedFile): Promise<{ address: string; tags: string[][] } | undefined> => {
    const blob = await open(file.path).catch(() => undefined);
    if (!blob?.size || blob.size > MAX_FILE) return undefined;
    const sealed = await encryptFile(new File([blob], file.name, { type: file.type }));
    await keepMovedFile(sealed.x, sealed.encrypted).catch(() => { throw new Error(t('Not enough space on this device.')); });
    const address = movedFileAddress(sealed.x);
    stored.push(address);
    const dim = file.dim ?? sealed.dim;
    return {
      address, tags: [
        ['file-type', file.type], ['encryption-algorithm', 'aes-gcm'], ['decryption-key', sealed.key], ['decryption-nonce', sealed.nonce],
        ['x', sealed.x], ['size', String(sealed.size)], ['filename', file.name], ...(dim ? [['dim', dim]] : []),
        ...(file.duration ? [['duration', String(file.duration)]] : []), ...(file.round ? [['video-note', '1']] : []),
      ],
    };
  };

  const fresh: { message: MovedMessage; id: string; again: boolean }[] = [];
  for (const [index, message] of chat.messages.entries()) {
    const before = here(ids[index]);
    if (!before || (files && message.file && !(before.kind === DM_KIND.file && await hasMovedFile(before.content)))) fresh.push({ message, id: ids[index], again: !!before });
  }
  const made: ChatMessage[] = new Array<ChatMessage>(fresh.length);
  const withFile: number[] = [];
  fresh.forEach(({ message, id }, index) => {
    if (message.file) {
      made[index] = build(message, id, DM_KIND.chat, `📎 ${message.file.name}`, []);
      if (files) withFile.push(index);
    } else made[index] = build(message, id, DM_KIND.chat, message.text, []);
  });
  let next = 0;
  let done = 0;
  onProgress(0, withFile.length);
  try {
    const workers = Array.from({ length: AT_ONCE }, async () => {
      while (next < withFile.length) {
        signal.throwIfAborted();
        const index = withFile[next++];
        const { message, id } = fresh[index];
        const file = await keep(message.file!);
        if (file) made[index] = build(message, id, DM_KIND.file, file.address, file.tags);
        onProgress(++done, withFile.length);
      }
    });
    try {
      await Promise.all(workers);
    } catch (error) {
      // The others finish the file they are at, so the clean-up below finds every one that was kept.
      next = withFile.length;
      await Promise.allSettled(workers);
      throw error;
    }
    signal.throwIfAborted();
  } catch (error) {
    await dropMovedFiles(stored);
    throw error;
  }
  // One that was here and still has no file has nothing new.
  return { conversationId, messages: made.filter(({ kind }, index) => !fresh[index].again || kind === DM_KIND.file) };
}
