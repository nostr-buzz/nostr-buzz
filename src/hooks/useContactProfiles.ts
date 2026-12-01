import { type NostrEvent, type NostrMetadata, NSchema as n } from '@nostrify/nostrify';
import { useNostr } from '@nostrify/react';
import { useQuery, useQueryClient } from '@tanstack/react-query';

import { useDiscoveryRelays } from '@/hooks/useDMRelays';

export interface ContactProfile {
  pubkey: string;
  metadata?: NostrMetadata;
  emojiTags?: readonly string[][];
}

export function parseMetadata(event: NostrEvent): NostrMetadata | undefined {
  const parsed = n.json().pipe(n.metadata()).safeParse(event.content);
  return parsed.success ? parsed.data : undefined;
}

/** Load the requested profiles together and reuse the newest metadata in individual profiles. */
export function useContactProfiles(pubkeys: string[] | undefined) {
  const { nostr } = useNostr();
  const relays = useDiscoveryRelays();
  const queryClient = useQueryClient();

  return useQuery({
    queryKey: ['nostr', 'contact-profiles', pubkeys ?? []],
    enabled: !!pubkeys && pubkeys.length > 0,
    staleTime: 10 * 60 * 1000,
    queryFn: async ({ signal }): Promise<ContactProfile[]> => {
      const list = pubkeys ?? [];
      const filters = [];
      for (let i = 0; i < list.length; i += 150) {
        const chunk = list.slice(i, i + 150);
        filters.push({ kinds: [0], authors: chunk, limit: chunk.length });
      }
      const events = await nostr.query(filters, { signal: AbortSignal.any([signal, AbortSignal.timeout(8000)]), relays });
      const latest = new Map<string, NostrEvent>();
      for (const event of events) {
        const current = latest.get(event.pubkey);
        if (!current || current.created_at < event.created_at) latest.set(event.pubkey, event);
      }
      return list.map((pubkey) => {
        const event = latest.get(pubkey);
        const key = ['nostr', 'author', pubkey];
        const cached = queryClient.getQueryData<{ event?: NostrEvent; metadata?: NostrMetadata }>(key);
        if (event && (!cached?.event || event.created_at > cached.event.created_at)) {
          const metadata = parseMetadata(event);
          queryClient.setQueryData(key, { event, metadata });
          return { pubkey, metadata, emojiTags: event.tags };
        }
        return { pubkey, metadata: cached?.metadata, emojiTags: cached?.event?.tags };
      });
    },
  });
}
