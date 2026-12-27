import { useNostr } from '@nostrify/react';
import { useQuery } from '@tanstack/react-query';
import { useEffect } from 'react';

import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useDiscoveryRelays } from '@/hooks/useDMRelays';
import { queryRelays } from '@/lib/social/queryRelays';

const HEX64 = /^[0-9a-f]{64}$/;

/**
 * The account's own follow list as last read, kept on the device. The home feed, stories and
 * every "people you follow" filter wait for this list, so each launch began with a trip to
 * the relays before anything else could be asked. The stored list starts them at once and
 * the relays' answer replaces it. Following and unfollowing read the relays first, as before.
 */
const STORE = 'nostr-buzz:follows:';
const MAX_STORED = 3000;
let saved: { pubkey: string; list: string[] } | undefined;

function storedFollows(pubkey: string): string[] | undefined {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(STORE + pubkey) ?? 'null');
    if (!Array.isArray(parsed)) return undefined;
    return parsed.filter((value): value is string => typeof value === 'string' && HEX64.test(value));
  } catch {
    return undefined;
  }
}

function saveFollows(pubkey: string, list: string[]) {
  if (saved?.pubkey === pubkey && saved.list === list) return;
  saved = { pubkey, list };
  try {
    if (list.length > MAX_STORED) localStorage.removeItem(STORE + pubkey);
    else localStorage.setItem(STORE + pubkey, JSON.stringify(list));
  } catch {
    // Storage is full or switched off: the list comes from the relays as before.
  }
}

/** Pubkeys the given user follows (kind 3), newest list wins. */
export function useFollows(pubkey: string | undefined) {
  const { nostr } = useNostr();
  const relays = useDiscoveryRelays();
  const { user } = useCurrentUser();
  const own = !!pubkey && pubkey === user?.pubkey;

  const query = useQuery({
    queryKey: ['nostr', 'follows', pubkey ?? ''],
    enabled: !!pubkey,
    initialData: () => (own && pubkey ? storedFollows(pubkey) : undefined),
    initialDataUpdatedAt: 0,
    queryFn: async ({ signal }) => {
      if (!pubkey) return [];
      const events = await queryRelays(nostr, relays, [{ kinds: [3], authors: [pubkey], limit: 1 }], signal, { max: 5000 });
      const latest = events.filter(e => e.kind === 3 && e.pubkey === pubkey)
        .sort((a, b) => b.created_at - a.created_at || a.id.localeCompare(b.id))[0];
      if (!latest) return [];
      const seen = new Set<string>();
      for (const [name, value] of latest.tags) {
        if (name === 'p' && value && HEX64.test(value)) seen.add(value);
      }
      return [...seen];
    },
    staleTime: 5 * 60 * 1000,
  });
  const { data, isFetched } = query;
  useEffect(() => {
    if (own && pubkey && data && isFetched) saveFollows(pubkey, data);
  }, [own, pubkey, data, isFetched]);
  return query;
}
