import { ArrowRight, ChevronLeft, ChevronRight, Users } from 'lucide-react';
import { useRef, useState } from 'react';
import { Link } from 'react-router-dom';

import { pageScrollSurface } from '@/lib/keptPages';
import { ProfileLink } from '@/components/ProfileLink';
import { LoginArea } from '@/components/auth/LoginArea';
import { ProfileEmojiText } from '@/components/chat/UserAvatar';
import { FollowButton } from '@/components/social/FollowButton';
import { SocialBlockMenu } from '@/components/social/SocialBlockMenu';
import { StoryAvatar } from '@/components/social/StoryAvatar';
import { TrustBadge } from '@/components/social/TrustBadge';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { useBlockedSet } from '@/hooks/useBlockList';
import { useContactProfiles } from '@/hooks/useContactProfiles';
import { useFollows } from '@/hooks/useFollows';
import { useFollowers } from '@/hooks/useFollowers';
import { displayName, shortNpub } from '@/lib/format';
import { cn } from '@/lib/utils';

import { t, tf } from '@/lib/i18n';
export function PeopleList({ owner, followers = false, preview = false }: { owner?: string; followers?: boolean; preview?: boolean }) {
  const outgoing = useFollows(followers ? undefined : owner);
  const incoming = useFollowers(followers ? owner : undefined);
  const query = followers ? incoming : outgoing;
  const keys = followers ? [...new Set(incoming.data?.pages.flatMap((batch) => batch.pubkeys))] : outgoing.data;
  const label = followers ? t('Followers') : t('Following');
  const blocked = useBlockedSet();
  const [page, setPage] = useState(0);
  const heading = useRef<HTMLHeadingElement>(null);
  const people = (keys ?? []).filter((key) => !blocked.has(key));
  const size = preview ? 5 : 24;
  const lastPage = Math.max(0, Math.ceil(people.length / size) - 1);
  const current = Math.min(page, lastPage);
  const start = current * size;
  const visible = people.slice(start, start + size);
  const profiles = useContactProfiles(visible);

  function changePage(next: number) {
    setPage(next);
    heading.current?.focus({ preventScroll: true });
    pageScrollSurface().scrollTo({ top: 0 });
  }

  return (
    <section aria-label={label} className={preview ? 'p-4' : 'px-4 pt-5 pb-5 sm:px-6'}>
      <div className="mb-3 flex items-center gap-2">
        {preview && <Users aria-hidden="true" className="size-5 text-amber-700 dark:text-amber-400" />}
        <h2 ref={heading} tabIndex={-1} className={preview ? 'font-display text-lg font-bold' : 'sr-only'}>{label}</h2>
        {query.data && <span className="text-sm font-medium tabular-nums text-muted-foreground">{people.length.toLocaleString()}{!preview && (followers ? t(' found on your relays') : people.length === 1 ? t(' account') : t(' accounts'))}</span>}
      </div>
      {!owner ? (
        <div className="space-y-3 rounded-xl border border-dashed p-4">
          <p className="text-sm text-muted-foreground">{t('Join to see the people you follow.')}</p>
          <LoginArea />
        </div>
      ) : query.isPending ? (
        <div aria-label={t('Loading people')} aria-busy="true" className="space-y-4 py-2">
          {Array.from({ length: preview ? 3 : 5 }, (_, index) => (
            <div key={index} className="flex items-center gap-3">
              <Skeleton className="size-10 rounded-full" />
              <div className="flex-1 space-y-2">
                <Skeleton className="h-3 w-2/3" />
                <Skeleton className="h-2.5 w-1/3" />
              </div>
            </div>
          ))}
        </div>
      ) : !query.data && query.isError ? (
        <div className="space-y-2 text-sm">
          <p className="text-muted-foreground">{t('Couldn’t load this list.')}</p>
          <Button variant="outline" size="sm" onClick={() => void query.refetch()}>{t('Try again')}</Button>
        </div>
      ) : people.length === 0 ? (
        <p className="rounded-xl border border-dashed p-4 text-sm text-muted-foreground">{followers ? t('No followers found on your relays.') : t('No followed accounts to show.')}</p>
      ) : (
        <ul className={cn('divide-y divide-border/60', preview && '-mx-2')}>
          {visible.map((pubkey, index) => {
            const metadata = profiles.data?.[index]?.metadata;
            const emojiTags = profiles.data?.[index]?.emojiTags ?? [];
            const name = displayName(pubkey, metadata);
            const handle = metadata?.nip05 || (metadata?.name && metadata.name !== name ? `@${metadata.name}` : shortNpub(pubkey));
            return (
              <li key={pubkey} className="flex items-center gap-2 ps-2">
                <StoryAvatar pubkey={pubkey} metadata={metadata} emojiTags={emojiTags} className={preview ? 'size-9' : 'size-11'} />
                <ProfileLink pubkey={pubkey} className="group flex min-h-16 min-w-0 flex-1 items-center gap-2 rounded-lg px-1 py-3 hover:bg-accent/60 focus-visible:outline-2 focus-visible:outline-ring">
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-semibold"><bdi><ProfileEmojiText text={name} tags={emojiTags} /></bdi></span>
                    {handle !== name && <span className="block truncate text-sm text-muted-foreground"><bdi>{metadata?.nip05 || <ProfileEmojiText text={handle} tags={emojiTags} />}</bdi></span>}
                    {!preview && metadata?.about && <span dir="auto" className="mt-1 line-clamp-2 text-sm text-muted-foreground [overflow-wrap:anywhere]"><ProfileEmojiText text={metadata.about} tags={emojiTags} /></span>}
                  </span>
                  {preview && <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground group-hover:text-foreground" />}
                </ProfileLink>
                {!preview && <TrustBadge pubkey={pubkey} />}
                {!preview && <FollowButton pubkey={pubkey} icon={false} className="h-9 min-w-20 shrink-0 px-3" />}
                <SocialBlockMenu pubkey={pubkey} />
              </li>
            );
          })}
        </ul>
      )}
      {preview && owner && (
        <Link to="/social/people" className="mt-3 flex min-h-11 items-center justify-between rounded-lg bg-muted/60 px-3 text-sm font-semibold hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring">
          {t('View all people')} <ArrowRight aria-hidden="true" className="size-4" />
        </Link>
      )}
      {!preview && lastPage > 0 && (
        <div className="mt-4 flex items-center justify-between gap-2 border-t pt-4">
          <Button variant="outline" size="sm" disabled={current === 0} onClick={() => changePage(current - 1)}><ChevronLeft />{' '}{t('Previous')}</Button>
          <span aria-live="polite" className="text-sm tabular-nums text-muted-foreground">{tf('{from}–{to} of {total}', { from: start + 1, to: start + visible.length, total: people.length })}</span>
          <Button variant="outline" size="sm" disabled={current === lastPage} onClick={() => changePage(current + 1)}>{t('Next')}{' '}<ChevronRight /></Button>
        </div>
      )}
      {followers && current === lastPage && incoming.hasNextPage && (
        <Button variant="outline" className="mt-4 w-full rounded-full" disabled={incoming.isFetchingNextPage} onClick={() => void incoming.fetchNextPage()}>
          {incoming.isFetchingNextPage ? t('Loading followers…') : t('Find more followers')}
        </Button>
      )}
    </section>
  );
}
