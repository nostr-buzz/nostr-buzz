import { t } from '@/lib/i18n';
import type { NostrEvent, NostrSigner } from '@nostrify/nostrify';

/**
 * Blocking uses the standard NIP-51 mute list (kind 10000), so it follows the user to
 * every device and other Nostr clients honor it too. New blocks are stored as private
 * items (NIP-44 encrypted to the user), so nobody can see who the user blocked.
 * Everything else in the list (hashtags, words, threads, public mutes) is kept as is.
 */
export const MUTE_LIST_KIND = 10000;

const HEX64 = /^[0-9a-f]{64}$/;

export interface MuteList {
  /** Public items: the event's tags. */
  publicTags: string[][];
  /** Private items, or `undefined` when the encrypted part could not be read. */
  privateTags: string[][] | undefined;
}

/** NIP-51 lists written by older clients used NIP-04, whose ciphertext carries `?iv=`. */
export function isNip04Ciphertext(content: string): boolean {
  return content.includes('?iv=');
}

function parseTags(json: string): string[][] | undefined {
  const value: unknown = JSON.parse(json);
  if (!Array.isArray(value)) return undefined;
  return value.filter(
    (tag): tag is string[] => Array.isArray(tag) && tag.length > 0 && tag.every((item) => typeof item === 'string'),
  );
}

/** Read both halves of a mute list. A list that does not exist yet is simply empty. */
export async function readMuteList(event: NostrEvent | undefined, signer: NostrSigner, me: string): Promise<MuteList> {
  if (!event) return { publicTags: [], privateTags: [] };
  const content = event.content.trim();
  if (!content) return { publicTags: event.tags, privateTags: [] };
  try {
    const plain = isNip04Ciphertext(content)
      ? await signer.nip04?.decrypt(me, content)
      : await signer.nip44?.decrypt(me, content);
    return { publicTags: event.tags, privateTags: plain === undefined ? undefined : parseTags(plain) };
  } catch {
    return { publicTags: event.tags, privateTags: undefined };
  }
}

/** Every pubkey in the list, public or private, in list order. */
export function mutedPubkeys(list: MuteList): string[] {
  const seen = new Set<string>();
  for (const [name, value] of [...list.publicTags, ...(list.privateTags ?? [])]) {
    if (name === 'p' && value && HEX64.test(value)) seen.add(value);
  }
  return [...seen];
}

/** Items a mute list can hold that this app edits: people, hashtags, words and threads. */
export type MuteTag = 'p' | 't' | 'word' | 'e';

/** Muted threads (the id of each thread's first post), public or private, in list order. */
export function mutedThreads(list: MuteList): string[] {
  const seen = new Set<string>();
  for (const [name, value] of [...list.publicTags, ...(list.privateTags ?? [])]) {
    if (name === 'e' && value && HEX64.test(value)) seen.add(value);
  }
  return [...seen];
}

/** The longest muted word or hashtag. */
export const MAX_MUTE_TERM = 64;

/** Muted words and hashtags (lowercase, as NIP-51 asks), public or private, in list order. */
export function mutedTerms(list: MuteList): { words: string[]; hashtags: string[] } {
  const words = new Set<string>();
  const hashtags = new Set<string>();
  for (const [name, value] of [...list.publicTags, ...(list.privateTags ?? [])]) {
    const term = value?.trim().toLowerCase();
    if (!term || term.length > MAX_MUTE_TERM) continue;
    if (name === 'word') words.add(term);
    else if (name === 't') hashtags.add(term.replace(/^#+/, ''));
  }
  return { words: [...words], hashtags: [...hashtags].filter(Boolean) };
}

/** What someone typed to mute: `#tag` is a hashtag, anything else a word or phrase. */
export function parseMuteTerm(input: string): { tag: 't' | 'word'; value: string } | null {
  const text = input.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();
  if (text.startsWith('#')) {
    const tag = text.replace(/^#+/, '');
    return tag && !/\s/.test(tag) && tag.length <= MAX_MUTE_TERM ? { tag: 't', value: tag } : null;
  }
  return text && text.length <= MAX_MUTE_TERM ? { tag: 'word', value: text } : null;
}

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** Letters, marks and digits in any script: a word ends where these stop. */
const WORD_CHAR = '[\\p{L}\\p{M}\\p{N}_]';

/**
 * A test for posts that use a muted word (as a whole word, in any case) or hashtag.
 * Returns `undefined` when nothing is muted, so callers can skip the work.
 */
export function muteMatcher(words: readonly string[], hashtags: readonly string[]): ((event: NostrEvent) => boolean) | undefined {
  if (!words.length && !hashtags.length) return undefined;
  const parts = [
    // A phrase matches however many spaces or line breaks sit between its words.
    ...words.map(word => `(?<!${WORD_CHAR})${escapeRegExp(word).replace(/ +/g, '\\s+')}(?!${WORD_CHAR})`),
    ...hashtags.map(tag => `#${escapeRegExp(tag)}(?!${WORD_CHAR})`),
  ];
  const pattern = new RegExp(parts.join('|'), 'iu');
  const tags = new Set(hashtags);
  return (event) => pattern.test(event.content)
    || event.tags.some(([name, value]) => name === 't' && !!value && tags.has(value.toLowerCase()));
}

/**
 * The list with one item muted or unmuted. Requires the private part to be readable, so a
 * list we can't decrypt is never overwritten. New items are private and go to the end
 * (NIP-51 order); an item can be removed from either part.
 */
export function setMuted(list: MuteList, tag: MuteTag, value: string, muted: boolean): { list: MuteList; changed: boolean } {
  const privateTags = list.privateTags;
  if (!privateTags) throw new Error(t("Your block list couldn't be read, so it was left unchanged."));
  // Words and hashtags match however another app wrote them (case, a leading #).
  const key = (other: string) => tag === 'p' || tag === 'e' ? other : other.trim().toLowerCase().replace(/^#+/, '');
  const isTarget = ([name, other]: string[]) => name === tag && !!other && key(other) === value;

  if (muted) {
    if (list.publicTags.some(isTarget) || privateTags.some(isTarget)) return { list, changed: false };
    return { list: { publicTags: list.publicTags, privateTags: [...privateTags, [tag, value]] }, changed: true };
  }

  const publicTags = list.publicTags.filter((item) => !isTarget(item));
  const remaining = privateTags.filter((item) => !isTarget(item));
  const changed = publicTags.length !== list.publicTags.length || remaining.length !== privateTags.length;
  return { list: { publicTags, privateTags: remaining }, changed };
}

/** The list with `pubkey` blocked or unblocked. */
export function setPubkeyMuted(list: MuteList, pubkey: string, muted: boolean): { list: MuteList; changed: boolean } {
  return setMuted(list, 'p', pubkey, muted);
}
