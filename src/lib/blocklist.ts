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

/**
 * The list with `pubkey` blocked or unblocked. Requires the private part to be readable,
 * so a list we can't decrypt is never overwritten. New blocks go to the end (NIP-51 order).
 */
export function setPubkeyMuted(list: MuteList, pubkey: string, muted: boolean): { list: MuteList; changed: boolean } {
  const privateTags = list.privateTags;
  if (!privateTags) throw new Error(t("Your block list couldn't be read, so it was left unchanged."));
  const isTarget = ([name, value]: string[]) => name === 'p' && value === pubkey;

  if (muted) {
    if (list.publicTags.some(isTarget) || privateTags.some(isTarget)) return { list, changed: false };
    return { list: { publicTags: list.publicTags, privateTags: [...privateTags, ['p', pubkey]] }, changed: true };
  }

  const publicTags = list.publicTags.filter((tag) => !isTarget(tag));
  const remaining = privateTags.filter((tag) => !isTarget(tag));
  const changed = publicTags.length !== list.publicTags.length || remaining.length !== privateTags.length;
  return { list: { publicTags, privateTags: remaining }, changed };
}
