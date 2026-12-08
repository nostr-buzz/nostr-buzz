import type { NostrEvent, NostrFilter } from '@nostrify/nostrify';
import { useNostr } from '@nostrify/react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { verifyEvent } from 'nostr-tools';
import { useMemo } from 'react';

import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useFollows } from '@/hooks/useFollows';
import { useUndeleted } from '@/hooks/useLiveSocialEvents';
import { useNostrPublish } from '@/hooks/useNostrPublish';
import { GLOBAL_RELAYS, useSocialRelays, useVisible } from '@/hooks/useSocial';
import { uniqueRelays } from '@/lib/dm/relays';
import { t } from '@/lib/i18n';
import { rememberDeleted } from '@/lib/social/localDeletions';
import { latestListings, LISTING, type Listing, type ListingDraft, listingTags, parseListing } from '@/lib/social/market';
import { queryRelays } from '@/lib/social/queryRelays';

export type MarketScope = 'following' | 'everyone';

const NO_RELAYS: string[] = [];
const now = () => Math.floor(Date.now() / 1000);

function chunks<T>(list: T[], size: number): T[][] {
  return Array.from({ length: Math.ceil(list.length / size) }, (_, index) => list.slice(index * size, (index + 1) * size));
}

/** Relays match tags exactly: a category is asked for as written here and as other apps often write it. */
function tagSpellings(tag: string): string[] {
  return [...new Set([tag, tag.charAt(0).toUpperCase() + tag.slice(1)])];
}

/** Listings for sale (NIP-99) from people followed or everyone, newest first, optionally in one category. */
export function useListings(scope: MarketScope, tag?: string, enabled = true) {
  const { nostr } = useNostr();
  const { user } = useCurrentUser();
  const me = user?.pubkey;
  const following = scope === 'following' && !!me;
  const follows = useFollows(following ? me : undefined);
  const social = useSocialRelays();
  const relays = useMemo(() => following ? social : uniqueRelays([...social, ...GLOBAL_RELAYS]), [following, social]);
  const authors = useMemo(() => following && follows.data && me ? [...new Set([...follows.data, me])] : undefined,
    [following, follows.data, me]);

  const query = useQuery({
    queryKey: ['market', 'listings', following ? me : 'everyone', tag ?? '', relays, authors?.length ?? 0],
    enabled: enabled && (!following || !!authors),
    queryFn: async ({ signal }) => {
      const base: NostrFilter = { kinds: [LISTING], limit: 300, ...(tag ? { '#t': tagSpellings(tag) } : {}) };
      const filters = authors ? chunks(authors, 500).map((list) => ({ ...base, authors: list })) : [base];
      const events = await queryRelays(nostr, relays, filters, signal, { grace: 1500, max: 8000 });
      return events.filter((event) => event.kind === LISTING && verifyEvent(event));
    },
    staleTime: 60_000,
  });

  const visible = useVisible(query.data);
  // The newest version of each, then without those their sellers deleted (older versions must not come back).
  const newest = useMemo(() => latestListings(visible), [visible]);
  const kept = useUndeleted(useMemo(() => newest.map((listing) => listing.event), [newest]), relays);
  const listings = useMemo((): Listing[] | undefined => {
    if (!query.data) return undefined;
    const ids = new Set(kept.map((event) => event.id));
    const at = now();
    // Newest first, those with photos ahead: a market is browsed by its pictures.
    return newest.filter((listing) => ids.has(listing.event.id) && !listing.sold && !(listing.expiresAt && listing.expiresAt < at))
      .sort((a, b) => Number(!a.images.length) - Number(!b.images.length) || b.event.created_at - a.event.created_at);
  }, [query.data, newest, kept]);

  return { ...query, listings, relays, waitingForFollows: following && follows.isPending };
}

function listingKey(pubkey: string, identifier: string) {
  return ['market', 'listing', pubkey, identifier];
}

/** One listing by its address: the newest version, from its seller only. */
export function useListing(pubkey: string, identifier: string, hints: string[] = NO_RELAYS) {
  const { nostr } = useNostr();
  const social = useSocialRelays();
  const relays = useMemo(() => uniqueRelays([...hints, ...social]), [hints, social]);
  return useQuery({
    queryKey: listingKey(pubkey, identifier),
    queryFn: async ({ signal }) => {
      const events = await queryRelays(nostr, relays, [{ kinds: [LISTING], authors: [pubkey], '#d': [identifier], limit: 5 }], signal, { grace: 1200, max: 8000 });
      const newest = events.filter((event) => event.pubkey === pubkey && event.kind === LISTING && verifyEvent(event))
        .sort((a, b) => b.created_at - a.created_at)[0];
      return (newest && parseListing(newest)) ?? null;
    },
    staleTime: 30_000,
  });
}

/** List something, or save changes to one of this account's own listings. */
export function useSaveListing() {
  const { user } = useCurrentUser();
  const { mutateAsync: publish } = useNostrPublish();
  const client = useQueryClient();
  return useMutation({
    mutationFn: async ({ draft, base }: { draft: ListingDraft; base?: NostrEvent }) => {
      if (!user) throw new Error(t('You need to be logged in.'));
      if (base && (base.pubkey !== user.pubkey || base.kind !== LISTING)) throw new Error(t('Only the seller can change it.'));
      const signed = await publish({ kind: LISTING, content: draft.description, tags: listingTags(draft, base?.tags) });
      const saved = parseListing(signed);
      if (!saved) throw new Error(t('The relays did not save it.'));
      client.setQueryData(listingKey(user.pubkey, draft.identifier), saved);
      void client.invalidateQueries({ queryKey: ['market', 'listings'] });
      return saved;
    },
  });
}

/** Take one of this account's listings down (NIP-09). */
export function useDeleteListing() {
  const { user } = useCurrentUser();
  const { mutateAsync: publish } = useNostrPublish();
  const client = useQueryClient();
  return useMutation({
    mutationFn: async (listing: Listing) => {
      if (!user || listing.author !== user.pubkey) throw new Error(t('Only the seller can change it.'));
      await publish({ kind: 5, content: '', tags: [['e', listing.event.id], ['a', listing.coordinate], ['k', String(LISTING)]] });
      rememberDeleted([listing.event]);
      client.setQueryData(listingKey(listing.author, listing.identifier), null);
      void client.invalidateQueries({ queryKey: ['market', 'listings'] });
    },
  });
}
