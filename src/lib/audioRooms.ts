import type { NostrEvent } from '@nostrify/nostrify';

import { validSlug } from '@/lib/meetings/api';

/**
 * Audio rooms are listed on Nostr as NIP-53 meeting spaces (kind 30312): the host's listing
 * says the room is open and where to join it. The meeting service stays the authority on
 * whether a room exists and who owns it.
 */
export const AUDIO_ROOM_KIND = 30312;
/** A listing not refreshed for this long is treated as over (NIP-53 suggests an hour). */
export const AUDIO_ROOM_FRESH_S = 60 * 60;
/** The host's app refreshes the listing this often while the room is open. */
export const AUDIO_ROOM_REFRESH_MS = 20 * 60_000;

const ORIGIN = 'https://nostr.buzz';

export const audioRoomPath = (slug: string) => '/rooms/' + encodeURIComponent(slug);
export const audioRoomLink = (slug: string) => ORIGIN + audioRoomPath(slug);

export interface AudioRoomListing {
  slug: string;
  title: string;
  host: string;
  /** When the host last refreshed it (unix seconds). */
  updatedAt: number;
}

/** The host's listing: open while the room runs, closed once it ends. */
export function audioRoomTemplate(slug: string, title: string, host: string, open: boolean) {
  return {
    kind: AUDIO_ROOM_KIND,
    content: '',
    tags: [
      ['d', slug],
      ['room', title],
      ['status', open ? 'open' : 'closed'],
      ['service', audioRoomLink(slug)],
      ['p', host, '', 'Host'],
      ['alt', `Audio room: ${title}`],
    ],
  };
}

/** An open nostr.buzz audio room from its listing, or undefined for anything else. */
export function parseAudioRoom(event: NostrEvent): AudioRoomListing | undefined {
  if (event.kind !== AUDIO_ROOM_KIND) return;
  const tag = (name: string) => event.tags.find(([key]) => key === name)?.[1];
  const slug = tag('d');
  const title = tag('room')?.trim();
  const service = tag('service');
  if (!slug || !validSlug(slug) || !title || tag('status') !== 'open' || !service) return;
  try {
    const url = new URL(service);
    if (url.origin !== ORIGIN || url.pathname !== audioRoomPath(slug) || url.search || url.hash) return;
  } catch {
    return;
  }
  return { slug, title: title.slice(0, 120), host: event.pubkey, updatedAt: event.created_at };
}
