import { useSeoMeta } from '@unhead/react';
import { HeaderBack } from '@/components/HeaderBack';
import { Link, useSearchParams } from 'react-router-dom';

import { ProfileEmojiText } from '@/components/chat/UserAvatar';
import { PacksEntry } from '@/components/social/FollowPacks';
import { PeopleList } from '@/components/social/PeopleList';
import { SocialHeader } from '@/components/social/SocialLayout';
import { StoryRail } from '@/components/social/StoryRail';
import { useAuthor } from '@/hooks/useAuthor';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { displayName } from '@/lib/format';

import { t } from '@/lib/i18n';
import { profilePath } from '@/lib/profilePath';
export default function PeoplePage({ pubkey }: { pubkey?: string }) {
  const { user } = useCurrentUser();
  const owner = pubkey ?? user?.pubkey;
  const author = useAuthor(pubkey);
  const [params] = useSearchParams();
  const followers = params.get('list') === 'followers';
  const title = pubkey ? displayName(pubkey, author.data?.metadata) : t('People');
  useSeoMeta({ title: `${title} · ${followers ? t('Followers') : t('Following')} · nostr.buzz` });

  return (
    <>
      {!pubkey && <StoryRail />}
      <SocialHeader>
        <div className={pubkey ? 'flex h-14 items-center gap-2 px-2' : 'flex h-14 items-center gap-2 px-4 sm:px-6'}>
          {pubkey && <HeaderBack to={profilePath(pubkey)} label={t('Back to profile')} />}
          <h1 dir="auto" className="truncate font-display text-xl font-bold"><ProfileEmojiText text={title} tags={author.data?.event?.tags} /></h1>
        </div>
        {owner && (
          <nav aria-label={t('Connections')} className="page-tabs px-4 pb-2 sm:px-6">
            {(['following', 'followers'] as const).map((list) => {
              const active = (list === 'followers') === followers;
              return (
                <Link key={list} to={`?list=${list}`} aria-current={active ? 'page' : undefined}>
                  {list === 'following' ? t('Following') : t('Followers')}
                </Link>
              );
            })}
          </nav>
        )}
      </SocialHeader>
      {!pubkey && !followers && user && <PacksEntry />}
      <PeopleList key={`${owner}:${followers}`} owner={owner} followers={followers} />
    </>
  );
}
