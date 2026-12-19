import { useSeoMeta } from '@unhead/react';
import { ArrowLeft } from 'lucide-react';
import { Tabs } from 'radix-ui';
import { useEffect, useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';

import { ProfileEmojiText } from '@/components/chat/UserAvatar';
import { FeedEmpty, FeedList, RetryButton } from '@/components/social/FeedList';
import { ProfileHeader } from '@/components/social/ProfileHeader';
import { SocialHeader, SocialLayout } from '@/components/social/SocialLayout';
import { SubscriberPosts } from '@/components/social/Subscriptions';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { useAuthor } from '@/hooks/useAuthor';
import { useBack } from '@/hooks/useBack';
import { useIsBlocked } from '@/hooks/useBlockList';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useProfileFeed } from '@/hooks/useSocial';
import { useTiers } from '@/hooks/useSubscriptions';
import { displayName, shortNpub } from '@/lib/format';
import { isReply } from '@/lib/social/notes';

import { t, tf } from '@/lib/i18n';
type Tab = 'posts' | 'replies' | 'reposts' | 'exclusive';

/** A person's public profile and posts (like X), inside the social layout. */
export function ProfilePage({ pubkey }: { pubkey: string }) {
  const author = useAuthor(pubkey);
  const { user } = useCurrentUser();
  const back = useBack('/social');
  const blocked = useIsBlocked(user?.pubkey === pubkey ? undefined : pubkey);
  // The tab lives in the address, so Back from a post returns to the same tab.
  const [params, setParams] = useSearchParams();
  const chosen = params.get('tab');
  const tab: Tab = chosen === 'replies' || chosen === 'reposts' || chosen === 'exclusive' ? chosen : 'posts';
  // Posts for subscribers have their own tab on the page of a creator who offers a subscription.
  const { tiers } = useTiers(blocked ? undefined : pubkey);
  const tabs: Tab[] = ['posts', 'replies', 'reposts', ...(tiers.length || tab === 'exclusive' ? ['exclusive' as const] : [])];
  const setTab = (next: Tab) => setParams((current) => {
    const value = new URLSearchParams(current);
    if (next === 'posts') value.delete('tab');
    else value.set('tab', next);
    return value;
  }, { replace: true, preventScrollReset: true });
  const feed = useProfileFeed(pubkey, tab === 'reposts');
  const metadata = author.data?.metadata;
  const name = displayName(pubkey, metadata);

  useSeoMeta({
    title: `${name} · nostr.buzz`,
    description: metadata?.about?.slice(0, 160) || tf('Send {name} a private message or a BUZZ on nostr.buzz.', { name }),
  });

  const events = useMemo(() => feed.events.filter((event) => (tab === 'replies' ? isReply(event) : !isReply(event))), [feed.events, tab]);

  // Someone who mostly replies can fill a page with no posts (or the other way round): fetch on a
  // few more pages so the tab isn't empty while there is more to load.
  const pages = feed.data?.pages.length ?? 0;
  const { hasNextPage, isFetchingNextPage, isLoading, fetchNextPage } = feed;
  useEffect(() => {
    if (events.length < 5 && hasNextPage && !isFetchingNextPage && !isLoading && pages < 6) void fetchNextPage();
  }, [events.length, hasNextPage, isFetchingNextPage, isLoading, pages, fetchNextPage]);
  return (
    <SocialLayout>
      <SocialHeader>
        <div className="flex h-14 items-center gap-2 px-2">
          <Button variant="ghost" size="icon" className="shrink-0 rounded-full pointer-coarse:size-11" aria-label={t('Back')} onClick={back}>
            <ArrowLeft className="size-5" />
          </Button>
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
        if (value === 'posts' || value === 'replies' || value === 'reposts' || value === 'exclusive') setTab(value);
      }}>
        <Tabs.List aria-label={t('Profile')} className="sticky top-0 md:top-[calc(3.5rem+env(safe-area-inset-top))] z-[9] page-tabs mt-4 border-b bg-card/95 px-4 pb-2 backdrop-blur-md sm:px-6">
          {tabs.map((key) => (
            <Tabs.Trigger key={key} value={key}>
              {key === 'posts' ? t('Posts') : key === 'replies' ? t('Replies') : key === 'reposts' ? t('Reposts') : t('Exclusive')}
            </Tabs.Trigger>
          ))}
        </Tabs.List>

        <Tabs.Content value={tab} className="focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring">
          {tab === 'exclusive' ? <SubscriberPosts pubkey={pubkey} /> : <FeedList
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
