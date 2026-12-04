import { t } from '@/lib/i18n';
import type { NostrEvent } from '@nostrify/nostrify';
import { useNostr } from '@nostrify/react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { verifyEvent } from 'nostr-tools';

import { useAppContext } from '@/hooks/useAppContext';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useDiscoveryRelays } from '@/hooks/useDMRelays';
import { useFollows } from '@/hooks/useFollows';
import { useToast } from '@/hooks/useToast';
import { nowSeconds } from '@/lib/dm/nip17';
import { uniqueRelays } from '@/lib/dm/relays';

const HEX64 = /^[0-9a-f]{64}$/;
/** Big relays that keep most people's follow lists, so the newest one is found. */
const CONTACT_RELAYS = ['wss://relay.damus.io/', 'wss://relay.primal.net/', 'wss://nos.lol/', 'wss://purplepag.es/'];

const followsKey = (pubkey: string) => ['nostr', 'follows', pubkey] as const;

function pubkeysOf(tags: string[][]): string[] {
  return [...new Set(tags.filter(([name, value]) => name === 'p' && value && HEX64.test(value)).map(([, value]) => value))];
}

export function useIsFollowing(pubkey: string | undefined): boolean {
  const { user } = useCurrentUser();
  const follows = useFollows(user?.pubkey);
  return !!pubkey && !!follows.data?.includes(pubkey);
}

/**
 * Follow or unfollow (NIP-02 kind 3). The newest list is read again first and every other entry
 * (and the content) is kept. If no list can be found but this device knows there is one, nothing
 * is written: publishing a short list would erase the rest of it.
 */
export function useSetFollowing() {
  const { nostr } = useNostr();
  const { user } = useCurrentUser();
  const { config } = useAppContext();
  const discovery = useDiscoveryRelays();
  const queryClient = useQueryClient();
  const { toast } = useToast();

  const mutation = useMutation({
    scope: { id: 'nostr-contact-list' },
    mutationFn: async ({ pubkey, follow }: { pubkey: string; follow: boolean }): Promise<string[]> => {
      if (!user) throw new Error(t('You need to be logged in.'));
      if (pubkey === user.pubkey) throw new Error(t("You can't follow yourself."));
      const relays = uniqueRelays([
        ...config.relayMetadata.relays.filter((relay) => relay.write).map((relay) => relay.url),
        ...discovery,
        ...CONTACT_RELAYS,
      ]);
      const events = await nostr.query([{ kinds: [3], authors: [user.pubkey], limit: 1 }], {
        signal: AbortSignal.timeout(8000),
        relays,
      });
      const latest: NostrEvent | undefined = events
        .filter((event) => event.kind === 3 && event.pubkey === user.pubkey && verifyEvent(event))
        .sort((a, b) => b.created_at - a.created_at)[0];
      // What this device already knew, minus the change being made (the button shows it before it is saved).
      const known = (queryClient.getQueryData<string[]>(followsKey(user.pubkey)) ?? []).filter((item) => item !== pubkey);
      if (!latest && known.length > 0) throw new Error(t("Couldn't load your follow list, so it was left unchanged. Try again."));

      const tags = latest?.tags ?? [];
      const has = tags.some(([name, value]) => name === 'p' && value === pubkey);
      if (has === follow) return pubkeysOf(tags);
      const next = follow ? [...tags, ['p', pubkey]] : tags.filter(([name, value]) => !(name === 'p' && value === pubkey));
      const event = await user.signer.signEvent({
        kind: 3,
        content: latest?.content ?? '',
        tags: next,
        created_at: Math.max(nowSeconds(), (latest?.created_at ?? 0) + 1),
      });
      await nostr.event(event, { relays, signal: AbortSignal.timeout(10_000) });
      return pubkeysOf(next);
    },
    onMutate: async ({ pubkey, follow }) => {
      if (!user) return undefined;
      const key = followsKey(user.pubkey);
      await queryClient.cancelQueries({ queryKey: key });
      const previous = queryClient.getQueryData<string[]>(key);
      queryClient.setQueryData<string[]>(key, (old = []) => (follow ? [...new Set([...old, pubkey])] : old.filter((item) => item !== pubkey)));
      return { previous };
    },
    onError: (error, _input, context) => {
      if (user) {
        // Nothing was known before: load it again rather than keep the optimistic guess.
        if (context?.previous) queryClient.setQueryData(followsKey(user.pubkey), context.previous);
        else void queryClient.invalidateQueries({ queryKey: followsKey(user.pubkey) });
      }
      toast({ title: t('Could not update'), description: error instanceof Error ? error.message : undefined, variant: 'destructive' });
    },
    onSuccess: (pubkeys, { pubkey }) => {
      if (user) queryClient.setQueryData(followsKey(user.pubkey), pubkeys);
      void queryClient.invalidateQueries({ queryKey: ['nostr', 'followers', pubkey] });
    },
  });

  return {
    follow: (pubkey: string) => mutation.mutate({ pubkey, follow: true }),
    unfollow: (pubkey: string) => mutation.mutate({ pubkey, follow: false }),
    pending: mutation.isPending,
  };
}
