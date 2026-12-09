import { useNostr } from '@nostrify/react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useSyncExternalStore } from 'react';

import { useAppContext } from '@/hooks/useAppContext';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useDM } from '@/hooks/useDM';
import { fetchSupporterBoard, SUPPORTER_BOARD_KEY, type SupporterBoard } from '@/hooks/useSupporters';
import { useToast } from '@/hooks/useToast';
import { BOMB_PRICE_SATS, bombCooldownLeft, noteBombDropped, noteSupportTotal, subscribeSupport, supportedSatsOf, supportSnapshot } from '@/lib/bomb';
import { t } from '@/lib/i18n';
import { receiptSupport } from '@/lib/social/supporters';

/** What this account is known (on this device) to have zapped nostr.buzz, and whether that unlocks bombs. */
export function useBombUnlock() {
  const { user } = useCurrentUser();
  const snapshot = useSyncExternalStore(subscribeSupport, supportSnapshot, () => '');
  const sats = user ? supportedSatsOf(snapshot, user.pubkey) : 0;
  return { sats, unlocked: sats >= BOMB_PRICE_SATS };
}

/**
 * Looks up zaps to nostr.buzz made earlier, from any device, while `enabled`. Finding enough
 * unlocks bombs. Only runs when asked (the unlock dialog), never just for opening a chat.
 */
export function usePastSupport(enabled: boolean) {
  const { nostr } = useNostr();
  const client = useQueryClient();
  const { user } = useCurrentUser();
  const { config } = useAppContext();
  const pubkey = user?.pubkey;

  return useQuery({
    queryKey: ['bomb-support', pubkey],
    enabled: enabled && !!pubkey,
    staleTime: 5 * 60_000,
    retry: 1,
    queryFn: async ({ signal }) => {
      if (!pubkey) return 0;
      const relays = config.relayMetadata.relays.map((relay) => relay.url);
      const [receipts, board] = await Promise.allSettled([
        receiptSupport(nostr, client, pubkey, relays, signal),
        client.getQueryData<SupporterBoard>(SUPPORTER_BOARD_KEY) ?? fetchSupporterBoard(signal),
      ]);
      if (receipts.status === 'rejected' && board.status === 'rejected') throw new Error(t('Could not check your support.'));
      const fromReceipts = receipts.status === 'fulfilled' ? receipts.value : 0;
      const fromBoard = board.status === 'fulfilled' ? board.value.supporters.find((row) => row.pubkey === pubkey)?.sats ?? 0 : 0;
      const total = Math.max(fromReceipts, fromBoard);
      noteSupportTotal(pubkey, total);
      return total;
    },
  });
}

/** Drops a bomb in a chat, minding the per-chat cooldown. The unlock is checked by the caller. */
export function useDropBomb() {
  const { sendBomb } = useDM();
  const { toast } = useToast();

  return useCallback(
    (conversationId: string) => {
      if (bombCooldownLeft(conversationId) > 0) {
        toast({ title: t('Wait a moment'), description: t('One bomb every 20 seconds.') });
        return;
      }
      noteBombDropped(conversationId);
      sendBomb(conversationId).catch((error: unknown) => {
        toast({
          title: t('Bomb failed'),
          description: error instanceof Error ? error.message : t('Please try again.'),
          variant: 'destructive',
        });
      });
    },
    [sendBomb, toast],
  );
}
