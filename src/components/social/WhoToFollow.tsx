import { Flame, RefreshCw, Sparkles, TrendingUp, UserPlus, X } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';

import { ProfileLink } from '@/components/ProfileLink';
import { AuthorName, UserAvatar } from '@/components/chat/UserAvatar';
import { RelativeTime } from '@/components/RelativeTime';
import { FollowButton } from '@/components/social/FollowButton';
import { WidgetCard } from '@/components/social/WidgetCard';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useTrendingTopics } from '@/hooks/useDiscover';
import { useLocalStorage } from '@/hooks/useLocalStorage';
import { useSortedFeed } from '@/hooks/useSortedFeed';
import { useSuggestedFollows } from '@/hooks/useSuggestedFollows';
import { locale, t, tf } from '@/lib/i18n';
import { NOTE, postRoute, topicRoute } from '@/lib/social/notes';
import { cn } from '@/lib/utils';

const SHOWN = 3;
const CARD = 'rounded-2xl border bg-card p-4 text-card-foreground shadow-sm';
/** The small tinted square behind a card's icon. */
const CHIP = 'grid size-8 shrink-0 place-items-center rounded-lg bg-primary/15 text-amber-700 dark:text-amber-400';
const ROUND = 'grid size-8 shrink-0 place-items-center rounded-full text-muted-foreground motion-safe:transition-colors hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none pointer-coarse:size-11';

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
    <section aria-label={t('Who to follow')} className={cn(inline ? 'border-b px-4 py-3' : CARD, className)}>
      <div className="mb-2 flex items-center gap-2.5">
        <span aria-hidden="true" className={CHIP}><UserPlus className="size-4" /></span>
        <h2 className="min-w-0 flex-1 truncate font-display text-base font-bold">{t('Who to follow')}</h2>
        {pages > 1 && (
          <button type="button" aria-label={t('Show others')} title={t('Show others')} onClick={() => setPage(page + 1)} className={cn(ROUND, 'group/more')}>
            <RefreshCw aria-hidden="true" className="size-4 motion-safe:transition-transform motion-safe:duration-300 group-hover/more:rotate-90" />
          </button>
        )}
        {inline && (
          <button type="button" aria-label={t('Hide for a week')} title={t('Hide for a week')} onClick={() => setHiddenUntil(Date.now() + 7 * 86_400_000)} className={cn(ROUND, '-me-2')}>
            <X aria-hidden="true" className="size-4" />
          </button>
        )}
      </div>
      <ul className="-mx-2">
        {visible.map(person => (
          <li key={person.pubkey} className="group flex items-center gap-2.5 rounded-xl px-2 py-1.5 motion-safe:transition-colors hover:bg-accent/70">
            <ProfileLink pubkey={person.pubkey} className="flex min-w-0 flex-1 items-center gap-2.5 rounded-lg no-underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
              <UserAvatar pubkey={person.pubkey} className="size-10 shrink-0 ring-2 ring-transparent motion-safe:transition-shadow group-hover:ring-primary/70" />
              <span className="min-w-0">
                <AuthorName pubkey={person.pubkey} className="block truncate text-sm font-semibold" />
                <span className="block truncate text-xs text-muted-foreground">
                  {tf('Followed by {n} you follow', { n: person.via.length.toLocaleString(locale()) })}
                </span>
              </span>
            </ProfileLink>
            <FollowButton pubkey={person.pubkey} icon={false} className="h-8 shrink-0 px-3.5 text-sm pointer-coarse:h-11" />
          </li>
        ))}
      </ul>
    </section>
  );
}

/** How busy something was over the last hours, as a small line. The words beside it say the number. */
function Sparkline({ values }: { values: readonly number[] }) {
  const top = Math.max(...values, 1);
  const points = values.map((value, index) => `${(index / (values.length - 1)) * 46 + 1},${19 - (value / top) * 16}`);
  return (
    <svg aria-hidden="true" viewBox="0 0 48 21" className="h-5 w-12 shrink-0 text-amber-600 rtl:-scale-x-100 dark:text-amber-400">
      <polygon points={`1,21 ${points.join(' ')} 47,21`} className="fill-current opacity-15" />
      <polyline points={points.join(' ')} fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** The posts everyone is reacting to now, for the side column. */
export function HotPosts({ sort = 'hot', className }: { sort?: 'hot' | 'rising'; className?: string }) {
  const { events } = useSortedFeed(sort);
  const posts = events.filter(event => event.kind === NOTE && prose(event.content)).slice(0, 4);
  if (!posts.length) return null;
  return (
    <WidgetCard title={sort === 'hot' ? t('Hot') : t('Rising')} icon={sort === 'hot' ? Sparkles : TrendingUp} more={`/social/explore?view=${sort}`} className={className}>
      <ul className="-mx-2">
        {posts.map(event => (
          <li key={event.id}>
            <Link to={postRoute(event)} className="block rounded-xl px-2 py-2 no-underline motion-safe:transition-colors hover:bg-accent/70 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
              <span className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
                <UserAvatar pubkey={event.pubkey} className="size-5 shrink-0" />
                <AuthorName pubkey={event.pubkey} className="min-w-0 truncate font-semibold" />
                <span aria-hidden="true">·</span><RelativeTime seconds={event.created_at} short className="shrink-0" />
              </span>
              <span dir="auto" className="mt-1 line-clamp-2 text-sm leading-5 wrap-anywhere">{prose(event.content)}</span>
            </Link>
          </li>
        ))}
      </ul>
    </WidgetCard>
  );
}

/** A post's words alone: links, pictures and codes of people and posts are left out. */
const prose = (text: string): string => text.replace(/(?:https?:\/\/|nostr:)\S+/g, '').replace(/\s+/g, ' ').trim().slice(0, 200);

/** The trending hashtags, ranked, for the side column. */
export function TrendingNow({ className }: { className?: string }) {
  const topics = useTrendingTopics();
  if (!topics.length) return null;
  const number = new Intl.NumberFormat(locale());
  return (
    <WidgetCard title={t('Trending')} icon={Flame} more="/social/explore?view=topics" className={className}>
      <ol className="-mx-2">
        {topics.map((item, index) => (
          <li key={item.topic}>
            <Link to={topicRoute(item.topic)} className="group flex items-center gap-3 rounded-xl px-2 py-1.5 no-underline motion-safe:transition-colors hover:bg-accent/70 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
              <span aria-hidden="true" className="grid size-8 shrink-0 place-items-center rounded-lg bg-muted text-xs font-bold text-muted-foreground tabular-nums motion-safe:transition-colors group-hover:bg-primary group-hover:text-primary-foreground">
                {number.format(index + 1)}
              </span>
              <span className="min-w-0 flex-1">
                <bdi className="block truncate text-sm font-semibold">#{item.topic}</bdi>
                <span className="block truncate text-xs text-muted-foreground">{tf('{n} people posting', { n: number.format(item.people) })}</span>
              </span>
              <Sparkline values={item.activity} />
            </Link>
          </li>
        ))}
      </ol>
    </WidgetCard>
  );
}
