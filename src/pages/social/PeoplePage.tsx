import { useSeoMeta } from '@unhead/react';
import { ArrowLeft } from 'lucide-react';
import { nip19 } from 'nostr-tools';
import { Link, useSearchParams } from 'react-router-dom';

import { ProfileEmojiText } from '@/components/chat/UserAvatar';
import { PeopleList } from '@/components/social/PeopleList';
import { SocialHeader } from '@/components/social/SocialLayout';
import { useAuthor } from '@/hooks/useAuthor';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { displayName } from '@/lib/format';
import { cn } from '@/lib/utils';

export default function PeoplePage({ pubkey }: { pubkey?: string }) {
  const { user } = useCurrentUser();
  const owner = pubkey ?? user?.pubkey;
  const author = useAuthor(pubkey);
  const [params] = useSearchParams();
  const followers = params.get('list') === 'followers';
  const title = pubkey ? displayName(pubkey, author.data?.metadata) : 'People';
  useSeoMeta({ title: `${title} · ${followers ? 'Followers' : 'Following'} · nostr.buzz` });

  return (
    <>
      <SocialHeader>
        <div className="flex h-14 items-center gap-2 px-4 sm:px-6">
          {pubkey && <Link to={`/${nip19.npubEncode(pubkey)}`} aria-label="Back to profile" className="rounded-full p-2 hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring"><ArrowLeft className="size-5" /></Link>}
          <h1 dir="auto" className="truncate font-display text-xl font-bold"><ProfileEmojiText text={title} tags={author.data?.event?.tags} /></h1>
        </div>
        {owner && (
          <nav aria-label="Connections" className="flex">
            {(['following', 'followers'] as const).map((list) => {
              const active = (list === 'followers') === followers;
              return (
                <Link key={list} to={`?list=${list}`} aria-current={active ? 'page' : undefined} className="flex flex-1 justify-center hover:bg-accent/50 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring">
                  <span className={cn('border-b-4 px-1 py-3 text-sm font-semibold', active ? 'border-primary text-foreground' : 'border-transparent text-muted-foreground')}>{list === 'following' ? 'Following' : 'Followers'}</span>
                </Link>
              );
            })}
          </nav>
        )}
      </SocialHeader>
      <PeopleList key={`${owner}:${followers}`} owner={owner} followers={followers} />
    </>
  );
}
