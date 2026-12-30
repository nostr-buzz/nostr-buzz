import { useNostr } from '@nostrify/react';
import { queryOptions, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { useAppContext } from '@/hooks/useAppContext';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useDM } from '@/hooks/useDM';
import { nowSeconds } from '@/lib/dm/nip17';
import { uniqueRelays } from '@/lib/dm/relays';
import { t } from '@/lib/i18n';
import { newestRecovery, readSetup, RECOVERY_D, RECOVERY_KIND, RECOVERY_RELAYS, splitKey } from '@/lib/recovery';
import { queryRelays } from '@/lib/social/queryRelays';

type Pool = ReturnType<typeof useNostr>['nostr'];

/** An account's recovery event, asked of every relay so an old copy on one never wins. */
export function recoveryQuery(nostr: Pool, owner: string | undefined, own: string[] = []) {
  const relays = uniqueRelays([...own, ...RECOVERY_RELAYS]);
  return queryOptions({
    queryKey: ['recovery', owner, relays],
    enabled: !!owner,
    staleTime: 60_000,
    queryFn: async ({ signal }) => {
      if (!owner) return null;
      let answered = 0;
      const events = await queryRelays(nostr, relays, [{ kinds: [RECOVERY_KIND], authors: [owner], '#d': [RECOVERY_D], limit: 1 }], signal, {
        grace: 2500, onAnswer: () => { answered++; },
      });
      // "Nobody answered" is not "there is none".
      if (!answered && !events.length) throw new Error(t('Could not reach the relays. Try again.'));
      return newestRecovery(events, owner) ?? null;
    },
  });
}

/** The recovery friends of the logged-in account, and changing them. Changing needs the key itself. */
export function useRecoverySetup(nsec: string | undefined) {
  const { nostr } = useNostr();
  const { user } = useCurrentUser();
  const { config } = useAppContext();
  const { sendRecoveryNote } = useDM();
  const queryClient = useQueryClient();
  const relays = config.relayMetadata.relays.map(({ url }) => url);
  const query = recoveryQuery(nostr, nsec && user?.pubkey, relays);
  const event = useQuery(query);
  const setup = useQuery({
    queryKey: ['recovery-setup', user?.pubkey, event.data?.id],
    enabled: !!user && event.data !== undefined,
    staleTime: Infinity,
    queryFn: async () => user ? readSetup(event.data ?? undefined, user.signer) : null,
  });

  const save = useMutation({
    mutationFn: async (next: { friends: string[]; need: number } | null) => {
      if (!user || !nsec) throw new Error(t('You need to be logged in.'));
      const signed = await user.signer.signEvent({
        kind: RECOVERY_KIND,
        content: next ? await splitKey(nsec, next.friends, next.need) : '',
        tags: [['d', RECOVERY_D], ['alt', 'Encrypted account recovery data']],
        // Always newer than the one it replaces.
        created_at: Math.max(nowSeconds(), (event.data?.created_at ?? 0) + 1),
      });
      await nostr.event(signed, { relays: uniqueRelays([...relays, ...RECOVERY_RELAYS]), signal: AbortSignal.timeout(10_000) });
      return signed;
    },
    onSuccess: (signed, next) => {
      const before = setup.data?.friends ?? [];
      queryClient.setQueryData(query.queryKey, signed);
      for (const friend of next?.friends ?? []) {
        // The chat keeps what couldn't be delivered and tries again.
        if (!before.includes(friend)) void sendRecoveryNote(friend, 'chosen').catch((error: unknown) => console.warn('Could not tell a recovery friend', error));
      }
    },
  });

  return { setup: setup.data, loading: event.isPending || setup.isPending, failed: event.isError, retry: () => void event.refetch(), save };
}
