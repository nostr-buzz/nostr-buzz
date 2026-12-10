import type { NostrEvent } from '@nostrify/nostrify';
import { useNostr } from '@nostrify/react';
import { useQuery } from '@tanstack/react-query';

import { AUDIO_ROOM_FRESH_S, AUDIO_ROOM_KIND, type AudioRoomListing, parseAudioRoom } from '@/lib/audioRooms';
import { getMeeting } from '@/lib/meetings/api';

/** At most this many rooms are checked with the meeting service each time. */
const MAX_ROOMS = 20;

/**
 * Audio rooms open now, newest listing first. A listing is anyone's claim, so each is checked
 * with the meeting service: the room must still run, be an audio room and belong to the
 * listing's author. Its title comes from there too.
 */
export function useAudioRooms() {
  const { nostr } = useNostr();
  return useQuery({
    queryKey: ['audio-rooms'],
    queryFn: async ({ signal }) => {
      const since = Math.floor(Date.now() / 1000) - AUDIO_ROOM_FRESH_S;
      const events = await nostr.query([{ kinds: [AUDIO_ROOM_KIND], since, limit: 100 }], { signal });
      const latest = new Map<string, NostrEvent>();
      for (const event of events) {
        const key = `${event.pubkey}:${event.tags.find(([name]) => name === 'd')?.[1] ?? ''}`;
        const known = latest.get(key);
        if (!known || known.created_at < event.created_at) latest.set(key, event);
      }
      const listings = [...latest.values()]
        .map(parseAudioRoom)
        .filter((room): room is AudioRoomListing => !!room)
        .sort((a, b) => b.updatedAt - a.updatedAt)
        .slice(0, MAX_ROOMS);
      const checked = await Promise.all(listings.map(async (room) => {
        try {
          const info = await getMeeting(room.slug, signal);
          return info.audio && info.owner === room.host ? { ...room, title: info.title } : undefined;
        } catch {
          return undefined;
        }
      }));
      return checked.filter((room): room is AudioRoomListing => !!room);
    },
    staleTime: 30_000,
    refetchInterval: 60_000,
  });
}
