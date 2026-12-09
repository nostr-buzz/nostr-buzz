import type { NostrEvent } from '@nostrify/nostrify';
import { useNostr } from '@nostrify/react';
import { skipToken, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { verifyEvent } from 'nostr-tools';
import { useEffect, useMemo } from 'react';

import { useAuthor } from '@/hooks/useAuthor';
import { useBlockedSet } from '@/hooks/useBlockList';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { acceptSocialEvent, useLiveSocialEvents } from '@/hooks/useLiveSocialEvents';
import { useSocialRelays } from '@/hooks/useSocial';
import { signedProfileUrl, useZapIssuers } from '@/hooks/useZapIssuers';
import { withClientTag } from '@/lib/clientTag';
import { uniqueRelays } from '@/lib/dm/relays';
import { t } from '@/lib/i18n';
import {
  chatTags, endedTags, goLiveTags, latestStreams, LIVE_CHAT, LIVE_EVENT, type LiveDraft, type LiveStream, parseLiveStream,
} from '@/lib/social/live';
import { queryRelays } from '@/lib/social/queryRelays';
import { parseSocialZapReceipt, type ZapNotification } from '@/lib/social/zapNotification';
import { fetchLnurlPay } from '@/lib/zap';

const ZAP_RECEIPT = 9735;
const now = () => Math.floor(Date.now() / 1000);

export interface LiveLists {
  live: LiveStream[];
  upcoming: LiveStream[];
  replays: LiveStream[];
}

/** Streams on the app's relays: live now, coming up and recorded. */
export function useLiveStreams() {
  const { nostr } = useNostr();
  const relays = useSocialRelays();
  const blocked = useBlockedSet();
  const query = useQuery({
    queryKey: ['live', 'streams', relays],
    queryFn: async ({ signal }) => {
      const events = await queryRelays(nostr, relays, [{ kinds: [LIVE_EVENT], limit: 300 }], signal, { grace: 1500, max: 8000 });
      return events.filter((event) => verifyEvent(event));
    },
    staleTime: 30_000,
    refetchInterval: 60_000,
  });
  const lists = useMemo((): LiveLists | undefined => {
    if (!query.data) return undefined;
    const at = now();
    const shown = latestStreams(query.data, at).filter((stream) => stream.title && !blocked.has(stream.author) && !blocked.has(stream.host));
    return {
      live: shown.filter((stream) => stream.status === 'live' && stream.streaming)
        .sort((a, b) => (b.viewers ?? 0) - (a.viewers ?? 0) || b.event.created_at - a.event.created_at),
      // A planned stream that never started is dropped half a day after its time.
      upcoming: shown.filter((stream) => stream.status === 'planned' && (stream.starts ?? 0) > at - 12 * 3600)
        .sort((a, b) => (a.starts ?? 0) - (b.starts ?? 0)).slice(0, 20),
      replays: shown.filter((stream) => stream.status === 'ended' && stream.recording)
        .sort((a, b) => (b.ends ?? b.event.created_at) - (a.ends ?? a.event.created_at)).slice(0, 20),
    };
  }, [query.data, blocked]);
  return { ...query, lists };
}

/** One stream by its address, kept fresh while it is watched. Only its author can change it. */
export function useLiveStream(pubkey: string, identifier: string, hints: string[] = []) {
  const { nostr } = useNostr();
  const social = useSocialRelays();
  const relays = useMemo(() => uniqueRelays([...hints, ...social]), [hints, social]);
  return useQuery({
    queryKey: ['live', 'stream', pubkey, identifier],
    queryFn: async ({ signal }) => {
      const events = await queryRelays(nostr, relays, [{ kinds: [LIVE_EVENT], authors: [pubkey], '#d': [identifier], limit: 5 }], signal, { grace: 1200, max: 8000 });
      const newest = events.filter((event) => event.pubkey === pubkey && verifyEvent(event)).sort((a, b) => b.created_at - a.created_at)[0];
      return (newest && parseLiveStream(newest)) ?? null;
    },
    staleTime: 15_000,
    refetchInterval: 30_000,
  });
}

export type ChatItem =
  | { type: 'message'; id: string; at: number; event: NostrEvent }
  | { type: 'zap'; id: string; at: number; zap: ZapNotification };

/** The stream's chat and its zaps, as they arrive. A zap counts only when the host's wallet signed its receipt. */
export function useLiveChat(stream: LiveStream | undefined) {
  const social = useSocialRelays();
  const blocked = useBlockedSet();
  const { user } = useCurrentUser();
  const relays = useMemo(() => uniqueRelays([...(stream?.relays ?? []), ...social]).slice(0, 8), [stream?.relays, social]);
  const filters = useMemo(() => stream ? [{ kinds: [LIVE_CHAT, ZAP_RECEIPT], '#a': [stream.coordinate], limit: 300 }] : [], [stream]);
  const feed = useLiveSocialEvents(relays, filters, 300);

  const host = stream?.host;
  const author = useAuthor(host);
  const own = useZapIssuers();
  const profileUrl = useMemo(() => signedProfileUrl(author.data?.event, host), [author.data?.event, host]);
  const wantsIssuer = !!host && host !== user?.pubkey && feed.events.some((event) => event.kind === ZAP_RECEIPT);
  const descriptor = useQuery({
    queryKey: ['lnurl-pay', profileUrl],
    queryFn: profileUrl ? ({ signal }) => fetchLnurlPay(profileUrl, AbortSignal.any([signal, AbortSignal.timeout(6000)])) : skipToken,
    enabled: wantsIssuer,
    staleTime: 60_000,
    retry: 1,
  });
  const issuers = useMemo(() => host === user?.pubkey ? own.data ?? []
    : descriptor.data?.allowsNostr && descriptor.data.nostrPubkey ? [descriptor.data.nostrPubkey] : [],
  [host, user?.pubkey, own.data, descriptor.data]);

  const items = useMemo((): ChatItem[] => {
    if (!stream) return [];
    const out: ChatItem[] = [];
    const paid = new Set<string>();
    for (const event of feed.events) {
      if (!event.tags.some(([key, value]) => key === 'a' && value === stream.coordinate)) continue;
      if (event.kind === LIVE_CHAT) {
        if (!blocked.has(event.pubkey) && event.content.trim()) out.push({ type: 'message', id: event.id, at: event.created_at, event });
      } else if (event.kind === ZAP_RECEIPT) {
        // Only the host's own wallet may sign it: anyone else could invent a zap. Its invoice may
        // leave out the description hash (Alby does), so "verified" alone would hide real zaps.
        if (!issuers.includes(event.pubkey)) continue;
        const zap = parseSocialZapReceipt(event, stream.host, issuers, blocked);
        if (!zap || paid.has(zap.paymentHash)) continue;
        paid.add(zap.paymentHash);
        out.push({ type: 'zap', id: event.id, at: event.created_at, zap });
      }
    }
    return out.sort((a, b) => a.at - b.at || a.id.localeCompare(b.id));
  }, [feed.events, stream, blocked, issuers]);

  const total = useMemo(() => items.reduce((sum, item) => sum + (item.type === 'zap' ? item.zap.sats : 0), 0), [items]);
  return { items, total, isLoading: feed.isLoading };
}

/** Write in a stream's chat: to the account's relays and the ones the stream names. */
export function useSendLiveChat(stream: LiveStream | undefined) {
  const { nostr } = useNostr();
  const { user } = useCurrentUser();
  return useMutation({
    mutationFn: async (content: string) => {
      if (!user) throw new Error(t('You need to be logged in.'));
      if (!stream) throw new Error(t('Loading'));
      const event = await user.signer.signEvent({ kind: LIVE_CHAT, content, tags: withClientTag(chatTags(stream)), created_at: now() });
      const signal = AbortSignal.timeout(8000);
      const extra = stream.relays.map((url) => nostr.relay(url).event(event, { signal }));
      await Promise.any([nostr.event(event, { signal }), ...extra]).catch(() => {
        throw new Error(t("Couldn't send"));
      });
      acceptSocialEvent(nostr, event);
      return event;
    },
  });
}

async function publishStream(nostr: ReturnType<typeof useNostr>['nostr'], event: NostrEvent, relays: string[]) {
  const signal = AbortSignal.timeout(8000);
  await Promise.any([nostr.event(event, { signal }), ...relays.map((url) => nostr.relay(url).event(event, { signal }))]);
}

/** Start a stream this account runs, from a stream address it already has (OBS and a host). */
export function useGoLive() {
  const { nostr } = useNostr();
  const { user } = useCurrentUser();
  const social = useSocialRelays();
  const client = useQueryClient();
  return useMutation({
    mutationFn: async (draft: Omit<LiveDraft, 'host' | 'identifier'>) => {
      if (!user) throw new Error(t('You need to be logged in.'));
      const relays = uniqueRelays(social).slice(0, 3);
      const identifier = `buzz-${now().toString(36)}-${crypto.getRandomValues(new Uint32Array(1))[0].toString(36)}`;
      const event = await user.signer.signEvent({
        kind: LIVE_EVENT, content: '', created_at: now(),
        tags: withClientTag(goLiveTags({ ...draft, identifier, host: user.pubkey }, relays)),
      });
      await publishStream(nostr, event, relays).catch(() => {
        throw new Error(t('The relays did not save it.'));
      });
      const stream = parseLiveStream(event);
      if (!stream) throw new Error(t('The relays did not save it.'));
      client.setQueryData(['live', 'stream', user.pubkey, identifier], stream);
      void client.invalidateQueries({ queryKey: ['live', 'streams'] });
      return stream;
    },
  });
}

/** Mark the account's own stream over. */
export function useEndStream(stream: LiveStream | undefined) {
  const { nostr } = useNostr();
  const { user } = useCurrentUser();
  const client = useQueryClient();
  return useMutation({
    mutationFn: async () => {
      if (!user || !stream || stream.author !== user.pubkey) throw new Error(t('Only the host can end it.'));
      const event = await user.signer.signEvent({ kind: LIVE_EVENT, content: '', created_at: now(), tags: withClientTag(endedTags(stream.event)) });
      await publishStream(nostr, event, stream.relays).catch(() => {
        throw new Error(t('The relays did not save it.'));
      });
      const ended = parseLiveStream(event);
      client.setQueryData(['live', 'stream', stream.author, stream.identifier], ended ?? null);
      void client.invalidateQueries({ queryKey: ['live', 'streams'] });
    },
  });
}

/**
 * While the host has their own live stream open, sign it again every half hour: a live stream
 * not updated for an hour counts as over.
 */
export function useKeepStreamLive(stream: LiveStream | undefined) {
  const { nostr } = useNostr();
  const { user } = useCurrentUser();
  const client = useQueryClient();
  const mine = !!user && stream?.author === user.pubkey && stream.status === 'live';
  const event = mine ? stream?.event : undefined;
  useEffect(() => {
    if (!user || !event) return;
    const refresh = async () => {
      try {
        const tags = withClientTag(event.tags.filter(([key]) => key !== 'client'));
        const next = await user.signer.signEvent({ kind: LIVE_EVENT, content: '', created_at: now(), tags });
        const stream = parseLiveStream(next);
        await publishStream(nostr, next, stream?.relays ?? []);
        if (stream) client.setQueryData(['live', 'stream', stream.author, stream.identifier], stream);
      } catch {
        // Tried again at the next turn.
      }
    };
    const due = Math.max(0, (event.created_at + 30 * 60 - now()) * 1000);
    let timer = setTimeout(function tick() {
      void refresh();
      timer = setTimeout(tick, 30 * 60_000);
    }, due);
    return () => clearTimeout(timer);
  }, [user, event, nostr, client]);
}
