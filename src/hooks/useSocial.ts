import { t } from '@/lib/i18n';
import type { NostrEvent, NostrFilter } from '@nostrify/nostrify';
import { useNostr } from '@nostrify/react';
import { skipToken, useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { matchFilters } from 'nostr-tools/filter';
import { verifyEvent } from 'nostr-tools/pure';
import { useEffect, useMemo, useState } from 'react';

import { useAppContext } from '@/hooks/useAppContext';
import { useChatSettings } from '@/hooks/useChatSettings';
import { useBlockedSet, useMuteMatcher, useMutedThreads } from '@/hooks/useBlockList';
import { acceptSocialEvent, useLiveSocialEvents, useSteadySnapshot, useUndeleted } from '@/hooks/useLiveSocialEvents';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useReportedPosts } from '@/hooks/useCovers';
import { useFollows } from '@/hooks/useFollows';
import { dmRelayInfoQueryOptions, useDiscoveryRelays } from '@/hooks/useDMRelays';
import { useNostrPublish } from '@/hooks/useNostrPublish';
import { useOutsiders } from '@/hooks/useWebOfTrust';
import { useZapIssuers } from '@/hooks/useZapIssuers';
import { uniqueRelays } from '@/lib/dm/relays';
import { type ExternalSubject, subjectTags } from '@/lib/social/about';
import { ARTICLE_KIND, articleRelayHints, latestArticles } from '@/lib/social/articles';
import { type Community, communityPostTags, communityReplyTags, postCommunity } from '@/lib/social/communities';
import { THEME_DEFINITION } from '@/lib/social/themes';
import { FEED_PARTS, hiddenKinds, readHidden } from '@/lib/social/feedFilter';
import { loadStoredFeed, saveStoredFeed, storedTail } from '@/lib/social/feedStore';
import { rememberDeleted } from '@/lib/social/localDeletions';
import { newFollowers, noteFollowers, readFollowerRecord, writeFollowerRecord } from '@/lib/social/newFollowers';
import { EMOJI_PACK_KIND, SOCIAL_REPOST_KINDS, notificationTarget, revisionAddress, verifiedSocialEvent, type NotificationTarget } from '@/lib/social/notificationTarget';
import { addressOf, isLibraryKind, MUSIC_TRACK, PLAYLIST, TORRENT, TORRENT_COMMENT } from '@/lib/social/library';
import { LETTER } from '@/lib/social/letters';
import { PICTURE, SHORT_VIDEO, VIDEO } from '@/lib/social/media';
import { queryRelays } from '@/lib/social/queryRelays';
import { signInteraction } from '@/lib/social/signInteraction';
import { withClientTag } from '@/lib/clientTag';
import { POLL } from '@/lib/social/polls';
import { newGoalTags, ZAP_GOAL } from '@/lib/social/goals';
import { commentTags, FILE, isProtected, THREAD, VOICE, VOICE_REPLY } from '@/lib/social/postKinds';
import { parseReport, REPORT_KIND } from '@/lib/social/reports';
import { parseSocialZapReceipt } from '@/lib/social/zapNotification';
import {
  engagementTarget,
  genericRepost,
  COMMENT,
  contentTags,
  contentWarning,
  GENERIC_REPOST,
  GENERIC_REPOST_KINDS,
  isProbablySpam,
  isReply,
  latestFeedPacks,
  NOTE,
  PUBLIC_MESSAGE,
  REACTION,
  replyInfo,
  replyTags,
  REPOST,
  repostedEvent,
  repostedId,
  targetId,
  wallAddress,
  wallTags,
  ZAP_RECEIPT,
} from '@/lib/social/notes';

/** Big public relays that carry most people's posts, on top of the user's own read relays. */
const SOCIAL_RELAYS = ['wss://relay.primal.net/', 'wss://relay.damus.io/', 'wss://nos.lol/'];
/**
 * Global reads only relays that keep spam out (measured: open relays were ~75% scam posts).
 * Following uses the wider set, since it only shows people the user chose.
 */
export const GLOBAL_RELAYS = ['wss://nostr.wine/', 'wss://relay.ditto.pub/'];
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
    .filter(event => event.kind !== EMOJI_PACK_KIND || verifiedSocialEvent(event))
    .filter((event) => (seen.has(event.id) ? false : (seen.add(event.id), true)))
    .sort((a, b) => b.created_at - a.created_at);
}

/** The user and everyone they follow: their posts are never treated as spam. */
function useTrusted(): ReadonlySet<string> {
  const { user } = useCurrentUser();
  const follows = useFollows(user?.pubkey);
  return useMemo(() => new Set([...(follows.data ?? []), ...(user ? [user.pubkey] : [])]), [follows.data, user]);
}

/** Without blocked people, muted words and hashtags (except in the user's own posts), and probable spam. */
export function useVisible(events: NostrEvent[] | undefined): NostrEvent[] {
  const blocked = useBlockedSet();
  const trusted = useTrusted();
  const muted = useMuteMatcher();
  const me = useCurrentUser().user?.pubkey;
  const reported = useReportedPosts();
  return useMemo(() => {
    const hidden = (event: NostrEvent) => reported.has(event.id) || isProbablySpam(event, trusted) || (!!muted && event.pubkey !== me && muted(event));
    return (events ?? []).filter((event) => {
      if (blocked.has(event.pubkey)) return false;
      if (event.kind === GENERIC_REPOST) {
        const target = genericRepost(event);
        return !!target && !blocked.has(target.pubkey) && (!target.embedded || !hidden(target.embedded.event));
      }
      const shown = event.kind === REPOST ? repostedEvent(event) : event;
      return !shown || (!blocked.has(shown.pubkey) && !hidden(shown));
    });
  }, [events, blocked, trusted, muted, me, reported]);
}

/**
 * Global is a firehose: keep new top-level posts, at most two per author on a page, and drop
 * machine-made junk (long text without a single space) and the same text posted by many accounts.
 */
function tidyGlobal(events: NostrEvent[]): NostrEvent[] {
  const perAuthor = new Map<string, number>();
  const texts = new Set<string>();
  // Counted from the oldest, so a newer post over the quota is the one left out: a post
  // already on screen never disappears because its author posted again.
  const kept = new Set([...events].sort((a, b) => a.created_at - b.created_at || a.id.localeCompare(b.id)).filter((event) => {
    if (isReply(event)) return false;
    if (event.kind === NOTE && event.content.length > 60 && !/\s/.test(event.content.trim())) return false;
    // The same text from several accounts is a bot network.
    const text = event.kind === NOTE ? event.content.trim().toLowerCase() : '';
    if (text.length > 20 && texts.has(text)) return false;
    if (text) texts.add(text);
    const count = perAuthor.get(event.pubkey) ?? 0;
    perAuthor.set(event.pubkey, count + 1);
    return count < 2;
  }));
  return events.filter(event => kept.has(event));
}

function pageParam(events: NostrEvent[]): number | undefined {
  return events.length === 0 ? undefined : Math.min(...events.map((event) => event.created_at)) - 1;
}

/** Collapse pack and article revisions across live data and all pages before applying the per-page author quota. */
export function mergeFeedPages(pages: NostrEvent[][], global = false): NostrEvent[] {
  const all = pages.flat();
  const current = new Set([...latestFeedPacks(all).map(pack => pack.event), ...latestArticles(all.filter(event => event.kind === ARTICLE_KIND)).map(article => article.event)]);
  return newestFirst(pages.flatMap(page => {
    const rows = page.filter(event => (event.kind !== EMOJI_PACK_KIND && event.kind !== ARTICLE_KIND) || current.has(event));
    return global ? tidyGlobal(rows) : rows;
  }));
}

/** The newest `size` posts, and any others of the same second as the last. */
export function feedWindow(events: NostrEvent[], size: number): NostrEvent[] {
  const boundary = events[size - 1]?.created_at;
  return boundary === undefined ? events : events.filter(event => event.created_at >= boundary);
}

export type FeedMode = 'following' | 'global';

const NO_KINDS: ReadonlySet<number> = new Set();

/** Generic reposts have their own indexed kind filter. Profiles can request just reposts. */
export function feedFilters(window: Pick<NostrFilter, 'since' | 'until' | 'limit'> & { '#t'?: string[] }, authors?: string[], repostsOnly = false, hidden: ReadonlySet<number> = NO_KINDS): NostrFilter[] {
  const scopes: NostrFilter[] = [];
  if (!authors) scopes.push(window);
  else for (let i = 0; i < authors.length; i += AUTHOR_CHUNK) scopes.push({ ...window, authors: authors.slice(i, i + AUTHOR_CHUNK) });
  return scopes.flatMap(scope => [
    // Files, pictures, videos and articles come from people one chose or looks at: from everyone they are mostly machine output.
    { ...scope, kinds: repostsOnly ? [REPOST] : [NOTE, POLL, ZAP_GOAL, THREAD, VOICE, ...(authors ? [FILE, PICTURE, VIDEO, SHORT_VIDEO, ARTICLE_KIND, THEME_DEFINITION, MUSIC_TRACK, PLAYLIST, ...FEED_PARTS.quizzes, ...FEED_PARTS.colors, ...FEED_PARTS.objects, ...FEED_PARTS.ocarina] : []), REPOST, EMOJI_PACK_KIND].filter((kind) => !hidden.has(kind)) },
    ...(hidden.has(GENERIC_REPOST) ? [] : [{ ...scope, kinds: [GENERIC_REPOST], '#k': GENERIC_REPOST_KINDS }]),
  ]);
}

/** What the person left out of Home, and whether a post is one to show there. */
function useHomeParts() {
  const line = useChatSettings().settings.hiddenPosts;
  return useMemo(() => {
    const parts = readHidden(line);
    const kinds = hiddenKinds(parts);
    const replies = !parts.includes('replies');
    return { line, kinds, shows: (event: NostrEvent) => !kinds.has(event.kind) && (replies || !isReply(event)) };
  }, [line]);
}

/** Home timeline: posts and reposts from people the user follows, or from everyone (top-level only). */
export function useFeed(mode: FeedMode) {
  const { nostr } = useNostr();
  const { user } = useCurrentUser();
  const follows = useFollows(user?.pubkey);
  const relays = useSocialRelays(mode === 'following');
  // The list kept from the last visit is enough to start on: the relays' own replaces it.
  const followsKnown = follows.isFetched || follows.data !== undefined;
  const authors = useMemo(
    () => (mode === 'following' ? [...new Set([...(follows.data ?? []), ...(user ? [user.pubkey] : [])])] : undefined),
    [mode, follows.data, user],
  );

  const home = useHomeParts();
  const { early, onEvents } = useEarlyPosts(`${mode}:${user?.pubkey ?? ''}`);
  const query = useInfiniteQuery({
    queryKey: ['social', 'feed', mode, user?.pubkey ?? '', authors, mode === 'global' ? GLOBAL_RELAYS : relays, home.line],
    enabled: mode === 'global' || followsKnown,
    initialPageParam: undefined as number | undefined,
    queryFn: async ({ pageParam: until, signal }): Promise<{ events: NostrEvent[]; next?: number }> => {
      // Global asks for more, since some are filtered out below.
      const filters = feedFilters({ limit: authors ? PAGE_SIZE : PAGE_SIZE * 3, until }, authors, false, home.kinds);
      if (!filters.length) return { events: [], next: undefined };
      const events = await queryRelays(nostr, authors ? relays : GLOBAL_RELAYS, filters, signal, { onEvents: until ? undefined : onEvents });
      const posts = newestFirst(events.filter(event => matchFilters(filters, event)));
      // Page below the window actually consumed, including posts hidden by Global's filters.
      const window = mode === 'global' ? posts : feedWindow(posts, PAGE_SIZE);
      return { events: window, next: pageParam(window) };
    },
    getNextPageParam: (last) => last.next,
    staleTime: 60 * 1000,
  });

  const [since] = useState(() => Math.floor(Date.now() / 1000) - 60);
  const liveRelays = authors ? relays : GLOBAL_RELAYS;
  const filters = !authors || followsKnown ? feedFilters({ since, limit: PAGE_SIZE }, authors, false, home.kinds) : [];
  const live = useLiveSocialEvents(liveRelays, filters, PAGE_SIZE * 5);
  // The posts this feed showed last time open it at once; the relays' answer joins them.
  const storeName = `${mode}:${user?.pubkey ?? ''}`;
  const stored = useMemo(() => loadStoredFeed(storeName), [storeName]);
  const merged = useMemo(() => {
    const pages = query.data?.pages ?? [];
    const head = newestFirst([...live.events, ...(pages[0]?.events ?? early)]);
    const tail = storedTail(stored, pages.flatMap(page => page.events));
    return mergeFeedPages([head, ...pages.slice(1).map(page => page.events), tail], mode === 'global').filter(home.shows);
  }, [live.events, query.data, early, mode, stored, home]);
  const events = useVisible(useUndeleted(merged, liveRelays));
  const fresh = !!query.data && !query.isPlaceholderData;
  useEffect(() => {
    if (!fresh || !merged.length) return;
    const timer = setTimeout(() => saveStoredFeed(storeName, merged), 1000);
    return () => clearTimeout(timer);
  }, [fresh, merged, storeName]);
  return { ...query, isLoading: query.isLoading && !events.length, isPending: query.isPending && !events.length, events, followsCount: follows.data?.length ?? 0 };
}

/**
 * The first relays' posts while the slower ones are still being asked, so a feed opens with the
 * quickest answer. `key` tells one feed's from another's.
 */
export function useEarlyPosts(key: string) {
  const [early, setEarly] = useState<{ key: string; events: NostrEvent[] }>({ key, events: [] });
  return {
    early: early.key === key ? early.events : NO_POSTS,
    onEvents: (events: NostrEvent[]) => setEarly((current) => ({ key, events: current.key === key ? [...current.events, ...events] : events })),
  };
}
const NO_POSTS: NostrEvent[] = [];

/** One person's posts and reposts. */
export function useProfileFeed(pubkey: string, repostsOnly = false) {
  const { nostr } = useNostr();
  const { user } = useCurrentUser();
  const relays = useSocialRelays(pubkey === user?.pubkey);
  const { early, onEvents } = useEarlyPosts(`${pubkey}:${repostsOnly}`);
  const query = useInfiniteQuery({
    queryKey: ['social', 'profile-feed', pubkey, repostsOnly, relays],
    initialPageParam: undefined as number | undefined,
    queryFn: async ({ pageParam: until, signal }) => {
      const filters = feedFilters({ limit: 30, until }, [pubkey], repostsOnly);
      const events = await queryRelays(nostr, relays, filters, signal, { onEvents: until ? undefined : onEvents });
      return feedWindow(newestFirst(events.filter(event => matchFilters(filters, event))), 30);
    },
    getNextPageParam: (last) => pageParam(last),
    staleTime: 60 * 1000,
  });
  const [since] = useState(() => Math.floor(Date.now() / 1000) - 60);
  const live = useLiveSocialEvents(relays, feedFilters({ since, limit: 40 }, [pubkey], repostsOnly), 200);
  const merged = useMemo(() => mergeFeedPages([live.events, ...(query.data?.pages ?? [early.filter((event) => event.pubkey === pubkey)])]), [live.events, query.data, early, pubkey]);
  const events = useVisible(useUndeleted(merged, relays));
  return { ...query, isLoading: query.isLoading && !merged.length, events };
}

/** Posts and reposts by a set of people, such as a list. */
export function useAuthorsFeed(authors: string[]) {
  const { nostr } = useNostr();
  const relays = useSocialRelays();
  const key = [...authors].sort().join(',');
  const query = useInfiniteQuery({
    queryKey: ['social', 'list-feed', key, relays],
    enabled: authors.length > 0,
    initialPageParam: undefined as number | undefined,
    queryFn: async ({ pageParam: until, signal }) => {
      const filters = feedFilters({ limit: PAGE_SIZE, until }, key.split(','));
      const events = await queryRelays(nostr, relays, filters, signal);
      return feedWindow(newestFirst(events.filter(event => matchFilters(filters, event))), PAGE_SIZE);
    },
    getNextPageParam: (last) => pageParam(last),
    staleTime: 60 * 1000,
  });
  const merged = useMemo(() => mergeFeedPages(query.data?.pages ?? []), [query.data]);
  const events = useVisible(useUndeleted(merged, relays));
  return { ...query, events };
}

/** Recent posts from everyone, to see which hashtags people are using. */
export function useRecentNotes(enabled: boolean, hours = 12) {
  const { nostr } = useNostr();
  const relays = useSocialRelays();
  const sources = useMemo(() => uniqueRelays([...GLOBAL_RELAYS, ...relays]), [relays]);
  const query = useQuery({
    queryKey: ['social', 'recent-notes', hours, sources],
    enabled,
    staleTime: 5 * 60_000,
    queryFn: ({ signal }) => queryRelays(nostr, sources, [{ kinds: [NOTE], since: Math.floor(Date.now() / 1000) - hours * 3600, limit: 500 }], signal),
  });
  const events = useVisible(query.data);
  return { ...query, events };
}

/** Posts with any of these hashtags, from everyone: top-level only, tidied like Global. */
export function useTopicsFeed(tags: string[]) {
  const { nostr } = useNostr();
  const relays = useSocialRelays();
  const key = [...new Set(tags)].sort().join(',');
  const sources = useMemo(() => uniqueRelays([...relays, ...GLOBAL_RELAYS]), [relays]);
  const home = useHomeParts();
  const query = useInfiniteQuery({
    queryKey: ['social', 'topics-feed', key, sources],
    enabled: key.length > 0,
    initialPageParam: undefined as number | undefined,
    queryFn: async ({ pageParam: until, signal }) => {
      const filters: NostrFilter[] = [{ kinds: [NOTE, POLL, ZAP_GOAL, THREAD, VOICE], '#t': key.split(','), limit: PAGE_SIZE * 2, ...(until ? { until } : {}) }];
      const events = await queryRelays(nostr, sources, filters, signal);
      return feedWindow(newestFirst(events.filter(event => matchFilters(filters, event))), PAGE_SIZE * 2);
    },
    getNextPageParam: (last) => pageParam(last),
    staleTime: 60 * 1000,
  });
  const merged = useMemo(() => mergeFeedPages(query.data?.pages ?? [], true).filter(home.shows), [query.data, home]);
  const events = useVisible(useUndeleted(merged, sources));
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
  /** People the reader follows who reported the post. */
  reportedBy: string[];
  /** Who liked and who reposted, each person once, newest first. */
  likers: string[];
  reposters: string[];
}

const EMPTY_INTERACTIONS: PostInteractions = { reactions: [], replies: 0, reposts: 0, likes: 0, incomingLikeIds: [], myReposts: [], reportedBy: [], likers: [], reposters: [] };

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
  const activity = useSteadySnapshot(useLiveSocialEvents(relays, active ? [{ kinds: [NOTE, COMMENT, VOICE_REPLY, REPOST, GENERIC_REPOST, REACTION, REPORT_KIND], '#e': key, limit }] : [], limit * relays.length), active);
  const events = useUndeleted(activity.events, relays, active);
  const counts = useMemo(() => {
    const stats = new Map<string, PostInteractions>();
    for (const event of events) {
      if (blocked.has(event.pubkey)) continue;
      if (event.kind === REPORT_KIND) {
        // Anyone can file a report: only one from someone the reader chose to follow says something.
        const id = event.pubkey !== user?.pubkey && trusted.has(event.pubkey) ? parseReport(event)?.eventId : undefined;
        if (!id) continue;
        const entry = stats.get(id) ?? { ...EMPTY_INTERACTIONS, reactions: [], incomingLikeIds: [], myReposts: [], reportedBy: [], likers: [], reposters: [] };
        if (!entry.reportedBy.includes(event.pubkey)) entry.reportedBy.push(event.pubkey);
        stats.set(id, entry);
        continue;
      }
      const reply = event.kind === NOTE || event.kind === COMMENT || event.kind === VOICE_REPLY;
      const repost = event.kind === REPOST || event.kind === GENERIC_REPOST;
      const id = reply ? replyInfo(event).parentId : repost ? repostedId(event) : targetId(event);
      if (!id || (reply && isProbablySpam(event, trusted)) || (event.kind === REACTION && event.content.trim() === '-')) continue;
      const entry = stats.get(id) ?? { ...EMPTY_INTERACTIONS, reactions: [], incomingLikeIds: [], myReposts: [], reportedBy: [], likers: [], reposters: [] };
      if (reply) entry.replies++;
      if (repost) {
        // One person counts once, however many times their app sent it.
        if (!entry.reposters.includes(event.pubkey)) {
          entry.reposters.push(event.pubkey);
          entry.reposts++;
        }
        if (event.pubkey === user?.pubkey) entry.myReposts.push(event);
      }
      if (event.kind === REACTION) {
        if (['', '+'].includes(event.content.trim())) {
          if (!entry.likers.includes(event.pubkey)) {
            entry.likers.push(event.pubkey);
            entry.likes++;
          }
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
      if ((event.kind !== REPOST && event.kind !== GENERIC_REPOST) || event.pubkey !== user?.pubkey) continue;
      const id = repostedId(event);
      if (id && !latest.has(id)) latest.set(id, event.created_at);
    }
    return latest;
  }, [activity.events, user?.pubkey]);
  const receipts = useSteadySnapshot(useLiveSocialEvents(zapRelays, active ? [
    { kinds: [ZAP_RECEIPT], '#e': key, limit: Math.min(500, key.length * 30) },
  ] : [], 2000), active);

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

/**
 * The conversation around a post, oldest first: replies to it and everything else that names its
 * first post (NIP-10 root), so replies to replies and the posts above it come in one request.
 */
export function useThread(id: string | undefined, rootId: string | undefined, hints: string[] = [], address?: string) {
  const relays = uniqueRelays([...hints, ...useSocialRelays()]);
  const ids = id ? [...new Set([id, ...(rootId ? [rootId] : [])])] : [];
  // Answers inside a community, and to anything but a plain post, are NIP-22 comments: those name
  // the first post with `E`.
  const live = useLiveSocialEvents(relays, ids.length ? [
    { kinds: [NOTE, COMMENT, VOICE_REPLY, TORRENT_COMMENT], '#e': ids, limit: 500 },
    { kinds: [COMMENT, VOICE_REPLY], '#E': ids, limit: 500 },
    // What was said about an earlier version still belongs to it.
    ...(address ? [{ kinds: [COMMENT, VOICE_REPLY], '#A': [address], limit: 500 }] : []),
  ] : [], 2000);
  const oldestFirst = useMemo(() => [...live.events].reverse(), [live.events]);
  const events = useVisible(useUndeleted(oldestFirst, relays));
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
  /** Stable destination for an engagement on an article or emoji pack. */
  addressTarget?: NotificationTarget;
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
export function useNewFollowers(owner: string | undefined, relays: string[]) {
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

/** Some clients send only a revision ID. Bind it to the recipient and kind before building an naddr. */
function useNotificationRevisions(events: NostrEvent[], owner: string | undefined, relays: string[], blocked: ReadonlySet<string>) {
  const references = useMemo(() => {
    const targets = new Map<string, { id: string; kind: number; hints: string[] }>();
    for (const event of events) {
      if (!owner || event.pubkey === owner || blocked.has(event.pubkey)) continue;
      if (event.kind === GENERIC_REPOST) {
        const target = genericRepost(event);
        if (target?.pubkey === owner && target.id && !target.address && !target.embedded) {
          targets.set(event.id, { id: target.id, kind: target.kind, hints: target.relays });
        }
      } else if (event.kind === REACTION && event.content.trim() !== '-' && !event.tags.some(([k]) => k === 'a')) {
        const kinds = event.tags.filter(([k]) => k === 'k');
        const ref = event.tags.filter(([k]) => k === 'e').at(-1);
        if (kinds.length !== 1 || !SOCIAL_REPOST_KINDS.includes(kinds[0][1]) ||
          event.tags.filter(([k]) => k === 'p').at(-1)?.[1] !== owner ||
          !ref || !/^[0-9a-f]{64}$/.test(ref[1]) || (ref[3] && ref[3] !== owner) || !verifiedSocialEvent(event)) continue;
        targets.set(event.id, { id: ref[1], kind: Number(kinds[0][1]), hints: articleRelayHints(ref[2] ? [ref[2]] : []) });
      }
    }
    return targets;
  }, [events, owner, blocked]);
  const targets = [...references.values()];
  const filters = owner ? [ARTICLE_KIND, EMOJI_PACK_KIND].flatMap(kind => {
    const ids = [...new Set(targets.filter(target => target.kind === kind).map(target => target.id))].sort();
    return ids.length ? [{ kinds: [kind], authors: [owner], ids, limit: ids.length }] : [];
  }) : [];
  const sources = uniqueRelays([...relays, ...articleRelayHints(targets.flatMap(target => target.hints))]);
  const lookup = useLiveSocialEvents(sources, filters, Math.max(1, targets.length));
  return useMemo(() => {
    const resolved = new Map<string, NotificationTarget>();
    const originals = new Map(lookup.events.map(event => [event.id, event]));
    for (const [id, reference] of references) {
      const event = originals.get(reference.id);
      if (!event || event.kind !== reference.kind || event.pubkey !== owner) continue;
      const address = revisionAddress(event);
      if (address) resolved.set(id, notificationTarget(address, reference.hints));
    }
    return resolved;
  }, [references, lookup.events, owner]);
}

/** The post sits in one of these threads (named by the id of the thread's first post). */
function inThread(event: NostrEvent, threads: ReadonlySet<string>): boolean {
  if (threads.has(event.id)) return true;
  const { rootId, parentId } = replyInfo(event);
  return (!!rootId && threads.has(rootId)) || (!!parentId && threads.has(parentId));
}

/** Replies, mentions, reposts, likes, follows and zaps for the user. */
export function useSocialNotifications() {
  const { user } = useCurrentUser();
  const relays = useSocialRelays();
  const blocked = useBlockedSet();
  const muted = useMuteMatcher();
  const quiet = useMutedThreads();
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
    { kinds: [NOTE, THREAD, REPOST, REACTION, PUBLIC_MESSAGE], '#p': [owner], limit: 150 },
    { kinds: [GENERIC_REPOST], '#k': GENERIC_REPOST_KINDS, '#p': [owner], limit: 150 },
    { kinds: [COMMENT, VOICE_REPLY], '#p': [owner], limit: 150 },
    { kinds: [COMMENT], '#P': [owner], '#K': SOCIAL_REPOST_KINDS, limit: 150 },
  ] : [], 500);
  // What was here last time opens the page at once; the relays' answer joins it.
  const storeName = `notifications:${owner ?? ''}`;
  const stored = useMemo(() => owner ? loadStoredFeed(storeName) : [], [owner, storeName]);
  const received = useMemo(() => stored.length ? newestFirst([...live.events, ...stored]) : live.events, [live.events, stored]);
  useEffect(() => {
    if (!owner || live.isLoading || !live.events.length) return;
    const timer = setTimeout(() => saveStoredFeed(storeName, newestFirst([...live.events])), 1000);
    return () => clearTimeout(timer);
  }, [owner, live.isLoading, live.events, storeName]);
  const activity = useUndeleted(received, relays);
  const revisions = useNotificationRevisions(activity, owner, relays, blocked);
  const followers = useNewFollowers(owner, relays);
  const { settings } = useChatSettings();
  const followsOnly = settings.mentionsFromFollowsOnly;
  const notifications = useMemo(() => {
    const items: SocialNotification[] = [];
    for (const event of activity) {
      if (!owner || event.pubkey === owner) continue;
      const addressTarget = engagementTarget(event, owner) ?? revisions.get(event.id);
      if (event.kind === COMMENT || event.kind === VOICE_REPLY) {
        const answered = event.tags.find(([name]) => name === 'p')?.[1] === owner;
        if (!addressTarget) {
          // Under a thread, voice note, file or community post. Claims about articles and packs
          // that did not check out stay out.
          const { parentId } = replyInfo(event);
          if (!parentId && event.tags.some(([name, value]) => name === 'A' && value === wallAddress(owner))) items.push({ event, type: 'mention', actor: event.pubkey });
          else if (parentId && !event.tags.some(([name, value]) => name === 'A' && SOCIAL_REPOST_KINDS.some(kind => value?.startsWith(kind + ':')))) {
            items.push({ event, type: answered ? 'reply' : 'mention', actor: event.pubkey, targetId: parentId });
          }
        } else items.push({ event, type: 'reply', actor: event.pubkey, addressTarget, comment: contentWarning(event) ? undefined : event.content });
      } else if (event.kind === GENERIC_REPOST) {
        const post = genericRepost(event);
        if (addressTarget || (post && 'post' in post && post.pubkey === owner)) items.push({ event, type: 'repost', actor: event.pubkey, addressTarget, targetId: repostedId(event) });
      } else if (event.kind === REPOST) items.push({ event, type: 'repost', actor: event.pubkey, targetId: repostedId(event) });
      else if (event.kind === REACTION) {
        if (!addressTarget && event.tags.some(([key, value]) =>
          (key === 'k' && SOCIAL_REPOST_KINDS.includes(value)) ||
          (key === 'a' && SOCIAL_REPOST_KINDS.some(kind => value?.startsWith(kind + ':'))))) continue;
        if (event.content.trim() !== '-') items.push({ event, type: 'like', actor: event.pubkey, targetId: targetId(event), addressTarget });
      } else items.push({ event, type: isReply(event) ? 'reply' : 'mention', actor: event.pubkey, targetId: replyInfo(event).parentId });
    }
    return items;
  }, [activity, owner, revisions]);
  const items = useMemo(
    () => [...notifications, ...(followers.data ?? []), ...visibleZaps]
      .filter((item) => !blocked.has(item.actor) && !(item.addressTarget && blocked.has(item.addressTarget.pubkey))
        && !([NOTE, COMMENT, THREAD, PUBLIC_MESSAGE].includes(item.event.kind) && (isProbablySpam(item.event, trusted) || muted?.(item.event))))
      // A muted thread: its replies and mentions stay out (likes and zaps of one's own posts still show).
      .filter((item) => !quiet.size || (item.type !== 'mention' && item.type !== 'reply') || !inThread(item.event, quiet))
      // The same choice as for push alerts: mentions and replies only from people the user follows.
      .filter((item) => !followsOnly || (item.type !== 'mention' && item.type !== 'reply') || trusted.has(item.actor))
      .sort((a, b) => b.event.created_at - a.event.created_at),
    [notifications, followers.data, visibleZaps, blocked, trusted, followsOnly, muted, quiet],
  );
  // The spam filter folds away replies and mentions from strangers: that is where spam is, and
  // asking about everyone who liked a post would cost more than it saves.
  const actors = useMemo(() => [...new Set(items.filter(screened).map((item) => item.actor))], [items]);
  const { outside, checking } = useOutsiders(actors);
  const [shown, filtered] = useMemo(() => {
    if (!outside.size) return [items, []];
    const kept: SocialNotification[] = [];
    const folded: SocialNotification[] = [];
    for (const item of items) (screened(item) && outside.has(item.actor) ? folded : kept).push(item);
    return [kept, folded];
  }, [items, outside]);
  const loadingZaps = !!user && zaps.isPending;
  return { items: shown, filtered, checking, isLoading: !stored.length && (live.isLoading || loadingZaps) };
}

/** Notifications the spam filter looks at: words a stranger sent you. */
const screened = (item: SocialNotification) => item.type === 'reply' || item.type === 'mention';

/** With no conversation to look back on, an old one means little: relays may drop it after 90 days. */
const PUBLIC_MESSAGE_LIFETIME = 90 * 86_400;

/** Post, reply, like, repost, quote and delete. */
export function useSocialActions() {
  const { user } = useCurrentUser();
  const { nostr } = useNostr();
  const { config } = useAppContext();
  const discovery = useDiscoveryRelays();
  const { mutateAsync } = useNostrPublish();
  const publish = async (template: Parameters<typeof mutateAsync>[0]) => {
    const event = await mutateAsync(template);
    if (verifyEvent(event)) acceptSocialEvent(nostr, event);
    return event;
  };
  const queryClient = useQueryClient();

  const refreshFeed = () => void queryClient.invalidateQueries({ queryKey: ['social', 'feed'] });

  async function react(target: NostrEvent, content: string, tags: string[][]) {
    return publish({ kind: REACTION, content, tags: [['e', target.id], ['p', target.pubkey], ['k', String(target.kind)], ...tags] });
  }

  /** A relay of the author's where others can find what a tag points at. */
  const writeHint = () => articleRelayHints(config.relayMetadata.relays.filter(r => r.write).map(r => r.url))[0] ?? SOCIAL_RELAYS[0];

  /** A public message (NIP-A4): it goes to where each of these people reads. */
  async function publicMessage(people: string[], content: string, extraTags: string[][] = []) {
    if (!user) throw new Error(t('You need to be logged in.'));
    const to = [...new Set(people)].filter((pubkey) => /^[0-9a-f]{64}$/.test(pubkey) && pubkey !== user.pubkey).slice(0, 20);
    if (!to.length) throw new Error(t('No one to send it to.'));
    const mentions = contentTags(content).filter(([name, value]) => name !== 'p' || !to.includes(value));
    const event = await publish({
      kind: PUBLIC_MESSAGE, content,
      tags: [...to.map((pubkey) => ['p', pubkey]), ...mentions, ...extraTags, ['expiration', String(Math.floor(Date.now() / 1000) + PUBLIC_MESSAGE_LIFETIME)]],
    });
    await sendToInboxes(event, to);
    return event;
  }

  /** Also to the relays these people read (NIP-65), where their apps look for it. */
  async function sendToInboxes(event: NostrEvent, people: string[]) {
    const inboxes = await Promise.all(people.map((pubkey) => queryClient.fetchQuery(dmRelayInfoQueryOptions(nostr, pubkey, discovery)).then((info) => info.nip65Read, () => [])));
    const relays = uniqueRelays(inboxes.flat()).slice(0, 20);
    if (relays.length) await nostr.event(event, { relays, signal: AbortSignal.timeout(6000) }).catch(() => undefined);
  }

  async function publishPost(kind: number, content: string, tags: string[][]) {
    const event = await publish({ kind, content, tags });
    refreshFeed();
    void queryClient.invalidateQueries({ queryKey: ['social', 'profile-feed'] });
    return event;
  }

  async function removeReactions(events: NostrEvent[]) {
    const ids = events.filter(event => event.kind === REACTION && event.pubkey === user?.pubkey).map(event => ['e', event.id]);
    if (ids.length) await publish({ kind: 5, content: '', tags: [...ids, ['k', String(REACTION)]] });
  }

  return {
    async post(content: string, extraTags: string[][] = []) {
      return publishPost(NOTE, content, [...contentTags(content), ...extraTags]);
    },
    /** A thread (NIP-7D): a post with a title. */
    thread: (title: string, content: string, extraTags: string[][] = []) =>
      publishPost(THREAD, content, [['title', title.trim()], ...contentTags(`${title} ${content}`), ...extraTags]),
    /** A shared file (NIP-94): the text describes it, `file` holds its tags. */
    file: (description: string, file: string[][], extraTags: string[][] = []) =>
      publishPost(FILE, description, [...file, ...contentTags(description), ...extraTags]),
    /** A voice note (NIP-A0), or an answer to `parent` in voice. */
    async voice(url: string, imeta: string[], parent?: NostrEvent) {
      if (!parent) return publishPost(VOICE, url, [imeta, ['alt', 'Voice note']]);
      return publish({ kind: VOICE_REPLY, content: url, tags: [...commentTags(parent, writeHint()), imeta, ['alt', 'Voice reply']] });
    },
    /** A post signed now to go out later: `at` (unix seconds) is its time. Not published here. */
    async signScheduled(content: string, extraTags: string[][], at: number) {
      if (!user) throw new Error(t('You need to be logged in.'));
      return user.signer.signEvent({ kind: NOTE, content, tags: withClientTag([...contentTags(content), ...extraTags]), created_at: at });
    },
    /** A poll (NIP-88): the question is the content, options and settings are `pollTags`. */
    async poll(question: string, pollTags: string[][], extraTags: string[][] = []) {
      const relays = config.relayMetadata.relays.filter(relay => relay.write).map(relay => relay.url);
      const tags = [...contentTags(question), ...pollTags, ...extraTags, ['alt', `Poll: ${question.trim().slice(0, 120)}`]];
      // Answers are asked for on the author's own write relays (or the app's, if none).
      if (!tags.some(([name]) => name === 'relay')) for (const url of uniqueRelays([...relays, ...SOCIAL_RELAYS]).slice(0, 3)) tags.push(['relay', url]);
      const event = await publish({ kind: POLL, content: question.trim(), tags });
      refreshFeed();
      void queryClient.invalidateQueries({ queryKey: ['social', 'profile-feed'] });
      return event;
    },
    /**
     * A zap goal (NIP-75): the text says what it is for. Its zaps are tallied on the author's
     * write relays (or the app's, if none).
     */
    async goal(description: string, goal: { title: string; sats: number; closedAt?: number; image?: string }, extraTags: string[][] = []) {
      const write = config.relayMetadata.relays.filter(relay => relay.write).map(relay => relay.url);
      const relays = uniqueRelays([...write, ...SOCIAL_RELAYS]).slice(0, 4);
      const tags = [...contentTags(description), ...newGoalTags({ ...goal, relays }), ...extraTags];
      const event = await publish({ kind: ZAP_GOAL, content: description.trim(), tags });
      refreshFeed();
      void queryClient.invalidateQueries({ queryKey: ['social', 'profile-feed'] });
      void queryClient.invalidateQueries({ queryKey: ['open-goal', event.pubkey] });
      return event;
    },
    publicMessage,
    async reply(parent: NostrEvent, content: string, extraTags: string[][] = []) {
      if (!user) throw new Error(t('You need to be logged in.'));
      // These have no threads (NIP-A4): the answer is a new message to the same people.
      if (parent.kind === PUBLIC_MESSAGE) {
        return publicMessage([parent.pubkey, ...parent.tags.filter(([name]) => name === 'p').map(([, value]) => value)], content, extraTags);
      }
      const mentions = contentTags(content).filter(([name, value]) => !(name === 'p' && value === parent.pubkey));
      // Inside a community a reply stays in it: a NIP-22 comment under the community (NIP-72).
      const community = postCommunity(parent);
      if (community) return publish({ kind: COMMENT, content, tags: [...communityReplyTags(community, parent), ...mentions, ...extraTags] });
      // Only plain posts take plain replies (NIP-10); everything else takes comments.
      if (parent.kind === TORRENT || parent.kind === TORRENT_COMMENT) return publish({ kind: TORRENT_COMMENT, content, tags: [...replyTags(parent, user.pubkey), ...mentions, ...extraTags] });
      if (parent.kind !== NOTE) return publish({ kind: COMMENT, content, tags: [...commentTags(parent, writeHint()), ...mentions, ...extraTags] });
      const tags = [...replyTags(parent, user.pubkey), ...mentions, ...extraTags];
      const event = await publish({ kind: NOTE, content, tags });
      return event;
    },
    /** A new post in a community (NIP-72): a NIP-22 comment scoped to it. */
    async communityPost(community: Community, content: string, extraTags: string[][] = []) {
      const scope = communityPostTags(community);
      const mentions = contentTags(content).filter(([name, value]) => !(name === 'p' && value === community.pubkey));
      return publish({ kind: COMMENT, content, tags: [...scope, ...mentions, ...extraTags] });
    },
    /** A post on someone's wall: a NIP-22 comment on their profile, sent to where they read too. */
    async wallPost(pubkey: string, content: string, extraTags: string[][] = []) {
      const mentions = contentTags(content).filter(([name, value]) => !(name === 'p' && value === pubkey));
      const event = await publish({ kind: COMMENT, content, tags: [...wallTags(pubkey), ...mentions, ...extraTags] });
      if (pubkey !== user?.pubkey) await sendToInboxes(event, [pubkey]);
      return event;
    },
    /** A sealed letter to one person, sent to where they read too. */
    async letter(pubkey: string, sealed: string) {
      const event = await publish({ kind: LETTER, content: sealed, tags: [['p', pubkey], ['alt', 'Encrypted letter']] });
      if (pubkey !== user?.pubkey) await sendToInboxes(event, [pubkey]);
      return event;
    },
    /** A comment on something outside Nostr (NIP-22 and NIP-73). */
    commentOn: (subject: ExternalSubject, content: string, extraTags: string[][] = []) =>
      publish({ kind: COMMENT, content, tags: [...subjectTags(subject), ...contentTags(content), ...extraTags] }),
    react,
    like: (target: NostrEvent) => react(target, '+', []),
    removeReactions,
    unlike: (reaction: NostrEvent) => removeReactions([reaction]),
    async repost(target: NostrEvent, lastRepostAt = 0) {
      await publish({ kind: target.kind === NOTE ? REPOST : GENERIC_REPOST, created_at: Math.max(Math.floor(Date.now() / 1000), lastRepostAt + 1), content: isProtected(target) ? '' : JSON.stringify(target), tags: [['e', target.id, writeHint()], ['p', target.pubkey], ['k', String(target.kind)]] });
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
      if (!user || !targets.length || targets.some(e => e.pubkey !== user.pubkey || !([NOTE, POLL, ZAP_GOAL, THREAD, VOICE, VOICE_REPLY, FILE, COMMENT, REPOST, GENERIC_REPOST, TORRENT_COMMENT].includes(e.kind) || isLibraryKind(e.kind)))) {
        throw new Error(t('You can only delete your own posts and reposts.'));
      }
      const tags = [...new Set(targets.map(e => e.id))].map(id => ['e', id]);
      for (const kind of new Set(targets.map(e => e.kind))) tags.push(['k', String(kind)]);
      for (const target of targets) if (addressOf(target)) tags.push(['a', addressOf(target)!]);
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
