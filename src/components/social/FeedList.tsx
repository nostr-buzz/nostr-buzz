import type { NostrEvent } from '@nostrify/nostrify';
import { useNostr } from '@nostrify/react';
import { ArrowUp, BookOpen, Loader2, Repeat2, Smile, Undo2 } from 'lucide-react';
import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';

import { pageViewport } from '@/lib/keptPages';
import { ProfileLink } from '@/components/ProfileLink';
import { AuthorName, UserAvatar } from '@/components/chat/UserAvatar';
import { ArticleCard } from '@/components/social/ArticleCard';
import { EmojiPackFeedCard } from '@/components/social/EmojiPackCard';
import { FeedLine } from '@/components/social/FeedLine';
import { FeedSkeleton } from '@/components/loading/ContentSkeletons';
import { PostCard, PostSkeleton } from '@/components/social/PostCard';
import { PullToRefresh } from '@/components/social/PullToRefresh';
import { SocialBlockMenu } from '@/components/social/SocialBlockMenu';
import { Button } from '@/components/ui/button';
import { useVisibleArticles } from '@/hooks/useArticles';
import { useBlockedSet } from '@/hooks/useBlockList';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { acceptSocialEvent, useLiveSocialEvents, useUndeleted } from '@/hooks/useLiveSocialEvents';
import { usePostStats, useSocialActions, useSocialRelays, useVisible } from '@/hooks/useSocial';
import { useToast } from '@/hooks/useToast';
import { uniqueRelays } from '@/lib/dm/relays';
import { ARTICLE_KIND, articleRelayHints, parseArticle } from '@/lib/social/articles';
import { feedPack, genericRepost, genericRepostFilters, GENERIC_REPOST, isPostKind, NOTE, REPOST, repostedEvent, repostedId, resolveGenericReposts } from '@/lib/social/notes';
import { assignFeedBlocks, groupFeedBlocks } from '@/lib/social/feedBlocks';
import { isLibraryKind } from '@/lib/social/library';
import { isSealedObject } from '@/lib/social/object3d';
import { EMOJI_PACK_KIND } from '@/lib/social/notificationTarget';

import { markSeen } from '@/lib/social/seen';
import { cn } from '@/lib/utils';
import { t, tf } from '@/lib/i18n';
const CHUNK = 40;

/** Resolve pointer-only reposts together, including posts only available on their hinted relay. */
function useRepostedNotes(events: NostrEvent[], near: boolean) {
  const social = useSocialRelays();
  const targets = useMemo(() => {
    const embedded = new Map<string, NostrEvent>();
    const ids = new Set<string>();
    const hints = new Set<string>();
    for (const event of events) {
      if (event.kind !== REPOST) continue;
      const id = repostedId(event);
      if (!id) continue;
      ids.add(id);
      const hint = event.tags.find(([name, value]) => name === 'e' && value === id)?.[2];
      if (hint) hints.add(hint);
      const note = repostedEvent(event);
      if (note) embedded.set(id, note);
    }
    return { embedded, missing: [...ids].filter(id => !embedded.has(id)).sort(), hints: articleRelayHints([...hints]) };
  }, [events]);
  const relays = uniqueRelays([...social, ...targets.hints]);
  const lookup = useLiveSocialEvents(relays, near && targets.missing.length
    ? [{ kinds: [NOTE], ids: targets.missing, limit: targets.missing.length }] : [], CHUNK);
  const originals = useMemo(() => [...new Map([...targets.embedded, ...lookup.events.map(e => [e.id, e] as const)]).values()], [targets, lookup.events]);
  const visible = useVisible(useUndeleted(originals, relays, near));
  return { notes: new Map(visible.map(note => [note.id, note])), pending: !near || lookup.isLoading };
}

function RepostHeader({ event, originalAuthor }: { event: NostrEvent; originalAuthor?: string }) {
  const { user } = useCurrentUser();
  const actions = useSocialActions();
  const { toast } = useToast();
  const [removing, setRemoving] = useState(false);
  // At once, like X: a repost is one tap to make and one tap to take back.
  const undo = () => {
    setRemoving(true);
    actions.remove([event]).then(
      () => toast({ title: t('Repost removed') }),
      () => { setRemoving(false); toast({ title: t('Could not undo repost'), variant: 'destructive' }); },
    );
  };
  const [before, after = ''] = t('{name} reposted').split('{name}');
  return <div className="mx-4 flex min-h-8 items-center gap-2 pt-2">
    <ProfileLink pubkey={event.pubkey} className="inline-flex min-w-0 items-center gap-2 rounded-sm text-[13px] font-semibold text-muted-foreground hover:underline focus-visible:ring-2 focus-visible:ring-ring">
      <Repeat2 aria-hidden="true" className="size-3.5 shrink-0" />
      <span className="min-w-0 truncate">{before}<AuthorName pubkey={event.pubkey} />{after}</span>
    </ProfileLink>
    {user?.pubkey === event.pubkey
      ? <Button type="button" variant="ghost" size="sm" className="ms-auto text-muted-foreground" aria-label={t('Remove your repost')} title={t('Remove your repost')} disabled={removing} onClick={undo}><Undo2 /></Button>
      : event.pubkey !== originalAuthor && <SocialBlockMenu pubkey={event.pubkey} />}
  </div>;
}

function useAddressableReposts(events: NostrEvent[], near: boolean, blocked: ReadonlySet<string>) {
  const { nostr } = useNostr();
  const social = useSocialRelays();
  const targets = useMemo(() => new Map(events.flatMap(event => {
    const target = genericRepost(event);
    return target && !blocked.has(event.pubkey) && !blocked.has(target.pubkey) ? [[event.id, target] as const] : [];
  })), [events, blocked]);
  // The reader may open before its relay has the original. Retain the author's signed
  // copy from the repost in the same local event stream used by the reader.
  useEffect(() => {
    for (const { embedded } of targets.values()) if (embedded) acceptSocialEvent(nostr, embedded.event);
  }, [nostr, targets]);
  const relays = uniqueRelays([...social, ...articleRelayHints([...targets.values()].flatMap(target => target.relays))]);
  const lookup = useLiveSocialEvents(relays, near ? genericRepostFilters(targets.values()) : [], CHUNK * 3);
  const resolved = useMemo(() => resolveGenericReposts(targets, [...events.filter(e => e.kind === EMOJI_PACK_KIND), ...lookup.events], blocked),
    [targets, events, lookup.events, blocked]);
  const revisions = useMemo(() => [...new Map([...resolved.articles.values()].map(article => [article.event.id, article])).values()], [resolved]);
  const articles = useVisibleArticles(revisions, relays);
  const postEvents = useMemo(() => [...new Map([...resolved.posts.values()].map(post => [post.id, post])).values()], [resolved]);
  const posts = useUndeleted(postEvents, relays, near);
  const packEvents = useMemo(() => [...new Map([...resolved.packs.values()].map(pack => [pack.event.id, pack.event])).values()], [resolved]);
  const packs = useUndeleted(packEvents, relays, near);
  const visible = useVisible(useMemo(() => [...articles.map(article => article.event), ...packs, ...posts], [articles, packs, posts]));
  const ids = new Set(visible.map(event => event.id));
  return {
    articles: new Map([...resolved.articles].filter(([, article]) => ids.has(article.event.id))),
    packs: new Map([...resolved.packs].filter(([, pack]) => ids.has(pack.event.id))),
    posts: new Map([...resolved.posts].filter(([, post]) => ids.has(post.id))),
    pending: !near || lookup.isLoading,
  };
}

/** Blocks already read, by their first post: back on the feed they draw their reposts at once. */
const visitedChunks = new Set<string>();
const MAX_VISITED_CHUNKS = 500;

/** Stats are fetched per block of 40 posts, so loading more doesn't refetch the ones above. */
export function FeedChunk({ events }: { events: NostrEvent[] }) {
  const element = useRef<HTMLDivElement>(null);
  const first = events[0]?.id ?? '';
  const [visible, setVisible] = useState(typeof IntersectionObserver === 'undefined');
  // A block seen before (Back from a post) resolves its reposts at once, so the posts above the
  // reader keep their height and the feed opens where it was left.
  const [visited, setVisited] = useState(() => visible || visitedChunks.has(first));
  // A block far from the screen keeps its measured height and skips its drawing, so a long
  // feed scrolls as lightly as a short one. Blocks not read yet are left as they are.
  const [height, setHeight] = useState<number>();
  useEffect(() => {
    if (!element.current || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(([entry]) => {
      setVisible(entry.isIntersecting);
      // A hidden page reports no height: keep the last real one.
      if (!entry.isIntersecting && entry.boundingClientRect.height > 0) setHeight(entry.boundingClientRect.height);
      if (!entry.isIntersecting) return;
      setVisited(true);
      visitedChunks.add(first);
      if (visitedChunks.size > MAX_VISITED_CHUNKS) visitedChunks.delete(visitedChunks.values().next().value!);
    }, { rootMargin: '600px', scrollMargin: '600px' });
    observer.observe(element.current);
    return () => observer.disconnect();
  }, [first]);
  // Posts that stood on screen, for Today (lib/social/seen.ts): most of a short one, or any middle of a long one.
  useEffect(() => {
    if (!visible || !element.current || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        const id = entry.isIntersecting && (entry.target as HTMLElement).dataset.scrollAnchor;
        if (!id) continue;
        markSeen(id);
        observer.unobserve(entry.target);
      }
    }, { rootMargin: '-35% 0px' });
    for (const post of element.current.querySelectorAll('[data-scroll-anchor]')) observer.observe(post);
    return () => observer.disconnect();
  }, [visible, events]);
  const { user } = useCurrentUser();
  const blocked = useBlockedSet();
  const notes = useRepostedNotes(events, visited);
  const ids = events.flatMap(event => {
    if (isPostKind(event.kind) || isLibraryKind(event.kind)) return [event.id];
    const id = (event.kind === REPOST || event.kind === GENERIC_REPOST) && repostedId(event);
    return id ? [id] : [];
  });
  const stats = usePostStats(ids, visible);
  const reposts = useAddressableReposts(events, visited, blocked);
  return (
    <div ref={element} style={!visible && height ? { contentVisibility: 'auto', containIntrinsicBlockSize: `auto ${height}px` } : undefined}>
      {events.map(event => {
        // Hidden somewhere in a game: nothing to see, and there are many.
        if (isSealedObject(event)) return null;
        if (isPostKind(event.kind) || isLibraryKind(event.kind)) return <PostCard key={event.id} event={event} stats={stats} labelled />;
        if (event.kind === EMOJI_PACK_KIND) {
          const pack = !blocked.has(event.pubkey) && feedPack(event);
          return pack ? <div key={pack.address}><FeedLine icon={<Smile />}>{t('Emoji pack')}</FeedLine><EmojiPackFeedCard pack={pack} /></div> : null;
        }
        if (event.kind === ARTICLE_KIND) {
          const article = !blocked.has(event.pubkey) && parseArticle(event);
          return article ? <div key={event.id}><FeedLine icon={<BookOpen />}>{t('Article')}</FeedLine><ArticleCard article={article} /></div> : null;
        }
        if (event.kind !== REPOST && event.kind !== GENERIC_REPOST) return null;
        const article = reposts.articles.get(event.id);
        const pack = reposts.packs.get(event.id);
        const id = repostedId(event);
        const reference = id ? event.tags.find(([name, value]) => name === 'e' && value === id) : undefined;
        const note = reference && notes.notes.get(reference[1]);
        const original = event.kind === REPOST ? note : article?.event ?? pack?.event ?? reposts.posts.get(event.id);
        if (!original) {
          if ((event.kind === REPOST ? notes : reposts).pending) return <PostSkeleton key={event.id} />;
          if (event.pubkey !== user?.pubkey) return null;
        }
        return <div key={event.id}>
          <RepostHeader event={event} originalAuthor={original?.pubkey} />
          {event.kind === REPOST && note ? <PostCard event={note} stats={stats} relayHints={reference?.[2] ? [reference[2]] : undefined} />
            : article ? <ArticleCard article={article} />
            : pack ? <EmojiPackFeedCard pack={pack} />
            : original ? <PostCard event={original} stats={stats} relayHints={reference?.[2] ? [reference[2]] : undefined} />
            : <p className="border-b px-4 py-3 text-sm text-muted-foreground">{t('Original unavailable')}</p>}
        </div>;
      })}
    </div>
  );
}

interface HeldFeed { ids: ReadonlySet<string>; oldest: number }

/** What each feed showed, by history entry: Back from a post finds the same posts, not newer ones. */
const heldFeeds = new Map<string, HeldFeed>();
const MAX_HELD_FEEDS = 30;

/**
 * Posts that arrive above the ones being read wait behind a "new posts" button instead of
 * pushing the feed down. Older pages and the reader's own posts show at once.
 */
function useHeldFeed(events: NostrEvent[], hold: boolean, viewer: string | undefined, memory: string) {
  const [shown, setShown] = useState<HeldFeed | null>(() => heldFeeds.get(memory) ?? null);
  let next = shown;
  if (!hold || !events.length) next = shown;
  else if (!next) next = { ids: new Set(events.map(event => event.id)), oldest: Math.min(...events.map(event => event.created_at)) };
  // None of the posts being read are left (the feed was replaced): there is nothing to hold on to.
  else if (!events.some(event => next!.ids.has(event.id))) next = { ids: new Set(events.map(event => event.id)), oldest: Math.min(...events.map(event => event.created_at)) };
  else {
    const accept = events.filter(event => !next!.ids.has(event.id) && (event.created_at <= next!.oldest || event.pubkey === viewer));
    if (accept.length) {
      next = {
        ids: new Set([...next.ids, ...accept.map(event => event.id)]),
        oldest: Math.min(next.oldest, ...accept.filter(event => event.pubkey !== viewer).map(event => event.created_at)),
      };
    }
  }
  if (next !== shown) setShown(next);

  const { visible, waiting } = useMemo(() => hold && next
    ? { visible: events.filter(event => next.ids.has(event.id)), waiting: events.filter(event => !next.ids.has(event.id)) }
    : { visible: events, waiting: [] }, [hold, events, next]);
  const reveal = () => setShown({ ids: new Set(events.map(event => event.id)), oldest: next?.oldest ?? Infinity });

  useEffect(() => {
    if (!hold || !next) return;
    heldFeeds.delete(memory);
    heldFeeds.set(memory, next);
    if (heldFeeds.size > MAX_HELD_FEEDS) heldFeeds.delete(heldFeeds.keys().next().value!);
  }, [hold, memory, next]);

  return { visible, waiting, reveal };
}

function NewPostsButton({ events, onReveal, className }: { events: NostrEvent[]; onReveal: () => void; className?: string }) {
  const authors = [...new Set(events.map(event => event.pubkey))].slice(0, 3);
  return (
    <div className={cn('pointer-events-none sticky z-[14] flex h-0 justify-center', className)}>
      <button
        type="button"
        onClick={onReveal}
        className="pointer-events-auto mt-2 flex min-h-11 items-center gap-2 rounded-full bg-primary py-1.5 ps-2 pe-4 text-sm font-semibold text-primary-foreground shadow-lg shadow-black/15 animate-in fade-in-0 slide-in-from-top-2 hover:brightness-105 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:outline-none active:scale-[0.98] motion-reduce:animate-none motion-safe:transition-transform"
      >
        <ArrowUp aria-hidden="true" className="size-4" />
        <span className="flex -space-x-2 rtl:space-x-reverse" aria-hidden="true">
          {authors.map(pubkey => <UserAvatar key={pubkey} pubkey={pubkey} className="size-6 ring-2 ring-primary" />)}
        </span>
        {events.length === 1 ? t('1 new post') : tf('{n} new posts', { n: events.length > 99 ? '99+' : events.length })}
      </button>
    </div>
  );
}

interface FeedListProps {
  events: NostrEvent[];
  loading: boolean;
  hasMore: boolean;
  loadingMore: boolean;
  onMore: () => void;
  empty: ReactNode;
  /**
   * Hold newer posts behind a "new posts" button; the class places it under the page's sticky
   * bars, and `id` names the feed (one page can switch between feeds).
   */
  holdNew?: { className: string; id: string };
  /** Shown after the last post; "You're all caught up" by default, nothing with null. */
  end?: ReactNode;
  /**
   * Asks the relays again. With it, pulling down at the top refreshes, and a failed feed
   * offers Try again.
   */
  onRefresh?: () => Promise<unknown>;
  /** The last load failed. */
  failed?: boolean;
}

/** Asks again; for an empty feed, where relays that timed out look the same as no posts. */
export function RetryButton({ onRetry }: { onRetry: () => Promise<unknown> }) {
  const [busy, setBusy] = useState(false);
  return (
    <Button variant="outline" className="mt-4 h-11 rounded-full" disabled={busy}
      onClick={() => {
        setBusy(true);
        void onRetry().catch(() => undefined).finally(() => setBusy(false));
      }}>
      {busy && <Loader2 className="motion-safe:animate-spin" />}
      {t('Try again')}
    </Button>
  );
}

export function FeedList({ events: all, loading, hasMore, loadingMore, onMore, empty, holdNew, end, onRefresh, failed }: FeedListProps) {
  const { user } = useCurrentUser();
  const sentinel = useRef<HTMLDivElement>(null);
  const top = useRef<HTMLDivElement>(null);
  const more = useRef(onMore);
  useEffect(() => {
    more.current = onMore;
  }, [onMore]);
  const location = useLocation();
  const { visible: events, waiting, reveal } = useHeldFeed(all, !!holdNew, user?.pubkey, `${location.key}:${holdNew?.id ?? ''}`);

  const [layout, setLayout] = useState(() => ({ events, blocks: assignFeedBlocks(events, new Map()) }));
  let blocks = layout.blocks;
  if (layout.events !== events) {
    blocks = assignFeedBlocks(events, layout.blocks);
    setLayout({ events, blocks });
  }
  const chunks = useMemo(() => groupFeedBlocks(events, blocks), [events, blocks]);

  // Load the next page when the end of the list scrolls into view.
  useEffect(() => {
    const element = sentinel.current;
    if (!element || !hasMore || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) more.current();
    }, { rootMargin: '600px', scrollMargin: '600px' });
    observer.observe(element);
    return () => observer.disconnect();
  }, [hasMore, events.length]);

  // Pulling down also brings in the posts that were waiting behind "new posts".
  const showWaiting = useRef(reveal);
  useEffect(() => {
    showWaiting.current = reveal;
  });
  const pull = onRefresh && <PullToRefresh onRefresh={async () => {
    await onRefresh();
    showWaiting.current();
  }} />;

  if (loading && events.length === 0) {
    return <FeedSkeleton />;
  }
  if (events.length === 0 && !hasMore) {
    return (
      <>
        {pull}
        {failed && onRefresh
          ? <FeedEmpty><p>{t('Could not load')}</p><RetryButton onRetry={onRefresh} /></FeedEmpty>
          : empty}
      </>
    );
  }

  const showNew = () => {
    reveal();
    const element = top.current;
    if (!element) return;
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    // Back to the start of the feed, right under the page's sticky bars.
    if (element.getBoundingClientRect().top < (pageViewport()?.getBoundingClientRect().top ?? 0)) element.scrollIntoView({ block: 'start', behavior: reduce ? 'auto' : 'smooth' });
  };

  return (
    <div>
      {pull}
      <div ref={top} className="scroll-mt-14 md:scroll-mt-[calc(7rem+env(safe-area-inset-top))]" />
      {holdNew && waiting.length > 0 && <NewPostsButton events={waiting} onReveal={showNew} className={holdNew.className} />}
      {chunks.map((chunk) => (
        <FeedChunk key={chunk.key} events={chunk.events} />
      ))}
      {(hasMore || loadingMore || end !== null) && (
        <div ref={sentinel} className="flex min-h-20 items-center justify-center py-6">
          {loadingMore ? (
            <Loader2 className="size-6 animate-spin text-muted-foreground" aria-label={t('Loading more')} />
          ) : hasMore ? (
            <Button variant="ghost" className="rounded-full" onClick={onMore}>
              {t('Show more')}
            </Button>
          ) : (
            <span className="text-sm text-muted-foreground">{end ?? t('You\'re all caught up')}</span>
          )}
        </div>
      )}
    </div>
  );
}

export function FeedEmpty({ children }: { children: ReactNode }) {
  return <div className="m-4 rounded-2xl border border-dashed px-6 py-12 text-center text-muted-foreground">{children}</div>;
}
