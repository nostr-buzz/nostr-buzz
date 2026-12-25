import { useNostr } from '@nostrify/react';
import { useQuery } from '@tanstack/react-query';
import { useCallback, useSyncExternalStore } from 'react';
import { z } from 'zod';

import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useDM } from '@/hooks/useDM';
import { useToast } from '@/hooks/useToast';
import { badgeOf, badgeSnapshot, bombCooldownLeft, noteBombDropped, saveBadge, subscribeBadges } from '@/lib/bomb';
import type { ChatEffect } from '@/lib/dm/conversation';
import type { ChatMessage } from '@/lib/dm/types';
import { t } from '@/lib/i18n';
import { PUSH_SERVER } from '@/lib/push/client';
import { isSupporterAward, SUPPORTER_BADGE, SUPPORTER_BADGE_ISSUER } from '@/lib/supporterBadge';

/** This account's supporter award on this device: having one unlocks effects. */
export function useBombUnlock() {
  const { user } = useCurrentUser();
  const snapshot = useSyncExternalStore(subscribeBadges, badgeSnapshot, () => '');
  const award = user ? badgeOf(snapshot, user.pubkey) : undefined;
  return { award, unlocked: !!award };
}

const badgeReply = z.object({ sats: z.number().int().nonnegative(), award: z.unknown().optional() });

/**
 * Asks the nostr.buzz server for this account's supporter award; it signs one once zaps reach
 * 200 sats, including zaps made before, from any device. Relays are the fallback, since the
 * award is public. `poll` keeps asking, for right after a payment.
 */
export function useSupporterBadge({ enabled, poll = false }: { enabled: boolean; poll?: boolean }) {
  const { nostr } = useNostr();
  const { user } = useCurrentUser();
  const pubkey = user?.pubkey;

  return useQuery({
    queryKey: ['supporter-badge', pubkey],
    enabled: enabled && !!pubkey,
    staleTime: 60_000,
    retry: 1,
    refetchInterval: poll ? 3000 : false,
    queryFn: async ({ signal }) => {
      if (!pubkey) return { sats: 0 };
      try {
        const response = await fetch(`${PUSH_SERVER || 'https://push.nostr.buzz'}/social/supporters/badge?pubkey=${pubkey}`, {
          signal: AbortSignal.any([signal, AbortSignal.timeout(10_000)]), credentials: 'omit', cache: 'no-store',
        });
        if (!response.ok) throw new Error(t('Could not check your support.'));
        const reply = badgeReply.parse(await response.json());
        if (reply.award !== undefined) saveBadge(pubkey, reply.award);
        return { sats: reply.sats };
      } catch (error) {
        signal.throwIfAborted();
        const awards = await nostr.query(
          [{ kinds: [8], authors: [SUPPORTER_BADGE_ISSUER], '#p': [pubkey], '#a': [SUPPORTER_BADGE], limit: 5 }],
          { signal: AbortSignal.any([signal, AbortSignal.timeout(8000)]) },
        );
        const award = awards.find((event) => isSupporterAward(event, pubkey));
        if (!award) throw error;
        saveBadge(pubkey, award);
        return { sats: 0 };
      }
    },
  });
}

/**
 * After a paid zap to nostr.buzz: the server signs the award when the payment settles, a few
 * seconds later. Ask for it then, so effects unlock and the profile shows the badge at once.
 */
export function collectSupporterBadge(pubkey: string, refresh: () => void): () => void {
  const timers = [4000, 15_000, 45_000].map(delay => setTimeout(() => {
    void fetch(`${PUSH_SERVER || 'https://push.nostr.buzz'}/social/supporters/badge?pubkey=${pubkey}`, {
      signal: AbortSignal.timeout(10_000), credentials: 'omit', cache: 'no-store',
    }).then(response => response.ok ? response.json() : undefined).then((reply: unknown) => {
      const parsed = badgeReply.safeParse(reply);
      if (!parsed.success || parsed.data.award === undefined) return;
      saveBadge(pubkey, parsed.data.award);
      refresh();
      timers.forEach(clearTimeout);
    }).catch(() => undefined);
  }, delay));
  return () => timers.forEach(clearTimeout);
}

/**
 * Sends an effect (a bomb, fireworks, hearts or rain) in a chat, minding the per-chat cooldown;
 * with `replyTo`, on that message. The unlock is checked by the caller. False while cooling down.
 */
export function useSendEffect() {
  const { sendEffect } = useDM();
  const { toast } = useToast();

  return useCallback(
    (conversationId: string, effect: ChatEffect, replyTo?: ChatMessage): boolean => {
      if (bombCooldownLeft(conversationId) > 0) {
        toast({ title: t('Wait a moment'), description: t('One effect every 20 seconds.') });
        return false;
      }
      noteBombDropped(conversationId);
      sendEffect(conversationId, effect, { replyTo }).catch((error: unknown) => {
        toast({
          title: t('Could not send it'),
          description: error instanceof Error ? error.message : t('Please try again.'),
          variant: 'destructive',
        });
      });
      return true;
    },
    [sendEffect, toast],
  );
}
