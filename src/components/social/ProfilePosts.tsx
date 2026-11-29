import { FeedEmpty, FeedList } from '@/components/social/FeedList';
import { useFollows } from '@/hooks/useFollows';
import { useProfileFeed } from '@/hooks/useSocial';

/** A person's posts under their profile, plus how many people they follow. */
export function ProfilePosts({ pubkey }: { pubkey: string }) {
  const feed = useProfileFeed(pubkey);
  const follows = useFollows(pubkey);
  return (
    <section aria-label="Posts" className="mt-6 overflow-hidden rounded-3xl border bg-card shadow-sm">
      <div className="flex items-center justify-between border-b px-4 py-3">
        <h2 className="font-display text-lg font-bold">Posts</h2>
        {follows.data && (
          <span className="text-sm text-muted-foreground">
            <span className="font-bold text-foreground">{follows.data.length.toLocaleString()}</span> following
          </span>
        )}
      </div>
      <FeedList
        events={feed.events}
        loading={feed.isLoading}
        hasMore={!!feed.hasNextPage}
        loadingMore={feed.isFetchingNextPage}
        onMore={() => {
          if (feed.hasNextPage && !feed.isFetchingNextPage) void feed.fetchNextPage();
        }}
        empty={<FeedEmpty>No posts yet.</FeedEmpty>}
      />
    </section>
  );
}
