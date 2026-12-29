import { ScrollArea } from '@/components/ui/scroll-area';
import { useSeoMeta } from '@unhead/react';
import { Bell, Loader2, Plus, RefreshCw, Zap } from 'lucide-react';
import { Tabs } from 'radix-ui';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';

import { pageScrollSurface } from '@/lib/keptPages';
import { HeaderSearchButton } from '@/components/HeaderSearchButton';
import { AccountMenu } from '@/components/auth/AccountMenu';
import { AndroidUpdateBanner } from '@/components/AndroidUpdate';
import { KeyBackupBanner } from '@/components/auth/KeyBackup';
import { HiveIcon } from '@/components/brand/HiveIcon';
import { FeedEmpty, FeedList, RetryButton } from '@/components/social/FeedList';
import { FeedsDialog } from '@/components/social/FeedsDialog';
import { GetStartedCard } from '@/components/social/GetStartedCard';
import { GuestWelcome } from '@/components/social/GuestWelcome';
import { PostComposer } from '@/components/social/PostComposer';
import { TodayCard } from '@/components/social/TodayCard';
import { WhoToFollow } from '@/components/social/WhoToFollow';
import { WrappedCard } from '@/components/social/WrappedCard';
import { SocialHeader } from '@/components/social/SocialLayout';
import { Button } from '@/components/ui/button';
import { useChatSettings } from '@/hooks/useChatSettings';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { FeedProblem, useDvmFeed } from '@/hooks/useDvmFeeds';
import { useFilterFeed } from '@/hooks/useFilterFeed';
import { useFollowedTopics } from '@/hooks/useLists';
import { useSortedFeed } from '@/hooks/useSortedFeed';
import { useSectionCounts } from '@/hooks/useSectionCounts';
import { type FeedMode, useFeed, useTopicsFeed } from '@/hooks/useSocial';
import type { SavedFeed } from '@/lib/social/dvmFeeds';
import { type OwnFeed, readFeedFilter } from '@/lib/social/feedFilter';
import { HOME_COMPOSER_ID } from '@/lib/social/homeComposer';
import { cn } from '@/lib/utils';

import { locale, t, tf } from '@/lib/i18n';
import { invoiceSats } from '@/lib/wallet/bolt11';
import { PayInvoiceDialog } from '@/components/wallet/PayInvoiceDialog';

/**
 * Phones have no rail, so the activity counted on the Hive tab gets its own way in here. The
 * count is the tab's: new notifications and badges, both listed under All.
 */
function NotificationsButton() {
  const count = useSectionCounts().social;
  const label = t('Notifications');
  return (
    <Button asChild variant="ghost" size="icon" className="relative size-11 shrink-0 rounded-full bg-muted hover:bg-accent md:hidden">
      <Link to="/social/notifications" title={label} aria-label={count ? tf('{label} ({n} new)', { label, n: count }) : label}>
        <Bell aria-hidden="true" className="size-5" />
        {count > 0 && (
          <span aria-hidden="true" className="absolute -end-1 -top-1 min-w-5 rounded-full bg-primary px-1 text-center text-[11px] leading-5 font-bold text-primary-foreground ring-2 ring-card">
            {count > 99 ? '99+' : count}
          </span>
        )}
      </Link>
    </Button>
  );
}

/** 'following', 'popular', 'global', 'topics', a saved custom feed's address, or the id of one the person made. */
type HomeMode = string;
const HOLD_NEW = 'under-top-bar [--under:3.25rem] top-[3.25rem] md:top-[calc(env(safe-area-inset-top)+6.75rem)]';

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
      onRefresh={() => feed.refetch()}
      failed={feed.isError}
      empty={
        mode === 'following' && feed.followsCount === 0 ? (
          <FeedEmpty>
            <p className="font-semibold text-foreground">{t('Your timeline is empty')}</p>
            <p className="mt-1">{t('Follow people to see their posts here.')}</p>
            <Button className="mt-4 rounded-full" onClick={onExplore}>
              {t('See popular posts')}
            </Button>
          </FeedEmpty>
        ) : (
          // Relays that time out look like an empty feed; the query keeps that forever, so give a way out.
          <FeedEmpty>
            <p>{t('No posts yet. Check your relays or try again in a moment.')}</p>
            <RetryButton onRetry={() => feed.refetch()} />
          </FeedEmpty>
        )
      }
    />
  );
}

/** What everyone is reacting to, talk and pictures together. */
function PopularTimeline() {
  const feed = useSortedFeed('hot');
  return (
    <FeedList
      events={feed.events}
      loading={feed.isLoading}
      hasMore={false}
      loadingMore={false}
      onMore={() => undefined}
      onRefresh={() => feed.refetch()}
      failed={feed.isError}
      empty={<FeedEmpty><p>{t('No posts yet. Check your relays or try again in a moment.')}</p><RetryButton onRetry={() => feed.refetch()} /></FeedEmpty>}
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
      onRefresh={() => feed.refetch()}
      failed={feed.isError}
      empty={<FeedEmpty><p>{t('No posts with your topics yet.')}</p><RetryButton onRetry={() => feed.refetch()} /></FeedEmpty>}
    />
  );
}

/** A feed the person put together. */
function OwnTimeline({ feed: { id, filter: json } }: { feed: OwnFeed }) {
  const { user } = useCurrentUser();
  const filter = useMemo(() => readFeedFilter(json), [json]);
  const feed = useFilterFeed(filter, user?.pubkey);
  return (
    <FeedList
      holdNew={{ className: HOLD_NEW, id: `${id}:${json}` }}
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

/** An invoice's amount; one that can't be read shows 0 and is refused when opened. */
function satsOf(invoice: string): number {
  try { return invoiceSats(invoice); } catch { return 0; }
}

/** A custom feed: the posts its service picked, asked for again on Refresh. */
function DvmTimeline({ feed }: { feed: SavedFeed }) {
  const result = useDvmFeed(feed);
  const busy = result.isFetching;
  const [paying, setPaying] = useState<string>();
  const invoice = result.error instanceof FeedProblem ? result.error.invoice : undefined;
  const refresh = (
    <Button type="button" variant="outline" className="rounded-full" disabled={busy} onClick={() => void result.refetch()}>
      {busy ? <Loader2 className="motion-safe:animate-spin" /> : <RefreshCw />}
      {result.error ? t('Try again') : t('Refresh')}
    </Button>
  );
  return (
    <>
    {result.working && <p role="status" className="border-b px-4 py-3 text-sm text-muted-foreground">{t('The service is making your feed…')}</p>}
    {paying && <PayInvoiceDialog key={paying} invoice={paying} onPaid={result.paid} onClose={() => setPaying(undefined)} />}
    <FeedList
      key={feed.a}
      events={result.events}
      loading={result.isLoading}
      hasMore={false}
      loadingMore={false}
      onMore={() => undefined}
      empty={(
        <FeedEmpty>
          <p>{result.error instanceof FeedProblem ? result.error.message : result.error ? t("This feed didn't answer.") : t('This feed is empty right now.')}</p>
          <div className="mt-4 flex flex-wrap justify-center gap-2">
            {invoice && !busy && <Button type="button" className="rounded-full" onClick={() => setPaying(invoice)}><Zap /> {tf('Pay {n} sats', { n: satsOf(invoice).toLocaleString(locale()) })}</Button>}
            {refresh}
          </div>
        </FeedEmpty>
      )}
      end={refresh}
    />
    </>
  );
}

export default function SocialHome() {
  const { user } = useCurrentUser();
  const topics = useFollowedTopics();
  const { savedFeeds: feeds, ownFeeds } = useChatSettings().settings;
  const [picking, setPicking] = useState(false);
  const tabList = useRef<HTMLDivElement>(null);
  // The timeline lives in the address, so Back from a post returns to the same one.
  const [params, setParams] = useSearchParams();
  const asked = params.get('feed');
  const savedFeed = feeds.some((feed) => feed.a === asked) || ownFeeds.some((feed) => feed.id === asked);
  // A visitor follows nobody yet: the posts everyone likes come first.
  const home = user ? 'following' : 'popular';
  const chosen: HomeMode = (asked === 'popular' || asked === 'global' || asked === 'topics' || savedFeed) && asked ? asked : home;
  const setChosen = (next: HomeMode) => setParams((current) => {
    const value = new URLSearchParams(current);
    if (next === home) value.delete('feed');
    else value.set('feed', next);
    return value;
  }, { replace: true, preventScrollReset: true });
  const mode: HomeMode = chosen === 'topics' && (!user || !topics.length) ? home : chosen;
  const current = feeds.find((feed) => feed.a === mode);
  const ownFeed = ownFeeds.find((feed) => feed.id === mode);
  const manyTabs = feeds.length + ownFeeds.length > 0;

  // Many feeds scroll sideways: keep the open one in view.
  useEffect(() => {
    tabList.current?.querySelector<HTMLElement>('[data-state="active"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [mode]);

  useSeoMeta({ title: t('Hive · nostr.buzz'), description: t('Posts from people you follow on Nostr.') });

  const tabs: { key: HomeMode; label: string }[] = [
    ...(user ? [{ key: 'following' as const, label: t('Following') }] : []),
    ...(user && topics.length ? [{ key: 'topics' as const, label: t('Topics') }] : []),
    { key: 'popular', label: t('Popular') },
    { key: 'global', label: t('Global') },
    ...ownFeeds.map((feed) => ({ key: feed.id, label: feed.name })),
    ...feeds.map((feed) => ({ key: feed.a, label: feed.name })),
  ];

  return (
    <>
      {/* Home has its own ways to post (the box under the tabs, the floating button on phones), so the bar needs no post button. */}
      <SocialHeader ownAction>
        <div className="flex h-14 items-center gap-2 ps-4 md:px-6">
          <h1 className="me-auto flex min-w-0 items-center gap-2 font-display text-xl font-bold">
            <HiveIcon aria-hidden="true" className="size-6 shrink-0 text-amber-700 dark:text-amber-400" />
            <span className="truncate">{t('Hive')}</span>
          </h1>
          <HeaderSearchButton className="shrink-0 md:hidden" />
          {user && <NotificationsButton />}
          {user && <div className="shrink-0 md:hidden"><AccountMenu /></div>}
        </div>
      </SocialHeader>

      {!user && <GuestWelcome />}

      <Tabs.Root value={mode} onValueChange={(value) => {
        if (value === 'following' || value === 'popular' || value === 'global' || value === 'topics' || feeds.some((feed) => feed.a === value) || ownFeeds.some((feed) => feed.id === value)) {
          setChosen(value);
          pageScrollSurface().scrollTo({ top: 0 });
        }
      }}>
        <div className="under-top-bar sticky top-0 md:top-[calc(3.5rem+env(safe-area-inset-top))] z-[9] flex items-stretch border-b bg-card/95 ps-4 pe-2 backdrop-blur-md sm:ps-6">
          <ScrollArea asChild axis="x" className="flex-1">
            <Tabs.List
              ref={tabList}
              aria-label={t('Timeline')}
              className={cn(
                'page-tabs min-w-0 flex-1 pb-2',
                manyTabs && '[&>button]:flex-none [&>button]:px-3',
              )}
            >
              {tabs.map((tab) => (
                <Tabs.Trigger key={tab.key} value={tab.key}
                  // Tapping the tab one is already on goes back to the top, as on X.
                  onClick={() => tab.key === mode && pageScrollSurface().scrollTo({ top: 0, behavior: 'smooth' })}>
                  <span className={cn(manyTabs && 'max-w-40 shrink-0 truncate')} dir="auto">{tab.label}</span>
                </Tabs.Trigger>
              ))}
            </Tabs.List>
          </ScrollArea>
          <div className="flex shrink-0 items-center ps-1 pb-2">
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="rounded-full text-muted-foreground"
              aria-label={t('Feeds')}
              title={t('Feeds')}
              onClick={() => setPicking(true)}
            >
              <Plus />
            </Button>
          </div>
        </div>

        {/* As on X: the tabs come first. Phones write from the floating button instead of a box up here. */}
        <section
          id={HOME_COMPOSER_ID}
          aria-label={t('New post')}
          tabIndex={-1}
          hidden={!user}
          className="border-b max-md:hidden md:scroll-mt-[calc(7rem+env(safe-area-inset-top))] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
        >
          <PostComposer
            className={cn(
              'border-0 px-4 py-4 sm:px-6',
              user && '[&>[data-composer-tools]]:ms-0 sm:[&>[data-composer-tools]]:ms-[3.25rem] [&[data-open=true]_textarea]:min-h-16 [&_textarea]:text-xl',
            )}
          />
        </section>

        {user && <div className="border-b pt-3 empty:hidden [&>*:not(:first-child)]:hidden"><KeyBackupBanner /><AndroidUpdateBanner /></div>}
        {user && <GetStartedCard key={user.pubkey} pubkey={user.pubkey} />}
        {/* Wider screens show it in the side column. */}
        {user && <WhoToFollow key={`suggest-${user.pubkey}`} inline className="lg:hidden" />}
        {user && mode === 'following' && <TodayCard key={`today-${user.pubkey}`} pubkey={user.pubkey} />}
        {user && <WrappedCard key={`wrapped-${user.pubkey}`} pubkey={user.pubkey} />}

        <Tabs.Content value={mode} className="focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring">
          {ownFeed ? <OwnTimeline key={ownFeed.id} feed={ownFeed} />
            : current
            ? <DvmTimeline feed={current} />
            : mode === 'topics'
              ? <TopicsTimeline tags={topics} />
              : mode === 'popular' ? <PopularTimeline />
              : <Timeline mode={mode === 'global' ? 'global' : 'following'} onExplore={() => setChosen('popular')} />}
        </Tabs.Content>
      </Tabs.Root>
      <FeedsDialog open={picking} onOpenChange={setPicking} onMade={(feed) => { setPicking(false); setChosen(feed.id); }} />
    </>
  );
}
