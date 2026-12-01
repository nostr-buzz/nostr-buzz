import type { NostrEvent, NostrFilter } from '@nostrify/nostrify';
import { useNostr } from '@nostrify/react';
import { skipToken, useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { verifyEvent } from 'nostr-tools/pure';
import { useMemo } from 'react';

import { useAppContext } from '@/hooks/useAppContext';
import { useBlockedSet } from '@/hooks/useBlockList';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useFollows } from '@/hooks/useFollows';
import { useNostrPublish } from '@/hooks/useNostrPublish';
import { useZapIssuers } from '@/hooks/useZapIssuers';
import { uniqueRelays } from '@/lib/dm/relays';
import { queryRelays } from '@/lib/social/queryRelays';
import { parseSocialZapReceipt } from '@/lib/social/zapNotification';
import {
  contentTags,
  isProbablySpam,
  isReply,
  NOTE,
  REACTION,
  replyInfo,
  replyTags,
  REPOST,
  repostedEvent,
  repostedId,
  targetId,
  ZAP_RECEIPT,
} from '@/lib/social/notes';

/** Big public relays that carry most people's posts, on top of the user's own read relays. */
const SOCIAL_RELAYS = ['wss://relay.primal.net/', 'wss://relay.damus.io/', 'wss://nos.lol/'];
/**
 * Global reads only relays that keep spam out (measured: open relays were ~75% scam posts).
 * Following uses the wider set, since it only shows people the user chose.
 */
const GLOBAL_RELAYS = ['wss://nostr.wine/', 'wss://relay.ditto.pub/'];
const PAGE_SIZE = 40;
const AUTHOR_CHUNK = 500;

export function useSocialRelays(): string[] {
  const { config } = useAppContext();
  return useMemo(
    () => uniqueRelays([...config.relayMetadata.relays.filter((relay) => relay.read).map((relay) => relay.url), ...SOCIAL_RELAYS]),
    [config.relayMetadata],
  );
}

/** Include the built-in Lightning provider's publication relays even with custom NIP-65 read relays. */
export function useZapRelays(): string[] {
  const social = useSocialRelays();
  return useMemo(() => uniqueRelays([...social, 'wss://relay.ditto.pub/', 'wss://relay.dreamith.to/']), [social]);
}

function newestFirst(events: NostrEvent[]): NostrEvent[] {
  const seen = new Set<string>();
  return events
    .filter((event) => (seen.has(event.id) ? false : (seen.add(event.id), true)))
    .sort((a, b) => b.created_at - a.created_at);
}

/** The author of what is shown: for a repost, the person reposted. */
function shownAuthor(event: NostrEvent): string {
  return event.kind === REPOST ? (repostedEvent(event)?.pubkey ?? event.pubkey) : event.pubkey;
}

/** The user and everyone they follow: their posts are never treated as spam. */
function useTrusted(): ReadonlySet<string> {
  const { user } = useCurrentUser();
  const follows = useFollows(user?.pubkey);
  return useMemo(() => new Set([...(follows.data ?? []), ...(user ? [user.pubkey] : [])]), [follows.data, user]);
}

/** Without blocked people and probable spam. */
function useVisible(events: NostrEvent[] | undefined): NostrEvent[] {
  const blocked = useBlockedSet();
  const trusted = useTrusted();
  return useMemo(
    () =>
      (events ?? []).filter((event) => {
        if (blocked.has(event.pubkey) || blocked.has(shownAuthor(event))) return false;
        const shown = event.kind === REPOST ? repostedEvent(event) : event;
        return !shown || !isProbablySpam(shown, trusted);
      }),
    [events, blocked, trusted],
  );
}

/**
 * Global is a firehose: keep new top-level posts, at most two per author on a page, and drop
 * machine-made junk (long text without a single space) and the same text posted by many accounts.
 */
function tidyGlobal(events: NostrEvent[]): NostrEvent[] {
  const perAuthor = new Map<string, number>();
  const texts = new Set<string>();
  return events.filter((event) => {
    if (isReply(event)) return false;
    if (event.kind === NOTE && event.content.length > 60 && !/\s/.test(event.content.trim())) return false;
    // The same text from several accounts is a bot network.
    const text = event.kind === NOTE ? event.content.trim().toLowerCase() : '';
    if (text.length > 20 && texts.has(text)) return false;
    if (text) texts.add(text);
    const count = perAuthor.get(event.pubkey) ?? 0;
    perAuthor.set(event.pubkey, count + 1);
    return count < 2;
  });
}

function pageParam(events: NostrEvent[]): number | undefined {
  return events.length === 0 ? undefined : Math.min(...events.map((event) => event.created_at)) - 1;
}

export type FeedMode = 'following' | 'global';

/** Home timeline: posts and reposts from people the user follows, or from everyone (top-level only). */
export function useFeed(mode: FeedMode) {
  const { nostr } = useNostr();
  const { user } = useCurrentUser();
  const follows = useFollows(user?.pubkey);
  const relays = useSocialRelays();
  const authors = useMemo(
    () => (mode === 'following' ? [...new Set([...(follows.data ?? []), ...(user ? [user.pubkey] : [])])] : undefined),
    [mode, follows.data, user],
  );

  const query = useInfiniteQuery({
    queryKey: ['social', 'feed', mode, user?.pubkey ?? '', authors?.length ?? 0, authors?.[0] ?? '', authors?.at(-1) ?? ''],
    enabled: mode === 'global' || follows.isFetched,
    initialPageParam: undefined as number | undefined,
    queryFn: async ({ pageParam: until, signal }): Promise<{ events: NostrEvent[]; next?: number }> => {
      // Global asks for more, since some are filtered out below.
      const base: NostrFilter = { kinds: [NOTE, REPOST], limit: authors ? PAGE_SIZE : PAGE_SIZE * 3, ...(until ? { until } : {}) };
      let filters: NostrFilter[] = [base];
      if (authors) {
        if (authors.length === 0) return { events: [], next: undefined };
        filters = [];
        for (let i = 0; i < authors.length; i += AUTHOR_CHUNK) filters.push({ ...base, authors: authors.slice(i, i + AUTHOR_CHUNK) });
      }
      const events = await queryRelays(nostr, authors ? relays : GLOBAL_RELAYS, filters, signal);
      const posts = newestFirst(events);
      // The next page starts below everything fetched, even posts filtered out of Global.
      const next = pageParam(posts);
      return { events: mode === 'global' ? tidyGlobal(posts) : posts.slice(0, PAGE_SIZE), next };
    },
    getNextPageParam: (last) => last.next,
    staleTime: 60 * 1000,
  });

  const events = useVisible(useMemo(() => query.data?.pages.flatMap((page) => page.events), [query.data]));
  return { ...query, events, followsCount: follows.data?.length ?? 0 };
}

/** One person's posts and reposts. */
export function useProfileFeed(pubkey: string) {
  const { nostr } = useNostr();
  const relays = useSocialRelays();
  const query = useInfiniteQuery({
    queryKey: ['social', 'profile-feed', pubkey],
    initialPageParam: undefined as number | undefined,
    queryFn: async ({ pageParam: until, signal }) => {
      const events = await queryRelays(nostr, relays, [{ kinds: [NOTE, REPOST], authors: [pubkey], limit: 30, ...(until ? { until } : {}) }], signal);
      return newestFirst(events);
    },
    getNextPageParam: (last) => pageParam(last),
    staleTime: 60 * 1000,
  });
  const events = useVisible(useMemo(() => query.data?.pages.flat(), [query.data]));
  return { ...query, events };
}

export type PostZap = NonNullable<ReturnType<typeof parseSocialZapReceipt>>;

interface PostInteractions {
  replies: number;
  reposts: number;
  likes: number;
  /** The user's own like (kind 7), so it can be undone. */
  myLike?: NostrEvent;
  reposted: boolean;
}

const EMPTY_INTERACTIONS: PostInteractions = { replies: 0, reposts: 0, likes: 0, reposted: false };

export interface PostStats extends PostInteractions {
  zaps: PostZap[];
}

/** Fetch by note ID in batches. Resolve the recipient only from the actual note being displayed. */
export function usePostStats(ids: string[], visible = true) {
  const { nostr } = useNostr();
  const { user } = useCurrentUser();
  const relays = useSocialRelays();
  const zapRelays = useZapRelays();
  const blocked = useBlockedSet();
  const { data: issuers } = useZapIssuers();
  const incoming = useZapActivity(user?.pubkey, issuers);
  const trusted = useTrusted();
  const key = [...new Set(ids)].sort();
  const interactions = useQuery({
    // Who counts as trusted changes which replies are counted.
    queryKey: ['social', 'stats', 'interactions', key, user?.pubkey, trusted.size, relays],
    enabled: key.length > 0,
    staleTime: 60 * 1000,
    queryFn: async ({ signal }) => {
      const events = await queryRelays(nostr, relays, [{ kinds: [NOTE, REPOST, REACTION], '#e': key, limit: Math.min(2000, key.length * 40) }], signal);
      const stats = new Map<string, PostInteractions>(key.map((id) => [id, { ...EMPTY_INTERACTIONS }]));
      for (const event of events) {
        if (event.kind === NOTE) {
          if (isProbablySpam(event, trusted)) continue;
          const parent = replyInfo(event).parentId;
          const entry = parent ? stats.get(parent) : undefined;
          if (entry) entry.replies++;
        } else if (event.kind === REPOST) {
          const entry = stats.get(repostedId(event) ?? '');
          if (entry) {
            entry.reposts++;
            if (event.pubkey === user?.pubkey) entry.reposted = true;
          }
        } else if (event.kind === REACTION) {
          const entry = stats.get(targetId(event) ?? '');
          if (entry && event.content.trim() !== '-') {
            entry.likes++;
            if (event.pubkey === user?.pubkey) entry.myLike = event;
          }
        }
      }
      return stats;
    },
  });
  const receipts = useQuery({
    queryKey: ['social', 'stats', 'receipts', key, zapRelays],
    enabled: key.length > 0 && visible,
    staleTime: 15_000,
    refetchInterval: visible ? 30_000 : false,
    queryFn: async ({ signal }) => {
      const until = Math.floor(Date.now() / 1000) + 60;
      const events = await queryRelays(nostr, zapRelays, [
        { kinds: [ZAP_RECEIPT], '#e': key, until, limit: Math.min(500, key.length * 30) },
      ], signal);
      return events.filter(event => event.kind === ZAP_RECEIPT && event.created_at <= until);
    },
  });

  const byNote = useMemo(() => {
    const grouped = new Map<string, NostrEvent[]>();
    // A history query started before settlement can finish after the live receipt arrives.
    // Keep the subscription's receipts visible independently of that snapshot.
    const live = incoming.data?.map(row => row.event) ?? [];
    for (const event of newestFirst([...live, ...(receipts.data ?? [])])) {
      const targets = event.tags.filter(([name]) => name === 'e');
      if (targets.length !== 1 || event.tags.filter(([name]) => name === 'p').length !== 1) continue;
      const id = targets[0][1];
      const group = grouped.get(id);
      if (group) group.push(event);
      else grouped.set(id, [event]);
    }
    return grouped;
  }, [receipts.data, incoming.data]);

  const counts = interactions.data;
  const viewer = user?.pubkey;
  const forPost = useMemo(() => (post: Pick<NostrEvent, 'id' | 'pubkey'>, externalIssuer?: string): PostStats => {
    const authorized = post.pubkey === viewer ? issuers ?? [] : externalIssuer ? [externalIssuer] : [];
    const candidates = [];
    for (const receipt of byNote.get(post.id) ?? []) {
      const zap = parseSocialZapReceipt(receipt, post.pubkey, authorized, blocked);
      if (zap?.targetId === post.id) candidates.push({ zap, at: receipt.created_at });
    }
    // Prefer an authorized provider's receipt if another signer reported the same request or hash.
    candidates.sort((a, b) => Number(b.zap.verified) - Number(a.zap.verified) || b.at - a.at);
    const hashes = new Set<string>();
    const requests = new Set<string>();
    const unique = candidates.filter(({ zap }) => {
      if (hashes.has(zap.paymentHash) || (!zap.verified && requests.has(zap.requestId))) return false;
      hashes.add(zap.paymentHash);
      requests.add(zap.requestId);
      return true;
    });
    return {
      ...(counts?.get(post.id) ?? EMPTY_INTERACTIONS),
      zaps: unique.sort((a, b) => b.at - a.at).map(({ zap }) => zap),
    };
  }, [counts, byNote, viewer, issuers, blocked]);

  const needsExternalIssuer = useMemo(() => (post: Pick<NostrEvent, 'id' | 'pubkey'>) =>
    post.pubkey !== viewer && !blocked.has(post.pubkey) && (byNote.get(post.id) ?? []).some(receipt =>
      receipt.tags.some(([name, value]) => name === 'p' && value === post.pubkey) &&
      receipt.tags.some(([name, value]) => name === 'bolt11' && !!value) &&
      receipt.tags.some(([name, value]) => name === 'description' && !!value) && verifyEvent(receipt)),
  [byNote, viewer, blocked]);
  return { forPost, needsExternalIssuer };
}

/** One post by id (thread pages, reposts that only point at the post, quotes). */
export function useNote(id: string | undefined, hints: string[] = []) {
  const { nostr } = useNostr();
  const relays = useSocialRelays();
  return useQuery({
    queryKey: ['social', 'event', id ?? ''],
    enabled: !!id,
    staleTime: Infinity,
    queryFn: async ({ signal }) => {
      if (!id) return null;
      const events = await queryRelays(nostr, uniqueRelays([...hints, ...relays]), [{ ids: [id], limit: 1 }], signal);
      return events.find((event) => event.id === id) ?? null;
    },
  });
}

/** Direct replies to a post, oldest first. */
export function useReplies(id: string | undefined) {
  const { nostr } = useNostr();
  const relays = useSocialRelays();
  const query = useQuery({
    queryKey: ['social', 'replies', id ?? ''],
    enabled: !!id,
    staleTime: 30 * 1000,
    queryFn: async ({ signal }) => {
      if (!id) return [];
      const events = await queryRelays(nostr, relays, [{ kinds: [NOTE], '#e': [id], limit: 300 }], signal);
      return newestFirst(events)
        .filter((event) => replyInfo(event).parentId === id)
        .reverse();
    },
  });
  const events = useVisible(query.data);
  return { ...query, events };
}

export type NotificationType = 'reply' | 'mention' | 'repost' | 'like' | 'zap';

export interface SocialNotification {
  event: NostrEvent;
  type: NotificationType;
  /** Who did it (for zaps, the sender inside the receipt). */
  actor: string;
  /** The user's post it is about. */
  targetId?: string;
  sats?: number;
  comment?: string;
  anonymous?: boolean;
  paymentHash?: string;
  requestId?: string;
  verified?: boolean;
}

export function zapActivityKey(owner: string | undefined, issuers: readonly string[] | undefined) {
  return ['social', 'received-zaps', owner ?? '', issuers ?? []] as const;
}

function useZapActivity(owner: string | undefined, issuers: readonly string[] | undefined) {
  return useQuery<SocialNotification[]>({ queryKey: zapActivityKey(owner, issuers), queryFn: skipToken });
}

/** Replies, mentions, reposts, likes and zaps for the user. */
export function useSocialNotifications() {
  const { nostr } = useNostr();
  const { user } = useCurrentUser();
  const relays = useSocialRelays();
  const blocked = useBlockedSet();
  const trusted = useTrusted();
  const { data: issuers } = useZapIssuers();
  // The account-wide receipt subscription supplies both history and live updates.
  const zaps = useZapActivity(user?.pubkey, issuers);
  // Anonymous rows omit the request author's key. Reapply later blocks to the signed request.
  const visibleZaps = useMemo(() => (zaps.data ?? []).filter(item =>
    !item.anonymous || !blocked.size || (user && parseSocialZapReceipt(item.event, user.pubkey, issuers ?? [], blocked))),
  [zaps.data, blocked, user, issuers]);
  const query = useQuery({
    queryKey: ['social', 'notifications', user?.pubkey ?? ''],
    enabled: !!user,
    staleTime: 30 * 1000,
    refetchInterval: 60 * 1000,
    queryFn: async ({ signal }) => {
      if (!user) return [];
      const events = await queryRelays(nostr, relays, [{ kinds: [NOTE, REPOST, REACTION], '#p': [user.pubkey], limit: 150 }], signal);
      const items: SocialNotification[] = [];
      for (const event of newestFirst(events)) {
        if (event.pubkey === user.pubkey) continue;
        if (event.kind === REPOST) items.push({ event, type: 'repost', actor: event.pubkey, targetId: repostedId(event) });
        else if (event.kind === REACTION) {
          if (event.content.trim() !== '-') items.push({ event, type: 'like', actor: event.pubkey, targetId: targetId(event) });
        } else items.push({ event, type: isReply(event) ? 'reply' : 'mention', actor: event.pubkey, targetId: replyInfo(event).parentId });
      }
      return items;
    },
  });
  const items = useMemo(
    () => [...(query.data ?? []), ...visibleZaps]
      .filter((item) => !blocked.has(item.actor) && !(item.event.kind === NOTE && isProbablySpam(item.event, trusted)))
      .sort((a, b) => b.event.created_at - a.event.created_at),
    [query.data, visibleZaps, blocked, trusted],
  );
  const loadingZaps = !!user && zaps.isPending;
  return { ...query, items, isLoading: query.isLoading || loadingZaps };
}

/** Post, reply, like, repost, quote and delete. */
export function useSocialActions() {
  const { user } = useCurrentUser();
  const { mutateAsync: publish } = useNostrPublish();
  const queryClient = useQueryClient();

  const refresh = (what: 'feed' | 'stats' | 'replies') => void queryClient.invalidateQueries({ queryKey: ['social', what] });

  return {
    async post(content: string, extraTags: string[][] = []) {
      const event = await publish({ kind: NOTE, content, tags: [...contentTags(content), ...extraTags] });
      refresh('feed');
      void queryClient.invalidateQueries({ queryKey: ['social', 'profile-feed'] });
      return event;
    },
    async reply(parent: NostrEvent, content: string, extraTags: string[][] = []) {
      if (!user) throw new Error('You need to be logged in.');
      const tags = [...replyTags(parent, user.pubkey), ...contentTags(content).filter(([name, value]) => !(name === 'p' && value === parent.pubkey)), ...extraTags];
      const event = await publish({ kind: NOTE, content, tags });
      refresh('replies');
      refresh('stats');
      return event;
    },
    async like(target: NostrEvent) {
      await publish({ kind: REACTION, content: '+', tags: [['e', target.id], ['p', target.pubkey], ['k', String(target.kind)]] });
      refresh('stats');
    },
    async unlike(reaction: NostrEvent) {
      await publish({ kind: 5, content: '', tags: [['e', reaction.id], ['k', String(REACTION)]] });
      refresh('stats');
    },
    async repost(target: NostrEvent) {
      await publish({ kind: REPOST, content: JSON.stringify(target), tags: [['e', target.id, ''], ['p', target.pubkey], ['k', String(target.kind)]] });
      refresh('stats');
      refresh('feed');
    },
    async quote(target: NostrEvent, content: string, reference: string, extraTags: string[][] = []) {
      // NIP-18 quote: the reference sits in the text and in a `q` tag.
      const event = await publish({
        kind: NOTE,
        content: `${content.trim()}\n\nnostr:${reference}`,
        tags: [...contentTags(content), ['q', target.id, '', target.pubkey], ['p', target.pubkey], ...extraTags],
      });
      refresh('feed');
      refresh('stats');
      return event;
    },
    async remove(target: NostrEvent) {
      await publish({ kind: 5, content: '', tags: [['e', target.id], ['k', String(target.kind)]] });
      queryClient.setQueriesData<{ pages: { events: NostrEvent[]; next?: number }[]; pageParams: unknown[] }>({ queryKey: ['social', 'feed'] }, (data) =>
        data ? { ...data, pages: data.pages.map((page) => ({ ...page, events: page.events.filter((event) => event.id !== target.id) })) } : data,
      );
      queryClient.setQueriesData<{ pages: NostrEvent[][]; pageParams: unknown[] }>({ queryKey: ['social', 'profile-feed'] }, (data) =>
        data ? { ...data, pages: data.pages.map((page) => page.filter((event) => event.id !== target.id)) } : data,
      );
      refresh('replies');
    },
  };
}
