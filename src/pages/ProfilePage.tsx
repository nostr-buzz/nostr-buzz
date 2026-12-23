import { useSeoMeta } from '@unhead/react';
import { HeaderBack } from '@/components/HeaderBack';
import type { NostrEvent } from '@nostrify/nostrify';
import { Pin, Play } from 'lucide-react';
import { Tabs } from 'radix-ui';
import { useEffect, useMemo, useRef } from 'react';
import { Link, useSearchParams } from 'react-router-dom';

import { ProfileEmojiText } from '@/components/chat/UserAvatar';
import { BlobImage } from '@/components/media/BlobMedia';
import { FeedEmpty, FeedList, RetryButton } from '@/components/social/FeedList';
import { PostCard } from '@/components/social/PostCard';
import { ProfileHeader } from '@/components/social/ProfileHeader';
import { SocialHeader, SocialLayout } from '@/components/social/SocialLayout';
import { SubscriberPosts } from '@/components/social/Subscriptions';
import { Skeleton } from '@/components/ui/skeleton';
import { useAuthor } from '@/hooks/useAuthor';
import { useBack } from '@/hooks/useBack';
import { useIsBlocked } from '@/hooks/useBlockList';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useLikedPosts } from '@/hooks/useLikedPosts';
import { useNote, useProfileFeed } from '@/hooks/useSocial';
import { usePinnedId } from '@/hooks/useLists';
import { useTiers } from '@/hooks/useSubscriptions';
import { displayName, shortNpub } from '@/lib/format';
import { tokenize } from '@/lib/messageParts';
import { imetaMedia } from '@/lib/social/media';
import { contentWarning, isReply, NOTE, postRoute } from '@/lib/social/notes';
import { cn } from '@/lib/utils';

import { t, tf } from '@/lib/i18n';
type Tab = 'posts' | 'replies' | 'reposts' | 'media' | 'likes' | 'exclusive';
const isTab = (value: string | null): value is Tab => value === 'posts' || value === 'replies' || value === 'reposts' || value === 'media' || value === 'likes' || value === 'exclusive';

interface MediaTile { event: NostrEvent; url: string; video: boolean; poster?: string }

/** The photos and videos in someone's posts, newest first, each leading back to its post. */
function mediaTiles(events: readonly NostrEvent[]): MediaTile[] {
  return events.flatMap(event => {
    if (event.kind !== NOTE) return [];
    const media = imetaMedia(event);
    return tokenize(event.content, media.images, media.videos).flatMap((part): MediaTile[] =>
      part.type === 'url' && part.safe && (part.media === 'image' || part.media === 'video')
        ? [{ event, url: part.safe, video: part.media === 'video', poster: media.posters.get(part.value) }]
        : []);
  });
}

function MediaGrid({ tiles }: { tiles: readonly MediaTile[] }) {
  return (
    <ul aria-label={t('Media')} className="grid grid-cols-3 gap-0.5 sm:gap-1">
      {tiles.map(tile => {
        const hidden = contentWarning(tile.event) !== undefined;
        const picture = tile.video ? tile.poster : tile.url;
        return (
          <li key={tile.event.id + tile.url} className="min-w-0">
            <Link to={postRoute(tile.event)} aria-label={tile.video ? t('Video') : t('Photo')}
              className="group relative block aspect-square overflow-hidden bg-muted focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring">
              {picture && <BlobImage src={picture} fallback={<span />} className={cn('size-full', hidden ? 'scale-110 blur-xl' : 'motion-safe:transition-transform motion-safe:group-hover:scale-105')} />}
              {tile.video && (
                <span aria-hidden="true" className="absolute inset-0 grid place-items-center">
                  <span className="grid size-10 place-items-center rounded-full bg-black/55 text-white"><Play className="size-5 fill-current" /></span>
                </span>
              )}
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

/** A person's public profile and posts (like X), inside the social layout. */
export function ProfilePage({ pubkey }: { pubkey: string }) {
  const author = useAuthor(pubkey);
  const { user } = useCurrentUser();
  const back = useBack('/social');
  const blocked = useIsBlocked(user?.pubkey === pubkey ? undefined : pubkey);
  // The tab lives in the address, so Back from a post returns to the same tab.
  const [params, setParams] = useSearchParams();
  const chosen = params.get('tab');
  const tab: Tab = isTab(chosen) ? chosen : 'posts';
  // Posts for subscribers have their own tab on the page of a creator who offers a subscription.
  const { tiers } = useTiers(blocked ? undefined : pubkey);
  const tabs: Tab[] = ['posts', 'replies', 'reposts', 'media', 'likes', ...(tiers.length || tab === 'exclusive' ? ['exclusive' as const] : [])];
  const setTab = (next: Tab) => setParams((current) => {
    const value = new URLSearchParams(current);
    if (next === 'posts') value.delete('tab');
    else value.set('tab', next);
    return value;
  }, { replace: true, preventScrollReset: true });
  const feed = useProfileFeed(pubkey, tab === 'reposts');
  // The posts they liked, newest like first; asked for only once the tab is open.
  const likes = useLikedPosts(pubkey, tab === 'likes' && !blocked);
  const metadata = author.data?.metadata;
  const name = displayName(pubkey, metadata);

  useSeoMeta({
    title: `${name} · nostr.buzz`,
    description: metadata?.about?.slice(0, 160) || tf('Send {name} a private message or a BUZZ on nostr.buzz.', { name }),
  });

  // The post they pinned sits above their posts, and not a second time among them.
  const pinnedId = usePinnedId(pubkey);
  const pinnedNote = useNote(blocked ? undefined : pinnedId).data;
  const pinned = pinnedNote && pinnedNote.pubkey === pubkey && tab === 'posts' ? pinnedNote : undefined;
  const events = useMemo(() => feed.events.filter((event) => (tab === 'replies' ? isReply(event) : !isReply(event)) && event.id !== pinned?.id), [feed.events, tab, pinned?.id]);
  const tiles = useMemo(() => tab === 'media' ? mediaTiles(feed.events) : [], [feed.events, tab]);
  const found = tab === 'media' ? tiles.length : events.length;

  // Someone who mostly replies can fill a page with no posts (or the other way round): fetch on a
  // few more pages so the tab isn't empty while there is more to load.
  const pages = feed.data?.pages.length ?? 0;
  const { hasNextPage, isFetchingNextPage, isLoading, fetchNextPage } = feed;
  useEffect(() => {
    if (tab !== 'likes' && found < (tab === 'media' ? 12 : 5) && hasNextPage && !isFetchingNextPage && !isLoading && pages < 6) void fetchNextPage();
  }, [found, tab, hasNextPage, isFetchingNextPage, isLoading, pages, fetchNextPage]);
  // The media grid asks for older posts as its end nears.
  const gridEnd = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const element = gridEnd.current;
    if (!element || tab !== 'media' || !hasNextPage || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting) && !isFetchingNextPage) void fetchNextPage();
    }, { rootMargin: '600px', scrollMargin: '600px' });
    observer.observe(element);
    return () => observer.disconnect();
  }, [tab, hasNextPage, isFetchingNextPage, fetchNextPage, tiles.length]);
  return (
    <SocialLayout>
      <SocialHeader>
        <div className="flex h-14 items-center gap-2 px-2">
          <HeaderBack onClick={back} />
          <div className="min-w-0">
            <h1 className="truncate font-display text-xl leading-tight font-bold" dir="auto">
              <ProfileEmojiText text={name} tags={author.data?.event?.tags} />
            </h1>
            <p className="truncate text-xs text-muted-foreground">{shortNpub(pubkey)}</p>
          </div>
        </div>
      </SocialHeader>

      {/* Only while the first try runs: someone with no profile yet (every new user) gets the header at once after that. */}
      {author.isLoading && !metadata && author.failureCount === 0 ? (
        <div>
          <Skeleton className="aspect-[3/1] w-full rounded-none" />
          <div className="space-y-3 px-4 pb-4">
            <Skeleton className="-mt-10 size-20 rounded-full ring-4 ring-background sm:-mt-16 sm:size-32" />
            <Skeleton className="h-6 w-48" />
            <Skeleton className="h-4 w-32" />
            <Skeleton className="h-4 w-full" />
          </div>
        </div>
      ) : (
        <ProfileHeader pubkey={pubkey} variant="page" />
      )}

      <Tabs.Root value={tab} onValueChange={(value) => {
        if (isTab(value)) setTab(value);
      }}>
        <Tabs.List aria-label={t('Profile')} className="sticky top-0 md:top-[calc(3.5rem+env(safe-area-inset-top))] z-[9] page-tabs mt-4 border-b bg-card/95 px-4 pb-2 backdrop-blur-md sm:px-6">
          {tabs.map((key) => (
            <Tabs.Trigger key={key} value={key}>
              {key === 'posts' ? t('Posts') : key === 'replies' ? t('Replies') : key === 'reposts' ? t('Reposts') : key === 'media' ? t('Media') : key === 'likes' ? t('Likes') : t('Exclusive')}
            </Tabs.Trigger>
          ))}
        </Tabs.List>

        <Tabs.Content value={tab} className="focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring">
          {pinned && (
            <section aria-label={t('Pinned')}>
              <p className="flex items-center gap-2 px-4 pt-3 text-sm font-medium text-muted-foreground"><Pin aria-hidden="true" className="size-4" />{t('Pinned')}</p>
              <PostCard event={pinned} />
            </section>
          )}
          {tab === 'exclusive' ? <SubscriberPosts pubkey={pubkey} /> : tab === 'likes' ? <FeedList
            key="likes"
            events={likes.events}
            loading={likes.isLoading}
            hasMore={!!likes.hasNextPage}
            loadingMore={likes.isFetchingNextPage}
            onMore={() => {
              if (likes.hasNextPage && !likes.isFetchingNextPage) void likes.fetchNextPage();
            }}
            onRefresh={blocked ? undefined : () => likes.refetch()}
            failed={likes.isError}
            empty={<FeedEmpty>
              <p>{blocked ? t('You blocked this person.') : t('No likes yet.')}</p>
              {!blocked && <RetryButton onRetry={() => likes.refetch()} />}
            </FeedEmpty>}
          /> : tab === 'media' ? (
            blocked ? <FeedEmpty>{t('You blocked this person.')}</FeedEmpty>
              : tiles.length ? <><MediaGrid tiles={tiles} /><div ref={gridEnd} className="h-px" /></>
              : feed.isLoading || feed.isFetchingNextPage ? (
                <div aria-hidden="true" className="grid grid-cols-3 gap-0.5 sm:gap-1">
                  {Array.from({ length: 9 }, (_, index) => <Skeleton key={index} className="aspect-square rounded-none" />)}
                </div>
              ) : (
                <FeedEmpty>
                  <p>{feed.isError ? t('Could not load') : t('No media yet.')}</p>
                  <RetryButton onRetry={() => feed.refetch()} />
                </FeedEmpty>
              )
          ) : <FeedList
            key={tab}
            events={events}
            loading={feed.isLoading}
            hasMore={!!feed.hasNextPage}
            loadingMore={feed.isFetchingNextPage}
            onMore={() => {
              if (feed.hasNextPage && !feed.isFetchingNextPage) void feed.fetchNextPage();
            }}
            onRefresh={blocked ? undefined : () => feed.refetch()}
            failed={feed.isError}
            empty={<FeedEmpty>
              <p>{blocked ? t('You blocked this person.') : tab === 'replies' ? t('No replies yet.') : tab === 'reposts' ? t('No reposts yet.') : t('No posts yet.')}</p>
              {!blocked && <RetryButton onRetry={() => feed.refetch()} />}
            </FeedEmpty>}
          />}
        </Tabs.Content>
      </Tabs.Root>
    </SocialLayout>
  );
}
