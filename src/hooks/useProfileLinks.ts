import type { NostrEvent } from '@nostrify/nostrify';
import { useNostr } from '@nostrify/react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { verifyEvent } from 'nostr-tools';

import { useAuthor } from '@/hooks/useAuthor';
import { newestVersions } from '@/hooks/useLibrary';
import { useNostrPublish } from '@/hooks/useNostrPublish';
import { useSocialRelays } from '@/hooks/useSocial';
import { nowSeconds } from '@/lib/dm/nip17';
import { LINKED_ACCOUNTS, PAYMENT_TARGETS, readAccounts, readPayments, readStatus, USER_STATUS } from '@/lib/social/profileLinks';
import { queryRelays } from '@/lib/social/queryRelays';

/** Someone's status (NIP-38), accounts elsewhere (NIP-39) and payment addresses (NIP-A3). */
export function useProfileLinks(pubkey: string) {
  const { nostr } = useNostr();
  const profile = useAuthor(pubkey).data?.event;
  const relays = useSocialRelays(true);
  const query = useQuery({
    queryKey: ['profile-links', pubkey, relays],
    staleTime: 60_000,
    queryFn: async ({ signal }) => newestVersions((await queryRelays(nostr, relays, [
      { kinds: [LINKED_ACCOUNTS, PAYMENT_TARGETS], authors: [pubkey], limit: 4 },
      { kinds: [USER_STATUS], authors: [pubkey], '#d': ['general', 'music'], limit: 4 },
    ], signal, { grace: 600 })).filter((event) => event.pubkey === pubkey && verifyEvent(event))),
  });
  const events = query.data ?? [];
  const now = nowSeconds();
  const statusEvent = (type: string) => events.find((event) => event.kind === USER_STATUS && event.tags.some(([name, value]) => name === 'd' && value === type));
  const linkedEvent = events.find((event) => event.kind === LINKED_ACCOUNTS);
  const paymentsEvent = events.find((event) => event.kind === PAYMENT_TARGETS);
  return {
    ready: query.isSuccess,
    failed: query.isError,
    refetch: query.refetch,
    status: readStatus(statusEvent('general'), now),
    statusEvent: statusEvent('general'),
    music: readStatus(statusEvent('music'), now),
    // Before kind 10011 they were kept on the profile itself.
    accounts: readAccounts((linkedEvent ?? profile)?.tags ?? []),
    payments: readPayments(paymentsEvent?.tags ?? []),
    linkedEvent,
    paymentsEvent,
  };
}

/** Publishes one of the three, and shows it at once. */
export function usePublishProfileLink() {
  const { mutateAsync } = useNostrPublish();
  const client = useQueryClient();
  return useMutation({
    mutationFn: async ({ kind, content = '', tags, base }: { kind: number; content?: string; tags: string[][]; base?: NostrEvent }) => {
      const event = await mutateAsync({ kind, content, tags, created_at: Math.max(nowSeconds(), (base?.created_at ?? 0) + 1) });
      client.setQueriesData<NostrEvent[]>({ queryKey: ['profile-links', event.pubkey] }, (events) => events && newestVersions([event, ...events]));
      return event;
    },
  });
}
