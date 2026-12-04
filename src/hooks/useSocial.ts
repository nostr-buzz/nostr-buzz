import { t } from '@/lib/i18n';
import type { NostrEvent, NostrFilter } from '@nostrify/nostrify';
import { useNostr } from '@nostrify/react';
import { skipToken, useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { verifyEvent } from 'nostr-tools/pure';
import { useMemo, useState } from 'react';

import { useAppContext } from '@/hooks/useAppContext';
import { useChatSettings } from '@/hooks/useChatSettings';
import { useBlockedSet } from '@/hooks/useBlockList';
import { acceptSocialEvent, useLiveSocialEvents, useUndeleted } from '@/hooks/useLiveSocialEvents';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useFollows } from '@/hooks/useFollows';
import { useNostrPublish } from '@/hooks/useNostrPublish';
import { useZapIssuers } from '@/hooks/useZapIssuers';
import { uniqueRelays } from '@/lib/dm/relays';
import { ARTICLE_KIND, articleRelayHints } from '@/lib/social/articles';
import { rememberDeleted } from '@/lib/social/localDeletions';
import { newFollowers, noteFollowers, readFollowerRecord, writeFollowerRecord } from '@/lib/social/newFollowers';
import { queryRelays } from '@/lib/social/queryRelays';
import { signInteraction } from '@/lib/social/signInteraction';
import { parseSocialZapReceipt } from '@/lib/social/zapNotification';
import {
  articleNotificationPath,
  articleRepost,
  COMMENT,
  contentTags,
  contentWarning,
  GENERIC_REPOST,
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

export function useSocialRelays(includeWrite = false): string[] {
  const { config } = useAppContext();
  return useMemo(
    () => uniqueRelays([...config.relayMetadata.relays.filter((relay) => relay.read || (includeWrite && relay.write)).map((relay) => relay.url), ...SOCIAL_RELAYS]),
    [config.relayMetadata, includeWrite],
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

/** The user and everyone they follow: their posts are never treated as spam. */
function useTrusted(): ReadonlySet<string> {
  const { user } = useCurrentUser();
  const follows = useFollows(user?.pubkey);
  return useMemo(() => new Set([...(follows.data ?? []), ...(user ? [user.pubkey] : [])]), [follows.data, user]);
}

/** Without blocked people and probable spam. */
export function useVisible(events: NostrEvent[] | undefined): NostrEvent[] {
  const blocked = useBlockedSet();
  const trusted = useTrusted();
  return useMemo(
    () =>
      (events ?? []).filter((event) => {
        if (blocked.has(event.pubkey)) return false;
        if (event.kind === GENERIC_REPOST) {
          const target = articleRepost(event);
          return !!target && !blocked.has(target.pubkey) && (!target.embedded || !isProbablySpam(target.embedded.event, trusted));
        }
        const shown = event.kind === REPOST ? repostedEvent(event) : event;
        return !shown || (!blocked.has(shown.pubkey) && !isProbablySpam(shown, trusted));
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

/** Leave the note filter intact. Generic reposts have their own indexed kind filter. */
export function feedFilters(window: Pick<NostrFilter, 'since' | 'until' | 'limit'> & { '#t'?: string[] }, authors?: string[], repostsOnly = false): NostrFilter[] {
  const scopes: NostrFilter[] = [];
  if (!authors) scopes.push(window);
  else for (let i = 0; i < authors.length; i += AUTHOR_CHUNK) scopes.push({ ...window, authors: authors.slice(i, i + AUTHOR_CHUNK) });
  return scopes.flatMap(scope => [
    { ...scope, kinds: repostsOnly ? [REPOST] : [NOTE, REPOST] },
    { ...scope, kinds: [GENERIC_REPOST], '#k': [String(ARTICLE_KIND)] },
  ]);
}

/** Home timeline: posts and reposts from people the user follows, or from everyone (top-level only). */
export function useFeed(mode: FeedMode) {
  const { nostr } = useNostr();
  const { user } = useCurrentUser();
  const follows = useFollows(user?.pubkey);
  const relays = useSocialRelays(mode === 'following');
  const authors = useMemo(
    () => (mode === 'following' ? [...new Set([...(follows.data ?? []), ...(user ? [user.pubkey] : [])])] : undefined),
    [mode, follows.data, user],
  );

  const query = useInfiniteQuery({
    queryKey: ['social', 'feed', mode, user?.pubkey ?? '', authors, mode === 'global' ? GLOBAL_RELAYS : relays],
    enabled: mode === 'global' || follows.isFetched,
    initialPageParam: undefined as number | undefined,
    queryFn: async ({ pageParam: until, signal }): Promise<{ events: NostrEvent[]; next?: number }> => {
      // Global asks for more, since some are filtered out below.
      const filters = feedFilters({ limit: authors ? PAGE_SIZE : PAGE_SIZE * 3, until }, authors);
      if (!filters.length) return { events: [], next: undefined };
      const events = await queryRelays(nostr, authors ? relays : GLOBAL_RELAYS, filters, signal);
      const posts = newestFirst(events);
      // Page below the window actually consumed, including posts hidden by Global's filters.
      const window = mode === 'global' ? posts : posts.slice(0, PAGE_SIZE);
      return { events: mode === 'global' ? tidyGlobal(window) : window, next: pageParam(window) };
    },
    getNextPageParam: (last) => last.next,
    staleTime: 60 * 1000,
  });

  const [since] = useState(() => Math.floor(Date.now() / 1000) - 60);
  const liveRelays = authors ? relays : GLOBAL_RELAYS;
  const filters = !authors || follows.isFetched ? feedFilters({ since, limit: PAGE_SIZE }, authors) : [];
  const live = useLiveSocialEvents(liveRelays, filters, PAGE_SIZE * 5);
  const merged = useMemo(() => {
    const pages = query.data?.pages ?? [];
    const head = newestFirst([...live.events, ...(pages[0]?.events ?? [])]);
    return newestFirst([...(mode === 'global' ? tidyGlobal(head) : head), ...pages.slice(1).flatMap(page => page.events)]);
  }, [live.events, query.data, mode]);
  const events = useVisible(useUndeleted(merged, liveRelays));
  return { ...query, events, followsCount: follows.data?.length ?? 0 };
}

/** One person's posts and reposts. */
export function useProfileFeed(pubkey: string, repostsOnly = false) {
  const { nostr } = useNostr();
  const { user } = useCurrentUser();
  const relays = useSocialRelays(pubkey === user?.pubkey);
  const query = useInfiniteQuery({
    queryKey: ['social', 'profile-feed', pubkey, repostsOnly, relays],
    initialPageParam: undefined as number | undefined,
    queryFn: async ({ pageParam: until, signal }) => {
      const events = await queryRelays(nostr, relays, feedFilters({ limit: 30, until }, [pubkey], repostsOnly), signal);
      return newestFirst(events).slice(0, 30);
    },
    getNextPageParam: (last) => pageParam(last),
    staleTime: 60 * 1000,
  });
  const [since] = useState(() => Math.floor(Date.now() / 1000) - 60);
  const live = useLiveSocialEvents(relays, feedFilters({ since, limit: 40 }, [pubkey], repostsOnly), 200);
  const merged = useMemo(() => newestFirst([...live.events, ...(query.data?.pages.flat() ?? [])]), [live.events, query.data]);
  const events = useVisible(useUndeleted(merged, relays));
  return { ...query, events };
}

export type PostZap = NonNullable<ReturnType<typeof parseSocialZapReceipt>>;

interface PostInteractions {
  reactions: NostrEvent[];
  replies: number;
  reposts: number;
  lastRepostAt?: number;
  likes: number;
  incomingLikeIds: string[];
  /** The user's own like (kind 7), so it can be undone. */
  myLike?: NostrEvent;
  myReposts: NostrEvent[];
}

const EMPTY_INTERACTIONS: PostInteractions = { reactions: [], replies: 0, reposts: 0, likes: 0, incomingLikeIds: [], myReposts: [] };

export interface PostStats extends PostInteractions {
  zaps: PostZap[];
}

/** Fetch by note ID in batches. Resolve the recipient only from the actual note being displayed. */
export function usePostStats(ids: string[], visible = true, hints: string[] = []) {
  const { user } = useCurrentUser();
  const relays = uniqueRelays([...hints, ...useSocialRelays()]);
  const zapRelays = uniqueRelays([...hints, ...useZapRelays()]);
  const blocked = useBlockedSet();
  const { data: issuers } = useZapIssuers();
  const incoming = useZapActivity(user?.pubkey, issuers);
  const trusted = useTrusted();
  const key = [...new Set(ids)].sort();
  const active = visible && key.length > 0;
  const limit = Math.min(2000, Math.max(300, key.length * 40));
  const activity = useLiveSocialEvents(relays, active ? [{ kinds: [NOTE, REPOST, REACTION], '#e': key, limit }] : [], limit * relays.length);
  const events = useUndeleted(activity.events, relays, active);
  const counts = useMemo(() => {
    const stats = new Map<string, PostInteractions>();
    for (const event of events) {
      if (blocked.has(event.pubkey)) continue;
      const id = event.kind === NOTE ? replyInfo(event).parentId : event.kind === REPOST ? repostedId(event) : targetId(event);
      if (!id || (event.kind === NOTE && isProbablySpam(event, trusted)) || (event.kind === REACTION && event.content.trim() === '-')) continue;
      const entry = stats.get(id) ?? { ...EMPTY_INTERACTIONS, reactions: [], incomingLikeIds: [], myReposts: [] };
      if (event.kind === NOTE) entry.replies++;
      if (event.kind === REPOST) {
        entry.reposts++;
        if (event.pubkey === user?.pubkey) entry.myReposts.push(event);
      }
      if (event.kind === REACTION) {
        if (['', '+'].includes(event.content.trim())) {
          entry.likes++;
          if (event.pubkey === user?.pubkey) entry.myLike ??= event;
          else if (user) entry.incomingLikeIds.push(event.id);
        } else entry.reactions.push(event);
      }
      stats.set(id, entry);
    }
    return stats;
  }, [events, trusted, blocked, user]);
  const lastRepost = useMemo(() => {
    const latest = new Map<string, number>();
    for (const event of activity.events) {
      if (event.kind !== REPOST || event.pubkey !== user?.pubkey) continue;
      const id = repostedId(event);
      if (id && !latest.has(id)) latest.set(id, event.created_at);
    }
    return latest;
  }, [activity.events, user?.pubkey]);
  const receipts = useLiveSocialEvents(zapRelays, active ? [
    { kinds: [ZAP_RECEIPT], '#e': key, limit: Math.min(500, key.length * 30) },
  ] : [], 2000);

  const byNote = useMemo(() => {
    const grouped = new Map<string, NostrEvent[]>();
    // A history query started before settlement can finish after the live receipt arrives.
    // Keep the subscription's receipts visible independently of that snapshot.
    const live = incoming.data?.map(row => row.event) ?? [];
    for (const event of newestFirst([...live, ...receipts.events])) {
      const targets = event.tags.filter(([name]) => name === 'e');
      if (targets.length !== 1 || event.tags.filter(([name]) => name === 'p').length !== 1) continue;
      const id = targets[0][1];
      const group = grouped.get(id);
      if (group) group.push(event);
      else grouped.set(id, [event]);
    }
    return grouped;
  }, [receipts.events, incoming.data]);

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
    const interactions = counts.get(post.id) ?? EMPTY_INTERACTIONS;
    return {
      ...interactions,
      incomingLikeIds: post.pubkey === viewer ? interactions.incomingLikeIds : EMPTY_INTERACTIONS.incomingLikeIds,
      lastRepostAt: lastRepost.get(post.id),
      zaps: unique.sort((a, b) => b.at - a.at).map(({ zap }) => zap),
    };
  }, [counts, byNote, viewer, issuers, blocked, lastRepost]);

  const needsExternalIssuer = useMemo(() => (post: Pick<NostrEvent, 'id' | 'pubkey'>) =>
    post.pubkey !== viewer && !blocked.has(post.pubkey) && (byNote.get(post.id) ?? []).some(receipt =>
      receipt.tags.some(([name, value]) => name === 'p' && value === post.pubkey) &&
      receipt.tags.some(([name, value]) => name === 'bolt11' && !!value) &&
      receipt.tags.some(([name, value]) => name === 'description' && !!value) && verifyEvent(receipt)),
  [byNote, viewer, blocked]);
  return { forPost, needsExternalIssuer };
}

export const noteQueryKey = (id: string | undefined, sources: string[]) => ['social', 'event', id ?? '', sources] as const;

/** One post by id (thread pages, reposts that only point at the post, quotes). */
export function useNote(id: string | undefined, hints: string[] = []) {
  const { nostr } = useNostr();
  const relays = useSocialRelays();
  const sources = uniqueRelays([...articleRelayHints(hints), ...relays]);
  const query = useQuery<NostrEvent | null>({
    queryKey: noteQueryKey(id, sources),
    enabled: !!id,
    // A post never changes once found. "Not found" may only mean slow relays or no network,
    // so that answer is checked again the next time the post is shown.
    staleTime: (query) => (query.state.data ? Infinity : 0),
    queryFn: async ({ signal }) => {
      if (!id) return null;
      const events = await queryRelays(nostr, sources, [{ ids: [id], limit: 1 }], signal);
      return events.find((event) => event.id === id) ?? null;
    },
  });
  const row = useMemo(() => query.data ? [query.data] : [], [query.data]);
  const remaining = useUndeleted(row, sources);
  return { ...query, data: query.data && !remaining.length ? null : query.data };
}

/** Direct replies to a post, oldest first. */
export function useReplies(id: string | undefined, hints: string[] = []) {
  const relays = uniqueRelays([...hints, ...useSocialRelays()]);
  const live = useLiveSocialEvents(relays, id ? [{ kinds: [NOTE], '#e': [id], limit: 300 }] : [], 2000);
  const direct = useMemo(() => live.events.filter(event => replyInfo(event).parentId === id).reverse(), [id, live.events]);
  const events = useVisible(useUndeleted(direct, relays));
  return { isLoading: live.isLoading, events };
}

export type NotificationType = 'reply' | 'mention' | 'repost' | 'like' | 'zap' | 'follow';

export interface SocialNotification {
  event: NostrEvent;
  type: NotificationType;
  /** Who did it (for zaps, the sender inside the receipt). */
  actor: string;
  /** The user's post it is about. */
  targetId?: string;
  /** Stable NIP-19 destination for an engagement on an addressable article. */
  articlePath?: string;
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

/** The first look at who follows: enough lists to know the existing followers. Later looks ask only for newer lists. */
const FOLLOWER_BASELINE = 200;

/** People who started following since this device began keeping track. */
function useNewFollowers(owner: string | undefined, relays: string[]) {
  const { nostr } = useNostr();
  return useQuery<SocialNotification[]>({
    queryKey: ['social', 'new-followers', owner ?? '', relays],
    enabled: !!owner && relays.length > 0,
    queryFn: async ({ signal }) => {
      if (!owner) return [];
      const record = readFollowerRecord(owner);
      const lists = await queryRelays(nostr, relays, [record
        // A few minutes of overlap: relays do not agree on the time to the second.
        ? { kinds: [3], '#p': [owner], since: Math.max(0, record.checked - 300), limit: 100 }
        : { kinds: [3], '#p': [owner], limit: FOLLOWER_BASELINE }], signal);
      const following = lists.filter(list => list.kind === 3 && list.tags.some(([name, value]) => name === 'p' && value === owner));
      // Nothing came back on the first look (relays unreachable): try again later instead of
      // recording an empty baseline that would make every follower look new.
      if (!record && following.length === 0) return [];
      const next = noteFollowers(record, owner, following, Math.floor(Date.now() / 1000));
      writeFollowerRecord(owner, next);
      return newFollowers(next).slice(0, 100).map(({ pubkey, at, id }) => ({
        // The contact list itself is not kept: a row needs only who, when and a stable key.
        event: { id, pubkey, kind: 3, created_at: at, tags: [], content: '', sig: '' },
        type: 'follow' as const,
        actor: pubkey,
      }));
    },
    staleTime: 60_000,
    refetchInterval: 5 * 60_000,
  });
}

/** Replies, mentions, reposts, likes, follows and zaps for the user. */
export function useSocialNotifications() {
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
  const owner = user?.pubkey;
  const live = useLiveSocialEvents(relays, owner ? [
    { kinds: [NOTE, REPOST, REACTION], '#p': [owner], limit: 150 },
    { kinds: [GENERIC_REPOST], '#k': [String(ARTICLE_KIND)], '#p': [owner], limit: 150 },
    { kinds: [COMMENT], '#p': [owner], limit: 150 },
    { kinds: [COMMENT], '#P': [owner], '#K': [String(ARTICLE_KIND)], limit: 150 },
  ] : [], 500);
  const activity = useUndeleted(live.events, relays);
  const followers = useNewFollowers(owner, relays);
  const { settings } = useChatSettings();
  const followsOnly = settings.mentionsFromFollowsOnly;
  const notifications = useMemo(() => {
    const items: SocialNotification[] = [];
    for (const event of activity) {
      if (!owner || event.pubkey === owner) continue;
      const articlePath = articleNotificationPath(event, owner);
      if (event.kind === COMMENT) {
        if (articlePath) items.push({ event, type: 'reply', actor: event.pubkey, articlePath, comment: contentWarning(event) ? undefined : event.content });
      } else if (event.kind === GENERIC_REPOST) {
        if (articlePath) items.push({ event, type: 'repost', actor: event.pubkey, articlePath, targetId: repostedId(event) });
      } else if (event.kind === REPOST) items.push({ event, type: 'repost', actor: event.pubkey, targetId: repostedId(event) });
      else if (event.kind === REACTION) {
        const kind = event.tags.find(([key]) => key === 'k')?.[1];
        if (!articlePath && (!kind || kind === String(ARTICLE_KIND)) && event.tags.some(([key, value]) => key === 'a' && value?.startsWith(`${ARTICLE_KIND}:`))) continue;
        if (event.content.trim() !== '-') items.push({ event, type: 'like', actor: event.pubkey, targetId: targetId(event), articlePath });
      } else items.push({ event, type: isReply(event) ? 'reply' : 'mention', actor: event.pubkey, targetId: replyInfo(event).parentId });
    }
    return items;
  }, [activity, owner]);
  const items = useMemo(
    () => [...notifications, ...(followers.data ?? []), ...visibleZaps]
      .filter((item) => !blocked.has(item.actor) && !([NOTE, COMMENT].includes(item.event.kind) && isProbablySpam(item.event, trusted)))
      // The same choice as for push alerts: mentions and replies only from people the user follows.
      .filter((item) => !followsOnly || (item.type !== 'mention' && item.type !== 'reply') || trusted.has(item.actor))
      .sort((a, b) => b.event.created_at - a.event.created_at),
    [notifications, followers.data, visibleZaps, blocked, trusted, followsOnly],
  );
  const loadingZaps = !!user && zaps.isPending;
  return { items, isLoading: live.isLoading || loadingZaps };
}

/** Post, reply, like, repost, quote and delete. */
export function useSocialActions() {
  const { user } = useCurrentUser();
  const { nostr } = useNostr();
  const { config } = useAppContext();
  const { mutateAsync } = useNostrPublish();
  const publish = async (template: Parameters<typeof mutateAsync>[0]) => {
    const event = await mutateAsync(template);
    if (verifyEvent(event)) acceptSocialEvent(nostr, event);
    return event;
  };
  const queryClient = useQueryClient();

  const refreshFeed = () => void queryClient.invalidateQueries({ queryKey: ['social', 'feed'] });

  async function react(target: NostrEvent, content: string, tags: string[][]) {
    await publish({ kind: REACTION, content, tags: [['e', target.id], ['p', target.pubkey], ['k', String(target.kind)], ...tags] });
  }

  async function removeReactions(events: NostrEvent[]) {
    const ids = events.filter(event => event.kind === REACTION && event.pubkey === user?.pubkey).map(event => ['e', event.id]);
    if (ids.length) await publish({ kind: 5, content: '', tags: [...ids, ['k', String(REACTION)]] });
  }

  return {
    async post(content: string, extraTags: string[][] = []) {
      const event = await publish({ kind: NOTE, content, tags: [...contentTags(content), ...extraTags] });
      refreshFeed();
      void queryClient.invalidateQueries({ queryKey: ['social', 'profile-feed'] });
      return event;
    },
    async reply(parent: NostrEvent, content: string, extraTags: string[][] = []) {
      if (!user) throw new Error(t('You need to be logged in.'));
      const tags = [...replyTags(parent, user.pubkey), ...contentTags(content).filter(([name, value]) => !(name === 'p' && value === parent.pubkey)), ...extraTags];
      const event = await publish({ kind: NOTE, content, tags });
      return event;
    },
    react,
    like: (target: NostrEvent) => react(target, '+', []),
    removeReactions,
    unlike: (reaction: NostrEvent) => removeReactions([reaction]),
    async repost(target: NostrEvent, lastRepostAt = 0) {
      const hint = articleRelayHints(config.relayMetadata.relays.filter(r => r.write).map(r => r.url))[0] ?? SOCIAL_RELAYS[0];
      const protectedNote = target.tags.some(([key]) => key === '-');
      await publish({ kind: REPOST, created_at: Math.max(Math.floor(Date.now() / 1000), lastRepostAt + 1), content: protectedNote ? '' : JSON.stringify(target), tags: [['e', target.id, hint], ['p', target.pubkey], ['k', String(target.kind)]] });
      refreshFeed();
    },
    async quote(target: NostrEvent, content: string, reference: string, extraTags: string[][] = []) {
      // NIP-18 quote: the reference sits in the text and in a `q` tag.
      const event = await publish({
        kind: NOTE,
        content: `${content.trim()}\n\nnostr:${reference}`,
        tags: [...contentTags(content), ['q', target.id, '', target.pubkey], ['p', target.pubkey], ...extraTags],
      });
      refreshFeed();
      return event;
    },
    async remove(targets: readonly NostrEvent[], hints: string[] = []) {
      if (!user || !targets.length || targets.some(e => e.pubkey !== user.pubkey || ![NOTE, REPOST, GENERIC_REPOST].includes(e.kind))) {
        throw new Error(t('You can only delete your own posts and reposts.'));
      }
      const tags = [...new Set(targets.map(e => e.id))].map(id => ['e', id]);
      for (const kind of new Set(targets.map(e => e.kind))) tags.push(['k', String(kind)]);
      const deletion = await signInteraction(user, { kind: 5, created_at: Math.floor(Date.now() / 1000), content: '', tags });
      // A cached copy may have come from a read-only feed relay outside the current outbox.
      const configured = config.relayMetadata.relays.filter(r => r.read || r.write).map(r => r.url);
      const destinations = uniqueRelays([...configured, ...articleRelayHints(hints), ...SOCIAL_RELAYS, ...GLOBAL_RELAYS]);
      const signal = AbortSignal.timeout(6000);
      await Promise.any(destinations.map(url => nostr.relay(url).event(deletion, { signal })));
      rememberDeleted(targets);
      acceptSocialEvent(nostr, deletion);
    },
  };
}
