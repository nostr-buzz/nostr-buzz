import type { NostrEvent } from '@nostrify/nostrify';
import { useNostr } from '@nostrify/react';
import { Loader2, Repeat2, Undo2 } from 'lucide-react';
import { nip19 } from 'nostr-tools';
import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';

import { AuthorName } from '@/components/chat/UserAvatar';
import { ArticleCard } from '@/components/social/ArticleCard';
import { DeletePostDialog } from '@/components/social/DeletePostDialog';
import { EmojiPackFeedCard } from '@/components/social/EmojiPackCard';
import { PostCard, PostSkeleton } from '@/components/social/PostCard';
import { SocialBlockMenu } from '@/components/social/SocialBlockMenu';
import { Button } from '@/components/ui/button';
import { useVisibleArticles } from '@/hooks/useArticles';
import { useBlockedSet } from '@/hooks/useBlockList';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { acceptSocialEvent, useLiveSocialEvents, useUndeleted } from '@/hooks/useLiveSocialEvents';
import { usePostStats, useSocialRelays, useVisible } from '@/hooks/useSocial';
import { uniqueRelays } from '@/lib/dm/relays';
import { articleRelayHints } from '@/lib/social/articles';
import { feedPack, genericRepost, genericRepostFilters, GENERIC_REPOST, NOTE, REPOST, repostedEvent, repostedId, resolveGenericReposts } from '@/lib/social/notes';
import { EMOJI_PACK_KIND } from '@/lib/social/notificationTarget';

import { t } from '@/lib/i18n';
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
  const [removing, setRemoving] = useState(false);
  return <div className="mx-4 flex items-center gap-2 pt-2 sm:mx-6">
    <Link to={`/${nip19.npubEncode(event.pubkey)}`} className="inline-flex min-w-0 items-center gap-2 rounded-sm text-xs font-semibold text-muted-foreground hover:underline focus-visible:ring-2 focus-visible:ring-ring">
      <Repeat2 aria-hidden="true" className="size-3.5 shrink-0" /> {t('{name} reposted').split('{name}')[0]}<AuthorName pubkey={event.pubkey} className="truncate" />{t('{name} reposted').split('{name}')[1]}
    </Link>
    {user?.pubkey === event.pubkey
      ? <Button type="button" variant="ghost" size="sm" className="ms-auto text-muted-foreground" aria-label={t('Remove your repost')} title={t('Remove your repost')} onClick={() => setRemoving(true)}><Undo2 /></Button>
      : event.pubkey !== originalAuthor && <SocialBlockMenu pubkey={event.pubkey} />}
    {removing && <DeletePostDialog targets={[event]} onClose={() => setRemoving(false)} />}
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
  const packEvents = useMemo(() => [...new Map([...resolved.packs.values()].map(pack => [pack.event.id, pack.event])).values()], [resolved]);
  const packs = useUndeleted(packEvents, relays, near);
  const visible = useVisible(useMemo(() => [...articles.map(article => article.event), ...packs], [articles, packs]));
  const ids = new Set(visible.map(event => event.id));
  return {
    articles: new Map([...resolved.articles].filter(([, article]) => ids.has(article.event.id))),
    packs: new Map([...resolved.packs].filter(([, pack]) => ids.has(pack.event.id))),
    pending: !near || lookup.isLoading,
  };
}

/** Stats are fetched per block of 40 posts, so loading more doesn't refetch the ones above. */
export function FeedChunk({ events }: { events: NostrEvent[] }) {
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
  const { user } = useCurrentUser();
  const blocked = useBlockedSet();
  const notes = useRepostedNotes(events, visited);
  const ids = events.flatMap(event => {
    if (event.kind === NOTE) return [event.id];
    const id = event.kind === REPOST && repostedId(event);
    return id ? [id] : [];
  });
  const stats = usePostStats(ids, visible);
  const reposts = useAddressableReposts(events, visited, blocked);
  return (
    <div ref={element}>
      {events.map(event => {
        if (event.kind === NOTE) return <PostCard key={event.id} event={event} stats={stats} />;
        if (event.kind === EMOJI_PACK_KIND) {
          const pack = !blocked.has(event.pubkey) && feedPack(event);
          return pack ? <EmojiPackFeedCard key={pack.address} pack={pack} /> : null;
        }
        if (event.kind !== REPOST && event.kind !== GENERIC_REPOST) return null;
        const article = reposts.articles.get(event.id);
        const pack = reposts.packs.get(event.id);
        const id = repostedId(event);
        const reference = id ? event.tags.find(([name, value]) => name === 'e' && value === id) : undefined;
        const note = reference && notes.notes.get(reference[1]);
        const original = event.kind === REPOST ? note : article?.event ?? pack?.event;
        if (!original) {
          if ((event.kind === REPOST ? notes : reposts).pending) return <PostSkeleton key={event.id} />;
          if (event.pubkey !== user?.pubkey) return null;
        }
        return <div key={event.id}>
          <RepostHeader event={event} originalAuthor={original?.pubkey} />
          {event.kind === REPOST && note ? <PostCard event={note} stats={stats} relayHints={reference?.[2] ? [reference[2]] : undefined} />
            : article ? <ArticleCard article={article} />
            : pack ? <EmojiPackFeedCard pack={pack} />
            : <p className="border-b px-4 py-3 text-sm text-muted-foreground">{t('Original unavailable')}</p>}
        </div>;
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
      <div aria-busy="true" aria-label={t('Loading posts')}>
        {Array.from({ length: 6 }, (_, index) => (
          <PostSkeleton key={index} />
        ))}
      </div>
    );
  }
  if (events.length === 0 && !hasMore) return <>{empty}</>;

  const chunks: NostrEvent[][] = [];
  // Anchor full blocks at the older end so a new post doesn't remount every card and its dialogs.
  const firstSize = ((events.length - 1) % CHUNK) + 1;
  if (events.length) chunks.push(events.slice(0, firstSize));
  for (let i = firstSize; i < events.length; i += CHUNK) chunks.push(events.slice(i, i + CHUNK));

  return (
    <div>
      {chunks.map((chunk) => (
        <FeedChunk key={chunk[chunk.length - 1].id} events={chunk} />
      ))}
      <div ref={sentinel} className="flex justify-center py-6">
        {loadingMore ? (
          <Loader2 className="size-6 animate-spin text-muted-foreground" aria-label={t('Loading more')} />
        ) : hasMore ? (
          <Button variant="ghost" className="rounded-full" onClick={onMore}>
            {t('Show more')}
          </Button>
        ) : (
          <span className="text-sm text-muted-foreground">{t('You\'re all caught up')}</span>
        )}
      </div>
    </div>
  );
}

export function FeedEmpty({ children }: { children: ReactNode }) {
  return <div className="m-4 rounded-2xl border border-dashed px-6 py-12 text-center text-muted-foreground">{children}</div>;
}
