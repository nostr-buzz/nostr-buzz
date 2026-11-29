import { useSeoMeta } from '@unhead/react';
import { useState } from 'react';

import { UserAvatar } from '@/components/chat/UserAvatar';
import { AppSwitcher } from '@/components/social/AppSwitcher';
import { FeedEmpty, FeedList } from '@/components/social/FeedList';
import { PostComposer } from '@/components/social/PostComposer';
import { SocialHeader } from '@/components/social/SocialLayout';
import { Button } from '@/components/ui/button';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { type FeedMode, useFeed } from '@/hooks/useSocial';
import { cn } from '@/lib/utils';

export default function SocialHome() {
  const { user } = useCurrentUser();
  const [chosen, setChosen] = useState<FeedMode>('following');
  const mode: FeedMode = user ? chosen : 'global';
  const feed = useFeed(mode);

  useSeoMeta({ title: 'Home · nostr.buzz', description: 'Posts from people you follow on Nostr.' });

  const tabs: { key: FeedMode; label: string }[] = [
    ...(user ? [{ key: 'following' as const, label: 'Following' }] : []),
    { key: 'global', label: 'Global' },
  ];

  return (
    <>
      <SocialHeader>
        <div className="flex h-14 items-center gap-3 px-4">
          {user && <UserAvatar pubkey={user.pubkey} className="size-8 md:hidden" />}
          <AppSwitcher current="social" className="md:hidden" />
          <h1 className="hidden font-display text-xl font-bold md:block">Home</h1>
        </div>
        <div role="tablist" aria-label="Timeline" className="flex">
          {tabs.map((tab) => (
            <button
              key={tab.key}
              type="button"
              role="tab"
              aria-selected={mode === tab.key}
              onClick={() => {
                setChosen(tab.key);
                window.scrollTo({ top: 0 });
              }}
              className="flex flex-1 justify-center transition-colors hover:bg-accent/50 focus-visible:bg-accent/50 focus-visible:outline-none"
            >
              <span
                className={cn(
                  'border-b-4 py-3 text-[15px]',
                  mode === tab.key ? 'border-primary font-bold' : 'border-transparent text-muted-foreground',
                )}
              >
                {tab.label}
              </span>
            </button>
          ))}
        </div>
      </SocialHeader>

      <PostComposer className="hidden border-b md:flex" />

      <FeedList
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
              <p className="font-semibold text-foreground">Your timeline is empty</p>
              <p className="mt-1">Follow people to see their posts here.</p>
              <Button className="mt-4 rounded-full" onClick={() => setChosen('global')}>
                Explore Global
              </Button>
            </FeedEmpty>
          ) : (
            <FeedEmpty>No posts yet. Check your relays or try again in a moment.</FeedEmpty>
          )
        }
      />
    </>
  );
}
