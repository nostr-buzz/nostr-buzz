import { useSeoMeta } from '@unhead/react';
import { HeaderBack } from '@/components/HeaderBack';
import { Loader2, Pin, Plus } from 'lucide-react';
import { Tabs } from 'radix-ui';
import { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';

import { ProfileEmojiText, UserAvatar } from '@/components/chat/UserAvatar';
import { ArticleListSkeleton, FeedSkeleton } from '@/components/loading/ContentSkeletons';
import { ArticleCard } from '@/components/social/ArticleCard';
import { FeedEmpty, FeedList, RetryButton } from '@/components/social/FeedList';
import { MediaTiles, MediaTilesSkeleton } from '@/components/social/MediaTiles';
import { PostCard } from '@/components/social/PostCard';
import { PostComposer } from '@/components/social/PostComposer';
import { ProfileHeader } from '@/components/social/ProfileHeader';
import { ProfileSidebar } from '@/components/social/ProfileSidebar';
import { SocialHeader, SocialLayout } from '@/components/social/SocialLayout';
import { SubscriberPosts } from '@/components/social/Subscriptions';
import { Button } from '@/components/ui/button';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Skeleton } from '@/components/ui/skeleton';
import { useArticles } from '@/hooks/useArticles';
import { useNickname } from '@/hooks/useContactNote';
import { useAuthor } from '@/hooks/useAuthor';
import { useBack } from '@/hooks/useBack';
import { useIsBlocked } from '@/hooks/useBlockList';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useLikedPosts } from '@/hooks/useLikedPosts';
import { useNote, usePostStats, useProfileFeed } from '@/hooks/useSocial';
import { usePinnedId } from '@/hooks/useLists';
import { useTiers } from '@/hooks/useSubscriptions';
import { useFilterFeed } from '@/hooks/useFilterFeed';
import { useProfileMedia } from '@/hooks/useProfileMedia';
import { useProfileTabs } from '@/hooks/useProfileTabs';
import { useProfileTheme, useVisitTheme } from '@/hooks/useThemes';
import { useWall } from '@/hooks/useWall';
import { displayName, publicName, shortNpub } from '@/lib/format';
import type { FeedVariable, ProfileTab } from '@/lib/social/feedFilter';
import { isReply } from '@/lib/social/notes';
import { cn } from '@/lib/utils';

import { t, tf } from '@/lib/i18n';
import { lazy } from '@/lib/lazy';
const ProfileTabsDialog = lazy(() => import('@/components/social/ProfileTabsDialog').then((module) => ({ default: module.ProfileTabsDialog })));

const TABS = ['posts', 'replies', 'media', 'articles', 'likes', 'wall', 'reposts', 'exclusive'] as const;
type Tab = (typeof TABS)[number];
const isTab = (value: string | null): value is Tab => TABS.some((tab) => tab === value);

const LABELS: Record<Tab, string> = {
  posts: t('Posts'), replies: t('Replies'), media: t('Media'), articles: t('Articles'), likes: t('Likes'), wall: t('Wall'), reposts: t('Reposts'), exclusive: t('Exclusive'),
};

/** The address of a tab the person made themselves: its name after a mark none of ours has. */
const ownTab = (label: string) => `~${label}`;

/** A tab the person made: the posts that match what they asked for. */
function OwnTab({ tab, pubkey, variables }: { tab: ProfileTab; pubkey: string; variables: FeedVariable[] }) {
  const feed = useFilterFeed(tab.filter, pubkey, variables);
  return (
    <FeedList
      events={feed.events}
      loading={feed.isLoading}
      hasMore={!!feed.hasNextPage}
      loadingMore={feed.isFetchingNextPage}
      onMore={() => {
        if (feed.hasNextPage && !feed.isFetchingNextPage) void feed.fetchNextPage();
      }}
      onRefresh={() => feed.refetch()}
      failed={feed.isError}
      empty={<FeedEmpty><p>{t('Nothing here yet.')}</p><RetryButton onRetry={() => feed.refetch()} /></FeedEmpty>}
    />
  );
}

/** The articles someone wrote, newest first. */
function ArticlesTab({ pubkey }: { pubkey: string }) {
  const { articles, isLoading, isError, hasNextPage, isFetchingNextPage, fetchNextPage, refetch } = useArticles(pubkey);
  if (isLoading) return <ArticleListSkeleton />;
  if (!articles.length) return <FeedEmpty><p>{isError ? t('Could not load') : t('No articles yet.')}</p><RetryButton onRetry={() => refetch()} /></FeedEmpty>;
  return (
    <>
      {articles.map((article) => <ArticleCard key={article.event.id} article={article} />)}
      {hasNextPage && (
        <div className="flex justify-center py-6">
          <Button variant="ghost" className="rounded-full" disabled={isFetchingNextPage} onClick={() => void fetchNextPage()}>
            {isFetchingNextPage && <Loader2 className="motion-safe:animate-spin" />}{t('Show more')}
          </Button>
        </div>
      )}
    </>
  );
}

/** What people wrote on this profile, with a place to write. */
function WallTab({ pubkey, name }: { pubkey: string; name: string }) {
  const { user } = useCurrentUser();
  const wall = useWall(pubkey);
  const stats = usePostStats(wall.events.map((event) => event.id));
  return (
    <>
      {user && <PostComposer wall={{ pubkey, name }} className="border-b" />}
      {wall.isLoading && !wall.events.length ? <FeedSkeleton />
        : wall.events.length ? wall.events.map((event) => <PostCard key={event.id} event={event} stats={stats} />)
        : <FeedEmpty>{t('Nothing on the wall yet.')}</FeedEmpty>}
    </>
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
  const own = useProfileTabs(blocked ? undefined : pubkey);
  const opened = own.tabs.find(({ label }) => ownTab(label) === chosen);
  // A link to one of their own tabs waits for the list rather than opening Posts first.
  const awaited = !opened && !!chosen?.startsWith('~') && own.isLoading;
  const tab: Tab | 'own' = opened || awaited ? 'own' : isTab(chosen) ? chosen : 'posts';
  const mine = user?.pubkey === pubkey;
  const [arranging, setArranging] = useState(false);
  // Posts for subscribers have their own tab on the page of a creator who offers a subscription.
  const { tiers } = useTiers(blocked ? undefined : pubkey);
  const tabs = TABS.filter((key) => key !== 'exclusive' || tiers.length > 0 || tab === 'exclusive');
  const setTab = (next: string) => setParams((current) => {
    const value = new URLSearchParams(current);
    if (next === 'posts') value.delete('tab');
    else value.set('tab', next);
    return value;
  }, { replace: true, preventScrollReset: true });
  const feed = useProfileFeed(pubkey, tab === 'reposts');
  // The posts they liked, newest like first; asked for only once the tab is open.
  const likes = useLikedPosts(pubkey, tab === 'likes' && !blocked);
  const metadata = author.data?.metadata;
  const name = useNickname(pubkey) ?? displayName(pubkey, metadata);
  // The page's title goes with a shared link.
  const realName = publicName(pubkey, metadata);

  useSeoMeta({
    title: `${realName} · nostr.buzz`,
    description: metadata?.about?.slice(0, 160) || tf('Send {name} a private message or a BUZZ on nostr.buzz.', { name: realName }),
  });

  // The post they pinned sits above their posts, and not a second time among them.
  const pinnedId = usePinnedId(pubkey);
  const pinnedNote = useNote(blocked ? undefined : pinnedId).data;
  const pinned = pinnedNote && pinnedNote.pubkey === pubkey && tab === 'posts' ? pinnedNote : undefined;
  const events = useMemo(() => feed.events.filter((event) => (tab === 'replies' ? isReply(event) : !isReply(event)) && event.id !== pinned?.id), [feed.events, tab, pinned?.id]);
  // Drawn in the look they chose, like the rest of the page around them.
  useVisitTheme(useProfileTheme(blocked ? undefined : pubkey).theme);
  const media = useProfileMedia(pubkey, tab === 'media' && !blocked);
  const { tiles } = media;
  const found = events.length;

  // Someone who mostly replies can fill a page with no posts (or the other way round): fetch on a
  // few more pages so the tab isn't empty while there is more to load.
  const ownFeed = tab === 'posts' || tab === 'replies' || tab === 'reposts';
  const pages = feed.data?.pages.length ?? 0;
  const { hasNextPage, isFetchingNextPage, isLoading, fetchNextPage } = feed;
  useEffect(() => {
    if (ownFeed && found < 5 && hasNextPage && !isFetchingNextPage && !isLoading && pages < 6) void fetchNextPage();
  }, [found, tab, ownFeed, hasNextPage, isFetchingNextPage, isLoading, pages, fetchNextPage]);
  // The media grid asks for older posts as its end nears.
  const { hasNextPage: moreMedia, isFetchingNextPage: loadingMedia, fetchNextPage: nextMedia } = media;
  const gridEnd = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const element = gridEnd.current;
    if (!element || tab !== 'media' || !moreMedia || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting) && !loadingMedia) void nextMedia();
    }, { rootMargin: '600px', scrollMargin: '600px' });
    observer.observe(element);
    return () => observer.disconnect();
  }, [tab, moreMedia, loadingMedia, nextMedia, tiles.length]);

  // Once the name under the banner has gone up, the bar shows their photo beside it.
  const nameLine = useRef<HTMLHeadingElement>(null);
  const [nameGone, setNameGone] = useState(false);
  const headerShown = !(author.isLoading && !metadata && author.failureCount === 0);
  useEffect(() => {
    const element = nameLine.current;
    if (!element || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(([entry]) => setNameGone(!entry.isIntersecting && entry.boundingClientRect.height > 0 && entry.boundingClientRect.top < 100), { rootMargin: '-56px 0px 0px' });
    observer.observe(element);
    return () => observer.disconnect();
  }, [headerShown, pubkey]);
  // On a narrow screen the tabs scroll: the open one is brought into view.
  const tabList = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const open = tabList.current?.querySelector<HTMLElement>('[aria-selected="true"]');
    const viewport = open?.closest('[data-scroll-viewport]');
    if (!open || !viewport) return;
    const box = viewport.getBoundingClientRect();
    const item = open.getBoundingClientRect();
    if (item.left < box.left || item.right > box.right) viewport.scrollBy({ left: item.left + item.width / 2 - box.left - box.width / 2 });
  }, [tab, opened]);

  return (
    <SocialLayout aside={<ProfileSidebar pubkey={pubkey} />}>
      <SocialHeader>
        <div className="flex h-14 items-center gap-2 px-2">
          <HeaderBack onClick={back} />
          <div aria-hidden="true" className={cn('shrink-0 overflow-hidden motion-safe:transition-[width,margin,opacity] motion-safe:duration-200', nameGone ? 'w-9 opacity-100' : '-me-2 w-0 opacity-0')}>
            <UserAvatar pubkey={pubkey} className="size-9" />
          </div>
          <div className="min-w-0">
            <h1 className="truncate font-display text-xl leading-tight font-bold" dir="auto">
              <ProfileEmojiText text={name} tags={author.data?.event?.tags} />
            </h1>
            <p className="truncate text-xs text-muted-foreground">{shortNpub(pubkey)}</p>
          </div>
        </div>
      </SocialHeader>

      {/* Only while the first try runs: someone with no profile yet (every new user) gets the header at once after that. */}
      {!headerShown ? (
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
        <ProfileHeader pubkey={pubkey} variant="page" nameRef={nameLine} />
      )}

      <Tabs.Root value={opened ? ownTab(opened.label) : tab} onValueChange={setTab}>
        <div className="sticky top-0 z-[15] mt-4 flex items-center border-b bg-card/95 backdrop-blur-md md:top-[calc(3.5rem+env(safe-area-inset-top))]">
          <ScrollArea axis="x" className="min-w-0 flex-1">
            <Tabs.List ref={tabList} aria-label={t('Profile')} className="page-tabs w-full min-w-max px-2 sm:px-4">
              {tabs.map((key) => <Tabs.Trigger key={key} value={key} className="px-2.5 whitespace-nowrap">{LABELS[key]}</Tabs.Trigger>)}
              {own.tabs.map(({ label }) => <Tabs.Trigger key={ownTab(label)} value={ownTab(label)} className="px-2.5 whitespace-nowrap"><span dir="auto" className="max-w-40 shrink-0 truncate">{label}</span></Tabs.Trigger>)}
            </Tabs.List>
          </ScrollArea>
          {mine && <Button type="button" variant="ghost" size="icon" className="me-1 shrink-0 rounded-full text-muted-foreground pointer-coarse:size-11" aria-label={t('Profile tabs')} title={t('Profile tabs')} onClick={() => setArranging(true)}><Plus /></Button>}
        </div>

        <Tabs.Content value={opened ? ownTab(opened.label) : tab} className="focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring">
          {pinned && (
            <section aria-label={t('Pinned')}>
              <p className="flex items-center gap-2 px-4 pt-3 text-sm font-medium text-muted-foreground"><Pin aria-hidden="true" className="size-4" />{t('Pinned')}</p>
              <PostCard event={pinned} />
            </section>
          )}
          {tab === 'own' ? opened ? <OwnTab key={opened.json} tab={opened} pubkey={pubkey} variables={own.variables} /> : <FeedSkeleton />
            : tab === 'exclusive' ? <SubscriberPosts pubkey={pubkey} />
            : blocked && (tab === 'articles' || tab === 'wall') ? <FeedEmpty>{t('You blocked this person.')}</FeedEmpty>
            : tab === 'articles' ? <ArticlesTab key={pubkey} pubkey={pubkey} />
            : tab === 'wall' ? <WallTab key={pubkey} pubkey={pubkey} name={name} />
            : tab === 'likes' ? <FeedList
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
              : tiles.length ? <><MediaTiles tiles={tiles} row={9} className="p-1" /><div ref={gridEnd} className="h-px" /></>
              : media.isLoading ? (
                <MediaTilesSkeleton row={9} className="p-1" />
              ) : (
                <FeedEmpty>
                  <p>{media.isError ? t('Could not load') : t('No media yet.')}</p>
                  <RetryButton onRetry={() => media.refetch()} />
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
      {arranging && <Suspense fallback={null}><ProfileTabsDialog pubkey={pubkey} onClose={() => setArranging(false)} /></Suspense>}
    </SocialLayout>
  );
}
