import { useSeoMeta } from '@unhead/react';
import { Tabs } from 'radix-ui';
import { useSearchParams } from 'react-router-dom';

import { AccountMenu } from '@/components/auth/AccountMenu';
import { KeyBackupBanner } from '@/components/auth/KeyBackup';
import { AppSwitcher } from '@/components/social/AppSwitcher';
import { FeedEmpty, FeedList } from '@/components/social/FeedList';
import { GetStartedCard } from '@/components/social/GetStartedCard';
import { PostComposer } from '@/components/social/PostComposer';
import { WrappedCard } from '@/components/social/WrappedCard';
import { SocialHeader } from '@/components/social/SocialLayout';
import { Button } from '@/components/ui/button';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useFollowedTopics } from '@/hooks/useLists';
import { type FeedMode, useFeed, useTopicsFeed } from '@/hooks/useSocial';
import { HOME_COMPOSER_ID } from '@/lib/social/homeComposer';
import { cn } from '@/lib/utils';

import { t } from '@/lib/i18n';

type HomeMode = FeedMode | 'topics';
const HOLD_NEW = 'top-[calc(env(safe-area-inset-top)+6.75rem)]';

/** Following or Global. */
function Timeline({ mode, onExplore }: { mode: FeedMode; onExplore: () => void }) {
  const feed = useFeed(mode);
  return (
    <FeedList
      key={mode}
      holdNew={{ className: HOLD_NEW, id: mode }}
      events={feed.events}
      loading={feed.isLoading || (mode === 'following' && feed.isPending)}
      hasMore={!!feed.hasNextPage}
      loadingMore={feed.isFetchingNextPage}
      onMore={() => {
        if (feed.hasNextPage && !feed.isFetchingNextPage) void feed.fetchNextPage();
      }}
      empty={
        mode === 'following' && feed.followsCount === 0 ? (
          <FeedEmpty>
            <p className="font-semibold text-foreground">{t('Your timeline is empty')}</p>
            <p className="mt-1">{t('Follow people to see their posts here.')}</p>
            <Button className="mt-4 rounded-full" onClick={onExplore}>
              {t('Explore Global')}
            </Button>
          </FeedEmpty>
        ) : (
          <FeedEmpty>{t('No posts yet. Check your relays or try again in a moment.')}</FeedEmpty>
        )
      }
    />
  );
}

/** Posts with the hashtags the user follows. */
function TopicsTimeline({ tags }: { tags: string[] }) {
  const feed = useTopicsFeed(tags);
  return (
    <FeedList
      key="topics"
      holdNew={{ className: HOLD_NEW, id: 'topics' }}
      events={feed.events}
      loading={feed.isLoading}
      hasMore={!!feed.hasNextPage}
      loadingMore={feed.isFetchingNextPage}
      onMore={() => {
        if (feed.hasNextPage && !feed.isFetchingNextPage) void feed.fetchNextPage();
      }}
      empty={<FeedEmpty>{t('No posts with your topics yet.')}</FeedEmpty>}
    />
  );
}

export default function SocialHome() {
  const { user } = useCurrentUser();
  const topics = useFollowedTopics();
  // The timeline lives in the address, so Back from a post returns to the same one.
  const [params, setParams] = useSearchParams();
  const asked = params.get('feed');
  const chosen: HomeMode = asked === 'global' || asked === 'topics' ? asked : 'following';
  const setChosen = (next: HomeMode) => setParams((current) => {
    const value = new URLSearchParams(current);
    if (next === 'following') value.delete('feed');
    else value.set('feed', next);
    return value;
  }, { replace: true, preventScrollReset: true });
  const mode: HomeMode = !user ? 'global' : chosen === 'topics' && !topics.length ? 'following' : chosen;

  useSeoMeta({ title: t('Home · nostr.buzz'), description: t('Posts from people you follow on Nostr.') });

  const tabs: { key: HomeMode; label: string }[] = [
    ...(user ? [{ key: 'following' as const, label: t('Following') }] : []),
    ...(user && topics.length ? [{ key: 'topics' as const, label: t('Topics') }] : []),
    { key: 'global', label: t('Global') },
  ];

  return (
    <>
      <SocialHeader>
        <div className="flex h-14 items-center justify-between gap-3 px-4 sm:px-6">
          <h1 className="font-display text-xl font-bold max-md:sr-only">{t('Home')}</h1>
          <AppSwitcher current="social" className="min-h-11 md:hidden" />
          {user && <div className="md:hidden"><AccountMenu /></div>}
        </div>
      </SocialHeader>

      <section
        id={HOME_COMPOSER_ID}
        aria-label={t('New post')}
        tabIndex={-1}
        className="scroll-mt-[calc(3.5rem+env(safe-area-inset-top))] border-b focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
      >
        <PostComposer
          className={cn(
            'border-0 px-4 py-4 sm:px-6',
            user && '[&>div:last-child]:ms-0 sm:[&>div:last-child]:ms-[3.25rem] [&_textarea]:min-h-16 [&_textarea]:text-xl',
          )}
        />
      </section>

      {user && <div className="border-b pt-3 empty:hidden"><KeyBackupBanner /></div>}
      {user && <GetStartedCard key={user.pubkey} pubkey={user.pubkey} />}
      {user && <WrappedCard key={`wrapped-${user.pubkey}`} pubkey={user.pubkey} />}

      <Tabs.Root value={mode} onValueChange={(value) => {
        if (value === 'following' || value === 'global' || value === 'topics') {
          setChosen(value);
          window.scrollTo({ top: 0 });
        }
      }}>
        <Tabs.List aria-label={t('Timeline')} className="sticky top-[calc(3.5rem+env(safe-area-inset-top))] z-[9] page-tabs border-b bg-card/95 px-4 pb-2 backdrop-blur-md sm:px-6">
          {tabs.map((tab) => (
            <Tabs.Trigger key={tab.key} value={tab.key}>
              {tab.label}
            </Tabs.Trigger>
          ))}
        </Tabs.List>

        <Tabs.Content value={mode} className="focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring">
          {mode === 'topics'
            ? <TopicsTimeline tags={topics} />
            : <Timeline mode={mode} onExplore={() => setChosen('global')} />}
        </Tabs.Content>
      </Tabs.Root>
    </>
  );
}
