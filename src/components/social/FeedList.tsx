import type { NostrEvent } from '@nostrify/nostrify';
import { Loader2 } from 'lucide-react';
import { type ReactNode, useEffect, useRef, useState } from 'react';

import { FeedItem, PostSkeleton } from '@/components/social/PostCard';
import { Button } from '@/components/ui/button';
import { usePostStats } from '@/hooks/useSocial';
import { REPOST, repostedEvent, repostedId } from '@/lib/social/notes';

const CHUNK = 40;

/** The post whose counters are shown: the reposted one for a repost. */
const statsId = (event: NostrEvent) => (event.kind === REPOST ? (repostedEvent(event)?.id ?? repostedId(event) ?? event.id) : event.id);

/** Stats are fetched per block of 40 posts, so loading more doesn't refetch the ones above. */
function FeedChunk({ events }: { events: NostrEvent[] }) {
  const element = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(typeof IntersectionObserver === 'undefined');
  useEffect(() => {
    if (!element.current || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(([entry]) => setVisible(entry.isIntersecting), { rootMargin: '600px' });
    observer.observe(element.current);
    return () => observer.disconnect();
  }, []);
  const stats = usePostStats(events.map(statsId), visible);
  return (
    <div ref={element}>
      {events.map((event) => (
        <FeedItem key={event.id} event={event} stats={stats} />
      ))}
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
