import type { NostrEvent } from '@nostrify/nostrify';
import { useNostr } from '@nostrify/react';
import { Loader2, Repeat2 } from 'lucide-react';
import { nip19 } from 'nostr-tools';
import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';

import { AuthorName } from '@/components/chat/UserAvatar';
import { ArticleCard } from '@/components/social/ArticleCard';
import { FeedItem, PostSkeleton } from '@/components/social/PostCard';
import { SocialBlockMenu } from '@/components/social/SocialBlockMenu';
import { Button } from '@/components/ui/button';
import { useVisibleArticles } from '@/hooks/useArticles';
import { acceptSocialEvent, useLiveSocialEvents } from '@/hooks/useLiveSocialEvents';
import { usePostStats, useSocialRelays, useVisible } from '@/hooks/useSocial';
import { uniqueRelays } from '@/lib/dm/relays';
import { articleRelayHints } from '@/lib/social/articles';
import { articleRepost, articleRepostFilters, GENERIC_REPOST, REPOST, repostedEvent, repostedId, resolveArticleReposts } from '@/lib/social/notes';

const CHUNK = 40;

/** The post whose counters are shown: the reposted one for a repost. */
const statsId = (event: NostrEvent) => (event.kind === REPOST ? (repostedEvent(event)?.id ?? repostedId(event) ?? event.id) : event.id);

function useRepostedArticles(events: NostrEvent[], near: boolean) {
  const { nostr } = useNostr();
  const social = useSocialRelays();
  const targets = useMemo(() => new Map(events.flatMap(event => {
    const target = articleRepost(event);
    return target ? [[event.id, target] as const] : [];
  })), [events]);
  // The reader may open before its relay has the original. Retain the author's signed
  // copy from the repost in the same local event stream used by the reader.
  useEffect(() => {
    for (const { embedded } of targets.values()) if (embedded) acceptSocialEvent(nostr, embedded.event);
  }, [nostr, targets]);
  const relays = uniqueRelays([...social, ...articleRelayHints([...targets.values()].flatMap(target => target.relays))]);
  const lookup = useLiveSocialEvents(relays, near ? articleRepostFilters(targets.values()) : [], CHUNK * 3);
  const resolved = useMemo(() => resolveArticleReposts(targets, lookup.events), [targets, lookup.events]);
  const revisions = useMemo(() => [...new Map([...resolved.values()].map(article => [article.event.id, article])).values()], [resolved]);
  const undeleted = useVisibleArticles(revisions, relays);
  const visible = useVisible(useMemo(() => undeleted.map(article => article.event), [undeleted]));
  const ids = new Set(visible.map(event => event.id));
  return { articles: new Map([...resolved].filter(([, article]) => ids.has(article.event.id))), pending: !near || lookup.isLoading };
}

/** Stats are fetched per block of 40 posts, so loading more doesn't refetch the ones above. */
function FeedChunk({ events }: { events: NostrEvent[] }) {
  const element = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(typeof IntersectionObserver === 'undefined');
  const [visited, setVisited] = useState(visible);
  useEffect(() => {
    if (!element.current || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(([entry]) => {
      setVisible(entry.isIntersecting);
      if (entry.isIntersecting) setVisited(true);
    }, { rootMargin: '600px' });
    observer.observe(element.current);
    return () => observer.disconnect();
  }, []);
  const stats = usePostStats(events.filter(event => event.kind !== GENERIC_REPOST).map(statsId), visible);
  const reposts = useRepostedArticles(events, visited);
  return (
    <div ref={element}>
      {events.map(event => {
        if (event.kind !== GENERIC_REPOST) return <FeedItem key={event.id} event={event} stats={stats} />;
        const article = reposts.articles.get(event.id);
        if (!article) return reposts.pending ? <PostSkeleton key={event.id} /> : null;
        return (
          <div key={event.id}>
            <div className="mx-4 mt-2 flex items-center gap-1 sm:mx-6">
              <Link to={`/${nip19.npubEncode(event.pubkey)}`} className="inline-flex min-w-0 items-center gap-2 rounded-sm text-xs font-semibold text-muted-foreground hover:underline focus-visible:ring-2 focus-visible:ring-ring">
                <Repeat2 aria-hidden="true" className="size-3.5 shrink-0" /> <AuthorName pubkey={event.pubkey} className="truncate" /> reposted
              </Link>
              {event.pubkey !== article.event.pubkey && <SocialBlockMenu pubkey={event.pubkey} />}
            </div>
            <ArticleCard article={article} />
          </div>
        );
      })}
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
}

export function FeedList({ events, loading, hasMore, loadingMore, onMore, empty }: FeedListProps) {
  const sentinel = useRef<HTMLDivElement>(null);
  const more = useRef(onMore);
  useEffect(() => {
    more.current = onMore;
  }, [onMore]);

  // Load the next page when the end of the list scrolls into view.
  useEffect(() => {
    const element = sentinel.current;
    if (!element || !hasMore || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) more.current();
    }, { rootMargin: '600px' });
    observer.observe(element);
    return () => observer.disconnect();
  }, [hasMore, events.length]);

  if (loading && events.length === 0) {
    return (
      <div aria-busy="true" aria-label="Loading posts">
        {Array.from({ length: 6 }, (_, index) => (
          <PostSkeleton key={index} />
        ))}
      </div>
    );
  }
  if (events.length === 0) return <>{empty}</>;

  const chunks: NostrEvent[][] = [];
  // Anchor full blocks at the older end so a new post doesn't remount every card and its dialogs.
  const firstSize = ((events.length - 1) % CHUNK) + 1;
  chunks.push(events.slice(0, firstSize));
  for (let i = firstSize; i < events.length; i += CHUNK) chunks.push(events.slice(i, i + CHUNK));

  return (
    <div>
      {chunks.map((chunk) => (
        <FeedChunk key={chunk[chunk.length - 1].id} events={chunk} />
      ))}
      <div ref={sentinel} className="flex justify-center py-6">
        {loadingMore ? (
          <Loader2 className="size-6 animate-spin text-muted-foreground" aria-label="Loading more" />
        ) : hasMore ? (
          <Button variant="ghost" className="rounded-full" onClick={onMore}>
            Show more
          </Button>
        ) : (
          <span className="text-sm text-muted-foreground">You're all caught up</span>
        )}
      </div>
    </div>
  );
}

export function FeedEmpty({ children }: { children: ReactNode }) {
  return <div className="m-4 rounded-2xl border border-dashed px-6 py-12 text-center text-muted-foreground">{children}</div>;
}
