import { useSeoMeta } from '@unhead/react';

import { HeaderBack } from '@/components/HeaderBack';
import { FeedEmpty, FeedList } from '@/components/social/FeedList';
import { SocialHeader } from '@/components/social/SocialLayout';
import { useDigest } from '@/hooks/useDigest';
import { t } from '@/lib/i18n';

/** The day's best posts from people the reader follows, that they missed. */
export function TodayPage() {
  const digest = useDigest();
  useSeoMeta({ title: t('Today · nostr.buzz') });
  return (
    <>
      <SocialHeader>
        <div className="flex h-14 items-center gap-2 px-2 sm:px-4">
          <HeaderBack to="/social" label={t('Back to Hive')} />
          <h1 className="min-w-0 truncate font-display text-lg font-bold">{t('Today')}</h1>
        </div>
      </SocialHeader>
      <FeedList
        events={digest.events}
        loading={digest.isPending && !digest.followsNobody}
        hasMore={false}
        loadingMore={false}
        onMore={() => undefined}
        onRefresh={() => digest.refetch()}
        failed={digest.isError}
        empty={<FeedEmpty>{digest.followsNobody ? t('Follow people to see their posts here.') : t("You're all caught up.")}</FeedEmpty>}
        end={<p className="py-4 text-center text-sm text-muted-foreground">{t("You're all caught up.")}</p>}
      />
    </>
  );
}
