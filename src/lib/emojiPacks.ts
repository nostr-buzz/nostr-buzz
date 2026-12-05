import type { NostrEvent } from '@nostrify/nostrify';
import { verifyEvent } from 'nostr-tools/pure';

import { sanitizeUrl } from './sanitize';
import { parseEmojiPackAddress, readCustomEmoji, type CustomEmoji } from './customEmoji';

export function newerEmojiEvent(candidate: NostrEvent, current?: NostrEvent) {
  return !current || candidate.created_at > current.created_at ||
    (candidate.created_at === current.created_at && candidate.id < current.id);
}

export interface EmojiPack {
  event: NostrEvent;
  address: string;
  title: string;
  emojis: CustomEmoji[];
}

export function collectEmojiPacks(events: readonly NostrEvent[], blocked: ReadonlySet<string>) {
  const latest = new Map<string, NostrEvent>();
  for (const event of events) {
    if (event.kind !== 30030 || blocked.has(event.pubkey)) continue;
    const identifier = event.tags.find(([name]) => name === 'd')?.[1];
    if (identifier === undefined) continue;
    const address = `30030:${event.pubkey}:${identifier}`;
    if (parseEmojiPackAddress(address) && newerEmojiEvent(event, latest.get(address)) && verifyEvent(event)) latest.set(address, event);
  }
  const packs: EmojiPack[] = [];
  for (const [address, event] of latest) {
    const emojis = readCustomEmoji(event.tags);
    if (emojis.length) packs.push({ event, address, emojis, title: event.tags.find(([key]) => key === 'title')?.[1]?.trim() ||
      event.tags.find(([key]) => key === 'name')?.[1]?.trim() || parseEmojiPackAddress(address)!.identifier });
  }
  return packs.sort((a, b) => b.event.created_at - a.event.created_at || a.address.localeCompare(b.address));
}

export function sameLibraryItem(tag: string[], item: string[]) {
  if (tag[0] !== item[0] || tag[1] !== item[1]) return false;
  return item[0] === 'a' || (item[0] === 'emoji' && sanitizeUrl(tag[2]) === item[2]);
}
