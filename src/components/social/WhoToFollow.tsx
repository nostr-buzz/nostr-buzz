import { Flame, UserPlus, X } from 'lucide-react';
import { nip19 } from 'nostr-tools';
import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';

import { AuthorName, UserAvatar } from '@/components/chat/UserAvatar';
import { FollowButton } from '@/components/social/FollowButton';
import { Button } from '@/components/ui/button';
import { useMutedTerms } from '@/hooks/useBlockList';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useLocalStorage } from '@/hooks/useLocalStorage';
import { useRecentNotes } from '@/hooks/useSocial';
import { useSuggestedFollows } from '@/hooks/useSuggestedFollows';
import { locale, t, tf } from '@/lib/i18n';
import { contentWarning, topicRoute, trendingTopics } from '@/lib/social/notes';
import { cn } from '@/lib/utils';

const SHOWN = 3;

/**
 * People followed by several of one's own follows. `inline` is the card at the top of the feed
 * on screens without the side column: it can be put away for a week.
 */
export function WhoToFollow({ inline = false, className }: { inline?: boolean; className?: string }) {
  const { user } = useCurrentUser();
  const { people } = useSuggestedFollows();
  const [page, setPage] = useState(0);
  const [hiddenUntil, setHiddenUntil] = useLocalStorage('nostr-buzz:who-to-follow-hidden', 0);
  // Read once: the card must not come back by itself while the page is open.
  const [now] = useState(() => Date.now());
  if (!user || !people.length || (inline && hiddenUntil > now)) return null;
  const pages = Math.ceil(people.length / SHOWN);
  const visible = people.slice((page % pages) * SHOWN, (page % pages) * SHOWN + SHOWN);

  return (
    <section aria-label={t('Who to follow')} className={cn(inline ? 'border-b px-4 py-3' : 'rounded-2xl border bg-card p-4 text-card-foreground shadow-sm', className)}>
      <div className="mb-2 flex items-center gap-2">
        <UserPlus aria-hidden="true" className="size-4 text-amber-700 dark:text-amber-400" />
        <h2 className="min-w-0 flex-1 font-display text-base font-bold">{t('Who to follow')}</h2>
        {inline && (
          <button type="button" aria-label={t('Hide for a week')} title={t('Hide for a week')} onClick={() => setHiddenUntil(Date.now() + 7 * 86_400_000)}
            className="-me-2 grid size-9 place-items-center rounded-full text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none pointer-coarse:size-11">
            <X aria-hidden="true" className="size-4" />
          </button>
        )}
      </div>
      <ul className="space-y-2.5">
        {visible.map(person => (
          <li key={person.pubkey} className="flex items-center gap-2.5">
            <Link to={`/${nip19.npubEncode(person.pubkey)}`} className="flex min-w-0 flex-1 items-center gap-2.5 rounded-lg focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
              <UserAvatar pubkey={person.pubkey} className="size-9 shrink-0" />
              <span className="min-w-0">
                <AuthorName pubkey={person.pubkey} className="block truncate text-sm font-semibold" />
                <span className="block truncate text-xs text-muted-foreground">
                  {tf('Followed by {n} you follow', { n: person.via.length.toLocaleString(locale()) })}
                </span>
              </span>
            </Link>
            <FollowButton pubkey={person.pubkey} icon={false} className="h-8 shrink-0 px-3 text-sm pointer-coarse:h-11" />
          </li>
        ))}
      </ul>
      {pages > 1 && (
        <Button variant="ghost" size="sm" className="mt-2 w-full rounded-full text-muted-foreground" onClick={() => setPage(page + 1)}>
          {t('Show others')}
        </Button>
      )}
    </section>
  );
}

/** The hashtags most people are posting with right now, for the side column. */
export function TrendingNow({ className }: { className?: string }) {
  const recent = useRecentNotes(true);
  const { hashtags: muted } = useMutedTerms();
  const topics = useMemo(
    () => trendingTopics(recent.events.filter(event => !contentWarning(event))).filter(item => !muted.includes(item.topic) && item.people >= 2).slice(0, 5),
    [recent.events, muted],
  );
  if (!topics.length) return null;
  const number = new Intl.NumberFormat(locale());
  return (
    <section aria-label={t('Trending')} className={cn('rounded-2xl border bg-card p-4 text-card-foreground shadow-sm', className)}>
      <h2 className="mb-1 flex items-center gap-2 font-display text-base font-bold">
        <Flame aria-hidden="true" className="size-4 text-amber-700 dark:text-amber-400" />{t('Trending')}
      </h2>
      <ol>
        {topics.map(item => (
          <li key={item.topic}>
            <Link to={topicRoute(item.topic)} className="group -mx-2 block rounded-lg px-2 py-1.5 hover:bg-accent/60 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
              <bdi className="block truncate text-sm font-semibold group-hover:underline">#{item.topic}</bdi>
              <span className="block text-xs text-muted-foreground">{tf('{n} people posting', { n: number.format(item.people) })}</span>
            </Link>
          </li>
        ))}
      </ol>
      <Link to="/social/explore?view=topics" className="mt-1 inline-block rounded text-sm font-medium text-amber-700 hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none dark:text-amber-400">
        {t('Show more')}
      </Link>
    </section>
  );
}
