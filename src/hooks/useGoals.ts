import type { NostrEvent } from '@nostrify/nostrify';
import { useNostr } from '@nostrify/react';
import { type QueryClient, useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo } from 'react';

import { useBlockedSet } from '@/hooks/useBlockList';
import { useDiscoveryRelays } from '@/hooks/useDMRelays';
import { signedProfileUrl } from '@/hooks/useZapIssuers';
import { ZAP_GOAL, parseGoal, type ZapGoal } from '@/lib/social/goals';
import { parseSocialZapReceipt } from '@/lib/social/zapNotification';
import { fetchLnurlPay, type LnurlPay } from '@/lib/zap';

export interface GoalProgress {
  raisedSats: number;
  /** People who zapped it (anonymous zaps each count once). */
  supporters: number;
  /** The biggest supporters, most sats first (not anonymous ones). */
  top: { pubkey: string; sats: number }[];
  loading: boolean;
}

export const goalZapsKey = (id: string | undefined) => ['goal-zaps', id ?? ''] as const;

/** After a zap to a goal: its receipt reaches the relays a moment later, so ask twice. */
export function refreshGoal(queryClient: QueryClient, id: string) {
  for (const delay of [2500, 9000]) setTimeout(() => void queryClient.invalidateQueries({ queryKey: goalZapsKey(id) }), delay);
}

/**
 * How much a goal has raised: zap receipts for it on its own relays (NIP-75), counted only when
 * signed by the wallet of the person they pay (a receipt anyone could sign counts for nothing)
 * and published before the goal closed. `live` asks again every 15 seconds.
 */
export function useGoalProgress(goal: ZapGoal | null, live = false): GoalProgress {
  const { nostr } = useNostr();
  const queryClient = useQueryClient();
  const discovery = useDiscoveryRelays();
  const blocked = useBlockedSet();

  const issuers = useQuery({
    queryKey: ['goal-issuers', goal?.beneficiaries.join(',') ?? ''],
    queryFn: async ({ signal }) => {
      if (!goal) return {};
      const profiles = await nostr.query([{ kinds: [0], authors: goal.beneficiaries, limit: goal.beneficiaries.length * 2 }],
        { signal: AbortSignal.any([signal, AbortSignal.timeout(5000)]), relays: discovery });
      const latest = new Map<string, NostrEvent>();
      for (const profile of profiles) {
        const known = latest.get(profile.pubkey);
        if (!known || profile.created_at > known.created_at) latest.set(profile.pubkey, profile);
      }
      const entries = await Promise.all(goal.beneficiaries.map(async (pubkey): Promise<[string, string | undefined]> => {
        const url = signedProfileUrl(latest.get(pubkey), pubkey);
        if (!url) return [pubkey, undefined];
        try {
          const pay = await queryClient.fetchQuery<LnurlPay>({
            queryKey: ['lnurl-pay', url],
            queryFn: ({ signal: inner }) => fetchLnurlPay(url, AbortSignal.any([inner, AbortSignal.timeout(8000)])),
            staleTime: 60_000,
          });
          return [pubkey, pay.allowsNostr ? pay.nostrPubkey : undefined];
        } catch {
          return [pubkey, undefined];
        }
      }));
      return Object.fromEntries(entries) as Record<string, string | undefined>;
    },
    enabled: !!goal,
    staleTime: 5 * 60_000,
  });

  const receipts = useQuery({
    queryKey: goalZapsKey(goal?.id),
    queryFn: ({ signal }) => goal
      ? nostr.query([{ kinds: [9735], '#e': [goal.id], limit: 1000 }],
        { signal: AbortSignal.any([signal, AbortSignal.timeout(8000)]), ...(goal.relays.length && { relays: goal.relays }) })
      : [],
    enabled: !!goal,
    staleTime: 10_000,
    refetchInterval: live ? 15_000 : false,
  });

  return useMemo(() => {
    const loading = issuers.isPending || receipts.isPending;
    if (!goal || !receipts.data || !issuers.data) return { raisedSats: 0, supporters: 0, top: [], loading };
    const paid = new Set<string>();
    const bySender = new Map<string, number>();
    let raisedSats = 0;
    let anonymous = 0;
    for (const receipt of receipts.data) {
      if (goal.closedAt && receipt.created_at > goal.closedAt) continue;
      const owner = receipt.tags.find(([name]) => name === 'p')?.[1];
      const issuer = owner && goal.beneficiaries.includes(owner) ? issuers.data[owner] : undefined;
      if (!owner || !issuer) continue;
      const zap = parseSocialZapReceipt(receipt, owner, [issuer], blocked);
      if (!zap?.verified || zap.targetId !== goal.id || paid.has(zap.paymentHash)) continue;
      paid.add(zap.paymentHash);
      raisedSats += zap.sats;
      if (zap.anonymous) anonymous++;
      else bySender.set(zap.actor, (bySender.get(zap.actor) ?? 0) + zap.sats);
    }
    const top = [...bySender].map(([pubkey, sats]) => ({ pubkey, sats })).sort((a, b) => b.sats - a.sats);
    return { raisedSats: Math.floor(raisedSats), supporters: bySender.size + anonymous, top: top.slice(0, 5), loading };
  }, [goal, receipts.data, issuers.data, issuers.isPending, receipts.isPending, blocked]);
}

/** A person's newest goal that is still open, for their profile. */
export function useOpenGoal(pubkey: string | undefined) {
  const { nostr } = useNostr();
  return useQuery({
    queryKey: ['open-goal', pubkey ?? ''],
    queryFn: async ({ signal }) => {
      if (!pubkey) return null;
      const events = await nostr.query([{ kinds: [ZAP_GOAL], authors: [pubkey], limit: 10 }], { signal: AbortSignal.any([signal, AbortSignal.timeout(5000)]) });
      const now = Math.floor(Date.now() / 1000);
      return events
        .filter((event) => event.pubkey === pubkey)
        .sort((a, b) => b.created_at - a.created_at)
        .find((event) => {
          const goal = parseGoal(event);
          return goal && (!goal.closedAt || goal.closedAt > now);
        }) ?? null;
    },
    enabled: !!pubkey,
    staleTime: 60_000,
  });
}
