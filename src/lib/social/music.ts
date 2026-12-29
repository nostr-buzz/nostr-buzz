/** Songs, albums and playlists (kinds 36787 and 34139), and podcast episodes, as things to play. */
import type { NostrEvent, NostrFilter } from '@nostrify/nostrify';

import type { Track } from '@/lib/media/player';
import { sanitizeUrl } from '@/lib/sanitize';
import { addressOf, EPISODE, itemRoute, MUSIC_TRACK, parseAddress, PLAYLIST, tagOf, tagsOf } from '@/lib/social/library';

/** A playlist longer than this is cut: relays would be asked for too much at once. */
export const MAX_TRACKS = 300;

const tracks = new WeakMap<NostrEvent, Track>();

export function trackOf(event: NostrEvent): Track | undefined {
  const known = tracks.get(event);
  if (known) return known;
  const src = event.kind === MUSIC_TRACK ? sanitizeUrl(tagOf(event, 'url'))
    : event.kind === EPISODE ? tagsOf(event, 'audio').map((url) => sanitizeUrl(url)).find((url) => url !== undefined) : undefined;
  if (!src) return undefined;
  const duration = Number(tagOf(event, 'duration'));
  const track: Track = {
    key: addressOf(event) ?? event.id, src, pubkey: event.pubkey, to: itemRoute(event),
    title: tagOf(event, 'title')?.trim().slice(0, 200) || src.split('/').at(-1)!.slice(0, 80),
    artist: event.kind === MUSIC_TRACK ? tagOf(event, 'artist')?.trim().slice(0, 200) : undefined,
    image: sanitizeUrl(tagOf(event, 'image')),
    duration: duration > 0 && duration < 86_400 ? duration : undefined,
    talk: event.kind === EPISODE,
  };
  tracks.set(event, track);
  return track;
}

export const isAlbum = (event: Pick<NostrEvent, 'tags'>): boolean => tagsOf(event, 't').some((topic) => topic.toLowerCase() === 'album');

/** The songs a playlist names, in its order, each once. */
export const playlistAddresses = (event: Pick<NostrEvent, 'tags'>): string[] =>
  [...new Set(tagsOf(event, 'a').filter((value) => parseAddress(value)?.kind === MUSIC_TRACK))].slice(0, MAX_TRACKS);

/** One filter per musician: a song counts only when its own author signed it. */
export function trackFilters(addresses: readonly string[]): NostrFilter[] {
  const byAuthor = new Map<string, string[]>();
  for (const address of addresses) {
    const { pubkey, identifier } = parseAddress(address)!;
    byAuthor.set(pubkey, [...byAuthor.get(pubkey) ?? [], identifier]);
  }
  return [...byAuthor].map(([pubkey, names]) => ({ kinds: [MUSIC_TRACK], authors: [pubkey], '#d': names, limit: names.length }));
}

/** A playlist's event with other songs; everything else stays as it was. */
export const withTracks = (event: NostrEvent, addresses: readonly string[]) => ({
  kind: PLAYLIST, content: event.content,
  tags: [
    ...event.tags.filter(([name, value]) => name !== 'client' && !(name === 'a' && parseAddress(value)?.kind === MUSIC_TRACK)),
    ...addresses.map((address) => ['a', address]),
  ],
});
