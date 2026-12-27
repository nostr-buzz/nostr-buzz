import type { NostrEvent, NostrFilter, NostrSigner } from '@nostrify/nostrify';
import { useNostr } from '@nostrify/react';
import { useMutation, useQueries, useQuery, useQueryClient, type UseQueryResult } from '@tanstack/react-query';
import { verifyEvent } from 'nostr-tools/pure';
import { useCallback, useMemo } from 'react';

import { useAppContext } from '@/hooks/useAppContext';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { dmRelayInfoQueryOptions, useDiscoveryRelays, useDMRelayInfo } from '@/hooks/useDMRelays';
import { acceptSocialEvent, useLiveSocialEvents, useUndeleted } from '@/hooks/useLiveSocialEvents';
import { useZapRelays } from '@/hooks/useSocial';
import { signedProfileUrl, useZapIssuers } from '@/hooks/useZapIssuers';
import { withClientTag } from '@/lib/clientTag';
import { createLimiter, createRumor, nowSeconds, sealRumor, unwrapGiftWrap, wrapSeal } from '@/lib/dm/nip17';
import { DEFAULT_INBOX_RELAYS, uniqueRelays } from '@/lib/dm/relays';
import type { Rumor } from '@/lib/dm/types';
import { t } from '@/lib/i18n';
import { rememberDeleted } from '@/lib/social/localDeletions';
import { queryRelays } from '@/lib/social/queryRelays';
import { signInteraction } from '@/lib/social/signInteraction';
import {
  isSubscriberPost, latestTiers, MAX_RECIPIENTS, members, type Member, parseSubscription, type Payment, receiptPayment,
  stoppedIds, SUBSCRIBE_KIND, subscribedTier, SUBSCRIBER_POST_HINT, subscribeTemplate, type Subscription, type Tier,
  TIER_KIND, type TierDraft, tierTemplate, UNSUBSCRIBE_KIND, unsubscribeTemplate,
} from '@/lib/social/subscriptions';
import { fetchLnurlPay, type LnurlPay } from '@/lib/zap';

/** Subscriptions are published here as well as to the person's own relays, so creators and subscribers find each other. */
const MEETING_RELAYS = ['wss://relay.primal.net/', 'wss://relay.damus.io/', 'wss://nos.lol/', 'wss://relay.ditto.pub/'];
const DAY = 86_400;
const EMPTY: NostrEvent[] = [];
const PAID_PREFIX = 'nostr-buzz:subscription-paid:';

function chunks<T>(list: readonly T[], size: number): T[][] {
  return Array.from({ length: Math.ceil(list.length / size) }, (_, index) => list.slice(index * size, (index + 1) * size));
}

function newest(events: readonly NostrEvent[]): NostrEvent | undefined {
  return events.reduce<NostrEvent | undefined>((best, event) => !best || event.created_at > best.created_at ? event : best, undefined);
}

/** Payments this device made, kept until their zap receipts show up. */
function localPayments(subscriptionId: string): Payment[] {
  try {
    const list: unknown = JSON.parse(localStorage.getItem(PAID_PREFIX + subscriptionId) ?? '[]');
    return Array.isArray(list) ? list.filter((item): item is Payment =>
      typeof item === 'object' && item !== null && Number.isSafeInteger((item as Payment).at) && Number.isSafeInteger((item as Payment).sats)) : [];
  } catch {
    return [];
  }
}

/** Remember a payment made here, so it counts (and is not paid twice) before its receipt arrives. */
export function rememberPayment(subscriptionId: string, sats: number) {
  try {
    const list = [...localPayments(subscriptionId), { at: nowSeconds(), sats }].slice(-12);
    localStorage.setItem(PAID_PREFIX + subscriptionId, JSON.stringify(list));
  } catch { /* Without storage, the receipt alone counts. */ }
}

/**
 * When this device itself last paid for a subscription, at its price or more. Receipts are signed
 * by the creator's own zap service, which could invent one, so automatic payments go by this alone.
 */
export function lastPaidHere(subscriptionId: string, sats: number): number | undefined {
  const times = localPayments(subscriptionId).filter(payment => payment.sats >= sats).map(payment => payment.at);
  return times.length ? Math.max(...times) : undefined;
}

/** A payment made here stops counting once a receipt for as much, within two days of it, is in. */
function withLocal(receipts: readonly Payment[], local: readonly Payment[]): Payment[] {
  return [...receipts, ...local.filter(mine => !receipts.some(receipt => receipt.sats >= mine.sats && Math.abs(receipt.at - mine.at) < 2 * DAY))];
}

function useSubscriptionRelays() {
  const zap = useZapRelays();
  const discovery = useDiscoveryRelays();
  return useMemo(() => uniqueRelays([...zap, ...discovery, ...MEETING_RELAYS]), [zap, discovery]);
}

function usePublish() {
  const { nostr } = useNostr();
  const { user } = useCurrentUser();
  const { config } = useAppContext();
  return useCallback(async (template: Pick<NostrEvent, 'kind' | 'content' | 'tags' | 'created_at'>) => {
    if (!user) throw new Error(t('You need to be logged in.'));
    const event = await signInteraction(user, { ...template, tags: withClientTag(template.tags) });
    const write = config.relayMetadata.relays.filter(relay => relay.write).map(relay => relay.url);
    await nostr.event(event, { relays: uniqueRelays([...write, ...MEETING_RELAYS]), signal: AbortSignal.timeout(10_000) });
    return event;
  }, [config.relayMetadata, nostr, user]);
}

/** A creator's monthly tiers, cheapest first (those they deleted left out). */
export function useTiers(pubkey: string | undefined) {
  const { nostr } = useNostr();
  const relays = useSubscriptionRelays();
  const query = useQuery({
    queryKey: ['subscriptions', 'tiers', pubkey],
    enabled: !!pubkey,
    staleTime: 5 * 60_000,
    queryFn: async ({ signal }) => (await queryRelays(nostr, relays, [{ kinds: [TIER_KIND], authors: [pubkey!], limit: 50 }], signal))
      .filter(event => event.pubkey === pubkey && event.kind === TIER_KIND && verifyEvent(event)),
  });
  // Only the newest version of each tier can be taken down; an older one must not come back.
  const latest = useMemo(() => latestTiers(query.data ?? EMPTY, pubkey), [query.data, pubkey]);
  const kept = useUndeleted(useMemo(() => latest.map(tier => tier.event), [latest]), relays, latest.length > 0);
  const tiers = useMemo(() => {
    const ids = new Set(kept.map(event => event.id));
    return latest.filter(tier => ids.has(tier.id));
  }, [latest, kept]);
  return { tiers, isLoading: !!pubkey && query.isPending, error: query.error, refetch: query.refetch };
}

export interface MySubscription extends Member {
  /** The tier as offered now, else as it was when subscribing. */
  tier?: Tier;
  /** The creator still offers it. */
  offered: boolean;
}

/** This account's subscriptions, one per creator, paid up ones first. */
export function useMySubscriptions(enabled = true) {
  const { nostr } = useNostr();
  const { user } = useCurrentUser();
  const me = user?.pubkey;
  const client = useQueryClient();
  const relays = useSubscriptionRelays();
  const discovery = useDiscoveryRelays();
  return useQuery({
    queryKey: ['subscriptions', 'mine', me],
    enabled: enabled && !!me,
    staleTime: 5 * 60_000,
    refetchInterval: 15 * 60_000,
    queryFn: async ({ signal }): Promise<MySubscription[]> => {
      const own = (await queryRelays(nostr, relays, [{ kinds: [SUBSCRIBE_KIND, UNSUBSCRIBE_KIND], authors: [me!], limit: 500 }], signal))
        .filter(event => event.pubkey === me && verifyEvent(event));
      const starts = own.filter(event => event.kind === SUBSCRIBE_KIND);
      const addresses = [...new Set(starts.flatMap(event => event.tags.filter(([name, value]) => name === 'a' && value?.startsWith(`${TIER_KIND}:`)).map(([, value]) => value)))];
      const creators = [...new Set(addresses.map(address => address.split(':')[1]).filter(pubkey => /^[0-9a-f]{64}$/.test(pubkey)))].slice(0, 200);
      if (!creators.length) return [];

      const [published, profiles] = await Promise.all([
        queryRelays(nostr, relays, [
          { kinds: [TIER_KIND], authors: creators, limit: 500 },
          { kinds: [5], authors: creators, '#a': addresses.slice(0, 500), limit: 500 },
        ], signal),
        queryRelays(nostr, discovery, [{ kinds: [0], authors: creators, limit: creators.length * 2 }], signal),
      ]);
      const verified = published.filter(event => creators.includes(event.pubkey) && verifyEvent(event));
      // NIP-09: deleting an address takes down every version up to the deletion.
      const deletedAt = new Map<string, number>();
      for (const event of verified) if (event.kind === 5) for (const [name, value] of event.tags) {
        if (name === 'a' && value?.startsWith(`${TIER_KIND}:${event.pubkey}:`)) deletedAt.set(value, Math.max(deletedAt.get(value) ?? 0, event.created_at));
      }
      const offered = new Map(latestTiers(verified).filter(tier => tier.createdAt > (deletedAt.get(tier.address) ?? -1)).map(tier => [tier.address, tier]));
      const subscriptions = starts.map(event => parseSubscription(event, offered)).filter((sub): sub is Subscription => !!sub);
      const stopped = stoppedIds(own, subscriptions);

      // Each creator's zap service signs their receipts.
      const issuers = new Map<string, string>();
      await Promise.all(creators.map(async creator => {
        const url = signedProfileUrl(newest(profiles.filter(event => event.pubkey === creator && event.kind === 0)), creator);
        if (!url) return;
        try {
          const pay = await client.fetchQuery<LnurlPay>({
            queryKey: ['lnurl-pay', url], staleTime: 60_000,
            queryFn: ({ signal: own }) => fetchLnurlPay(url, AbortSignal.any([own, signal, AbortSignal.timeout(10_000)])),
          });
          if (pay.allowsNostr && pay.nostrPubkey) issuers.set(creator, pay.nostrPubkey);
        } catch { /* Without the issuer, only payments made here count. */ }
      }));
      const receipts = subscriptions.length ? await queryRelays(nostr, relays,
        chunks(subscriptions.map(sub => sub.id), 200).map(ids => ({ kinds: [9735], '#e': ids, limit: 1000 })), signal) : [];
      const payments = new Map(subscriptions.map(sub => {
        const issuer = issuers.get(sub.creator);
        const paid = issuer ? receipts.map(receipt => receiptPayment(receipt, sub, [issuer])).filter((payment): payment is Payment => !!payment) : [];
        return [sub.id, withLocal(paid, localPayments(sub.id))] as const;
      }));
      return members(subscriptions, payments, stopped).map(member => {
        const current = offered.get(member.subscription.address);
        return { ...member, tier: current ?? subscribedTier(member.subscription) ?? undefined, offered: !!current };
      }).sort((a, b) => b.paidUntil - a.paidUntil);
    },
  });
}

/** This account's own subscription to `creator`, if any. */
export function useMySubscription(creator: string | undefined) {
  const mine = useMySubscriptions(!!creator);
  return { ...mine, data: mine.data?.find(member => member.creator === creator) };
}

/** People subscribed to this account, newest paid time first. Receipts count only from this account's own zap services. */
export function useSubscribers(enabled = true) {
  const { nostr } = useNostr();
  const { user } = useCurrentUser();
  const me = user?.pubkey;
  const relays = useSubscriptionRelays();
  const issuers = useZapIssuers();
  const { tiers, isLoading } = useTiers(enabled ? me : undefined);
  const prices = useMemo(() => new Map(tiers.map(tier => [tier.address, tier])), [tiers]);
  return useQuery({
    queryKey: ['subscriptions', 'members', me, issuers.data, tiers.map(tier => tier.id)],
    enabled: enabled && !!me && !!issuers.data && !isLoading,
    staleTime: 2 * 60_000,
    queryFn: async ({ signal }): Promise<Member[]> => {
      const events = (await queryRelays(nostr, relays, [
        { kinds: [SUBSCRIBE_KIND], '#p': [me!], limit: 2000 },
        { kinds: [UNSUBSCRIBE_KIND], '#p': [me!], limit: 2000 },
      ], signal)).filter(event => verifyEvent(event));
      const subscriptions = events.filter(event => event.kind === SUBSCRIBE_KIND).map(event => parseSubscription(event, prices))
        .filter((sub): sub is Subscription => sub?.creator === me);
      if (!subscriptions.length) return [];
      const stopped = stoppedIds(events, subscriptions);
      const receipts = await queryRelays(nostr, relays,
        chunks(subscriptions.map(sub => sub.id), 200).map(ids => ({ kinds: [9735], '#p': [me!], '#e': ids, limit: 2000 })), signal);
      const keys = issuers.data ?? [];
      const payments = new Map(subscriptions.map(sub =>
        [sub.id, receipts.map(receipt => receiptPayment(receipt, sub, keys)).filter((payment): payment is Payment => !!payment)] as const));
      return members(subscriptions, payments, stopped).sort((a, b) => b.paidUntil - a.paidUntil);
    },
  });
}

/** Start a subscription (kind 7001). Paying it is the zap that follows. */
export function useSubscribe() {
  const publish = usePublish();
  return useMutation({
    mutationFn: (tier: Tier) => publish(subscribeTemplate(tier, nowSeconds())),
  });
}

/** Stop a subscription: no more payments; what is paid stays until it runs out. */
export function useStopSubscription() {
  const publish = usePublish();
  const client = useQueryClient();
  return useMutation({
    mutationFn: (member: Member) => publish(unsubscribeTemplate(member.subscription, nowSeconds())),
    onSuccess: () => client.invalidateQueries({ queryKey: ['subscriptions', 'mine'] }),
  });
}

/** Offer a monthly tier, or change the one this account offers. */
export function useSaveTier() {
  const publish = usePublish();
  const client = useQueryClient();
  const { user } = useCurrentUser();
  return useMutation({
    mutationFn: ({ draft, previous }: { draft: TierDraft; previous?: Tier }) =>
      publish(tierTemplate(draft, Math.max(nowSeconds(), (previous?.createdAt ?? 0) + 1))),
    onSuccess: event => {
      client.setQueryData<NostrEvent[]>(['subscriptions', 'tiers', user?.pubkey], events => [...(events ?? []), event]);
    },
  });
}

/** Stop offering a tier (NIP-09). People already subscribed keep what they paid for. */
export function useRemoveTier() {
  const publish = usePublish();
  const client = useQueryClient();
  return useMutation({
    mutationFn: async (tier: Tier) => {
      await publish({ kind: 5, content: '', created_at: nowSeconds(), tags: [['e', tier.id], ['a', tier.address], ['k', String(TIER_KIND)]] });
      rememberDeleted([tier.event]);
    },
    onSuccess: () => client.invalidateQueries({ queryKey: ['subscriptions'] }),
  });
}

const limitOpen = createLimiter(3);
const limitSend = createLimiter(3);
type Opened = { rumor: Rumor; wrapId: string } | null;
const openedPosts = (results: UseQueryResult<Opened>[]) => results.map(result => result.data);

async function openSubscriberPost(account: { pubkey: string; signer: NostrSigner }, wrap: NostrEvent, signal: AbortSignal): Promise<Opened> {
  if (wrap.kind !== 1059 || !wrap.tags.some(([name, value]) => name === 'p' && value === account.pubkey) ||
      !wrap.tags.some(([name, value]) => name === 'k' && value === SUBSCRIBER_POST_HINT) || !verifyEvent(wrap)) return null;
  const rumor = await unwrapGiftWrap(account.signer, wrap, AbortSignal.any([signal, AbortSignal.timeout(60_000)]));
  return isSubscriberPost(rumor) ? { rumor, wrapId: wrap.id } : null;
}

/** Posts for subscribers this account received (and its own, as a creator), newest first; only `creator`'s when given. */
export function useSubscriberPosts(creator: string | undefined, enabled = true) {
  const { user } = useCurrentUser();
  const { config } = useAppContext();
  const owner = enabled && user?.signer.nip44 ? user.pubkey : undefined;
  const { data: info } = useDMRelayInfo(owner);
  const relays = useMemo(() => uniqueRelays([...(info?.inbox.length ? info.inbox : [...DEFAULT_INBOX_RELAYS, ...(info?.nip65Read ?? [])]),
    ...config.relayMetadata.relays.filter(relay => relay.read || relay.write).map(relay => relay.url)]), [info, config.relayMetadata]);
  const filters: NostrFilter[] = useMemo(() => owner ? [{ kinds: [1059], '#p': [owner], '#k': [SUBSCRIBER_POST_HINT], limit: 500 }] : [], [owner]);
  const { events, isLoading } = useLiveSocialEvents(relays, filters, 1000);
  const opened = useQueries({
    queries: owner && user ? events.map(wrap => ({
      queryKey: ['subscriber-post-wrap', owner, wrap.id], networkMode: 'always' as const, retry: false,
      staleTime: Infinity, gcTime: 30 * 60_000,
      queryFn: ({ signal }: { signal: AbortSignal }) => limitOpen(() => openSubscriberPost(user, wrap, signal)),
    })) : [],
    combine: openedPosts,
  });
  const posts = useMemo(() => {
    const seen = new Map<string, Rumor>();
    for (const item of opened) if (item && (!creator || item.rumor.pubkey === creator) && !seen.has(item.rumor.id)) seen.set(item.rumor.id, item.rumor);
    return [...seen.values()].sort((a, b) => b.created_at - a.created_at || a.id.localeCompare(b.id));
  }, [opened, creator]);
  const opening = opened.some(item => item === undefined);
  return { posts, isLoading: !!owner && (isLoading || (opening && !posts.length)), supported: !!user?.signer.nip44 };
}

/**
 * Send a post to subscribers: one gift wrap each (and one to this account, so its other devices
 * have it). Each goes to that person's own inbox relays. Returns how many went out.
 */
export function useDeliverSubscriberPost() {
  const { nostr } = useNostr();
  const { user } = useCurrentUser();
  const { config } = useAppContext();
  const discovery = useDiscoveryRelays();
  const client = useQueryClient();
  return useCallback(async (content: string, tags: string[][], audience: { address: string; recipients: readonly string[] }) => {
    if (!user?.signer.nip44) throw new Error(t('Your signer does not support private posts.'));
    const account = user;
    const rumor = createRumor({ pubkey: account.pubkey, kind: 1, content, tags: [...tags, ['a', audience.address]] });
    const targets = [account.pubkey, ...[...new Set(audience.recipients)].filter(pubkey => pubkey !== account.pubkey).slice(0, MAX_RECIPIENTS)];
    const writes = config.relayMetadata.relays.filter(relay => relay.write).map(relay => relay.url);
    let failed = 0;
    await Promise.all(targets.map(recipient => limitSend(async () => {
      try {
        const seal = await sealRumor(account.signer, rumor, recipient, AbortSignal.timeout(60_000));
        const wrap = wrapSeal(seal, recipient, 1059, undefined, undefined, 1);
        const info = await client.fetchQuery(dmRelayInfoQueryOptions(nostr, recipient, discovery)).catch(() => undefined);
        const relays = info?.inbox.length ? info.inbox : info?.nip65Read.length ? uniqueRelays([...info.nip65Read, ...DEFAULT_INBOX_RELAYS])
          : uniqueRelays([...DEFAULT_INBOX_RELAYS, ...writes]);
        await nostr.event(wrap, { relays, signal: AbortSignal.timeout(15_000) });
        if (recipient === account.pubkey) acceptSocialEvent(nostr, wrap);
      } catch {
        failed++;
      }
    })));
    return { sent: targets.length - failed, total: targets.length };
  }, [client, config.relayMetadata, discovery, nostr, user]);
}
