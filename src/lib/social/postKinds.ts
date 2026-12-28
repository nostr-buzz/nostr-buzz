import type { NostrEvent } from '@nostrify/nostrify';

import { sanitizeUrl } from '@/lib/sanitize';

/** A thread with a title (NIP-7D). */
export const THREAD = 11;
/** A voice note, and one that answers something (NIP-A0). */
export const VOICE = 1222;
export const VOICE_REPLY = 1244;
/** A shared file (NIP-94). */
export const FILE = 1063;

/** NIP-A0: a voice note stays within a minute. */
export const MAX_VOICE_NOTE_SECONDS = 60;

const HEX64 = /^[0-9a-f]{64}$/;
const tagOf = (event: Pick<NostrEvent, 'tags'>, key: string) => event.tags.find(([name]) => name === key)?.[1];

/** NIP-70: only its author may publish it, so it is never copied into another event. */
export const isProtected = (event: Pick<NostrEvent, 'tags'>): boolean => event.tags.some(([name]) => name === '-');

/** A thread's title. */
export function threadTitle(event: Pick<NostrEvent, 'kind' | 'tags'>): string {
  return event.kind === THREAD ? (tagOf(event, 'title') ?? '').trim().slice(0, 200) : '';
}

export interface VoiceNote {
  url: string;
  waveform?: string;
  duration?: string;
}

/** A voice note's sound, and the shape it says it has. */
export function parseVoiceNote(event: Pick<NostrEvent, 'kind' | 'content' | 'tags'>): VoiceNote | undefined {
  if (event.kind !== VOICE && event.kind !== VOICE_REPLY) return;
  const written = event.content.trim();
  const url = sanitizeUrl(written);
  if (!url) return;
  const imeta = event.tags.find(tag => tag[0] === 'imeta' && tag.includes(`url ${written}`));
  const field = (name: string) => imeta?.find(value => value.startsWith(`${name} `))?.slice(name.length + 1);
  return { url, waveform: field('waveform'), duration: field('duration') };
}

export interface SharedFile {
  url: string;
  mime: string;
  name: string;
  /** Bytes. */
  size?: number;
  /** sha256 of the file as it is served now. */
  hash?: string;
}

/** A shared file, or undefined when it lacks what NIP-94 asks for. */
export function parseSharedFile(event: Pick<NostrEvent, 'kind' | 'tags'>): SharedFile | undefined {
  if (event.kind !== FILE) return;
  const url = sanitizeUrl(tagOf(event, 'url'));
  const mime = tagOf(event, 'm')?.trim().toLowerCase();
  if (!url || !mime || !/^[\w.+-]+\/[\w.+-]+$/.test(mime)) return;
  const size = Number(tagOf(event, 'size'));
  const hash = tagOf(event, 'x')?.toLowerCase();
  let name = '';
  try { name = decodeURIComponent(new URL(url).pathname.split('/').pop() ?? ''); } catch { /* A name with a broken escape. */ }
  const given = tagOf(event, 'name') ?? tagOf(event, 'alt') ?? '';
  // Upload servers name files by their hash: the author's own name says more.
  if (/^[\w\-. ()[\]]{1,100}\.[a-z0-9]{1,8}$/i.test(given.trim())) name = given.trim();
  return {
    url, mime, name: name.slice(-100) || 'file',
    size: Number.isSafeInteger(size) && size > 0 ? size : undefined,
    hash: hash && HEX64.test(hash) ? hash : undefined,
  };
}

/**
 * Tags of an answer to anything but a plain post (NIP-22): the root above in capitals, what is
 * answered below. A thread's answers all sit right under the thread (NIP-7D), so one that is meant
 * for another answer names that one with `q`.
 */
export function commentTags(parent: NostrEvent, hint = ''): string[][] {
  const isComment = parent.kind === 1111 || parent.kind === VOICE_REPLY;
  const above = isComment ? ['A', 'E', 'I', 'K', 'P'].flatMap(key => parent.tags.filter(([name, value]) => name === key && value).slice(0, 1)) : [];
  const rootKind = above.find(([name]) => name === 'K')?.[1];
  const scoped = !!rootKind && above.some(([name]) => 'AEI'.includes(name));
  const d = parent.kind >= 30000 && parent.kind < 40000 ? tagOf(parent, 'd') : undefined;
  const address = d === undefined ? undefined : `${parent.kind}:${parent.pubkey}:${d}`;
  const root = scoped ? above : [
    ...(address ? [['A', address, hint, parent.pubkey]] : []),
    ['E', parent.id, hint, parent.pubkey], ['K', String(parent.kind)], ['P', parent.pubkey],
  ];
  const top = root.find(([name, value]) => name === 'E' && HEX64.test(value));
  const owner = root.find(([name, value]) => name === 'P' && HEX64.test(value))?.[1];
  if (scoped && rootKind === String(THREAD) && top && owner) {
    return [...root, ['e', top[1], top[2] ?? '', owner], ['k', rootKind], ['p', owner],
      ['q', parent.id, hint, parent.pubkey], ...(parent.pubkey !== owner ? [['p', parent.pubkey]] : [])];
  }
  return [...root, ...(address ? [['a', address, hint, parent.pubkey]] : []),
    ['e', parent.id, hint, parent.pubkey], ['k', String(parent.kind)], ['p', parent.pubkey]];
}

/** The answer a comment in a thread is really meant for (see `commentTags`). */
export function threadAnswerTo(event: Pick<NostrEvent, 'kind' | 'tags'>): NostrEvent['id'] | undefined {
  if ((event.kind !== 1111 && event.kind !== VOICE_REPLY) || tagOf(event, 'K') !== String(THREAD)) return;
  const id = tagOf(event, 'q');
  return id && HEX64.test(id) ? id : undefined;
}
