import { useSeoMeta } from '@unhead/react';

import { LoginArea } from '@/components/auth/LoginArea';
import { FeedEmpty, FeedList } from '@/components/social/FeedList';
import { SocialHeader } from '@/components/social/SocialLayout';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useBookmarkedPosts } from '@/hooks/useLists';
import { useUndeleted } from '@/hooks/useLiveSocialEvents';
import { useSocialRelays, useVisible } from '@/hooks/useSocial';
import { locale, t } from '@/lib/i18n';

/** Posts the account bookmarked (NIP-51), the newest bookmark first. */
export function BookmarksPage() {
  const { user } = useCurrentUser();
  const relays = useSocialRelays();
  const { list, posts, count } = useBookmarkedPosts();
  const events = useVisible(useUndeleted(posts.data ?? [], relays));
  useSeoMeta({ title: t('Bookmarks · nostr.buzz') });

  return (
    <>
      <SocialHeader>
        <div className="flex h-14 items-center gap-3 px-4 sm:px-6">
          <h1 className="font-display text-xl font-bold">{t('Bookmarks')}</h1>
          {count > 0 && <span className="text-sm font-medium tabular-nums text-muted-foreground">{new Intl.NumberFormat(locale()).format(count)}</span>}
        </div>
      </SocialHeader>
      {!user ? (
        <FeedEmpty><p className="mb-4">{t('Join to bookmark posts.')}</p><LoginArea /></FeedEmpty>
      ) : (
        <FeedList
          key={user.pubkey}
          events={events}
          loading={list.isLoading || (count > 0 && posts.isPending)}
          hasMore={false}
          loadingMore={false}
          onMore={() => {}}
          end={null}
          empty={<FeedEmpty>{t('Posts you bookmark show up here.')}</FeedEmpty>}
        />
      )}
    </>
  );
}
