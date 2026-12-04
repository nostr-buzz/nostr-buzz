import { BookOpen } from 'lucide-react';
import { useSyncExternalStore } from 'react';
import { Link, useLocation } from 'react-router-dom';

import { CustomEmojiText } from '@/components/CustomEmoji';
import { AuthorName } from '@/components/chat/UserAvatar';
import { DiscoverySearch, TopicLinks } from '@/components/social/Discovery';
import { PeopleList } from '@/components/social/PeopleList';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Skeleton } from '@/components/ui/skeleton';
import { useArticles } from '@/hooks/useArticles';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useFeed } from '@/hooks/useSocial';
import { articleRoute } from '@/lib/social/articles';
import { contentWarning, NOTE, recentTopics } from '@/lib/social/notes';

import { t } from '@/lib/i18n';
const wideScreen = '(min-width: 64rem)';
function subscribeWidth(notify: () => void) {
  const media = window.matchMedia(wideScreen);
  media.addEventListener('change', notify);
  return () => media.removeEventListener('change', notify);
}

function ActiveTopics() {
  const feed = useFeed('global');
  const notes = feed.events.filter(event => event.kind === NOTE && event.content.trim() && !contentWarning(event));
  const topics = recentTopics(notes).slice(0, 10);
  if (!topics.length) return null;
  return <section><h2 className="mb-3 font-display text-base font-bold">{t('Active topics')}</h2><TopicLinks topics={topics} /></section>;
}

function ReadingShelf() {
  const { articles, isLoading } = useArticles();
  const { pathname } = useLocation();
  const picks = articles.filter(article => !contentWarning(article.event) && articleRoute(article) !== pathname).slice(0, 4);
  const topics = [...new Set(picks.flatMap(article => article.topics))].slice(0, 10);
  return <>
    <section>
      <Link to="/social/reads" className="mb-2 flex items-center justify-between py-1 font-display text-base font-bold hover:text-amber-800 dark:hover:text-amber-300">
        {t('More to read')} <BookOpen aria-hidden="true" className="size-4 text-muted-foreground" />
      </Link>
      {picks.length ? <ul className="divide-y divide-border/60">{picks.map(article =>
        <li key={article.event.id}><Link to={articleRoute(article)} className="group block rounded-sm py-3">
          <AuthorName pubkey={article.event.pubkey} className="block truncate text-xs text-muted-foreground" />
          <span dir="auto" className="mt-1 line-clamp-2 text-start font-semibold leading-snug group-hover:text-amber-800 dark:group-hover:text-amber-300 [overflow-wrap:anywhere]"><CustomEmojiText text={article.title} tags={article.event.tags} /></span>
        </Link></li>)}</ul> : isLoading ? <Skeleton className="h-20" /> : <p className="text-sm text-muted-foreground">{t('No more articles from your relays.')}</p>}
    </section>
    {topics.length > 0 && <section><h2 className="mb-3 font-display text-base font-bold">{t('In these articles')}</h2>
      <ul className="flex flex-wrap gap-2">{topics.map(topic => <li key={topic} className="max-w-full truncate rounded-full bg-muted px-3 py-1.5 text-sm"><bdi>#{topic}</bdi></li>)}</ul>
    </section>}
  </>;
}

export function SocialSidebar() {
  const wide = useSyncExternalStore(subscribeWidth, () => window.matchMedia(wideScreen).matches, () => false);
  const { pathname, search } = useLocation();
  const { user } = useCurrentUser();
  const networkExplore = pathname === '/social/explore' && !['media', 'topics'].includes(new URLSearchParams(search).get('view') ?? '');
  if (!wide || (networkExplore && !user)) return null;
  const reading = pathname.startsWith('/social/reads') || pathname.startsWith('/naddr1');
  return (
    <ScrollArea asChild className="sticky top-[env(safe-area-inset-top)] max-h-[calc(100dvh-env(safe-area-inset-top)-env(safe-area-inset-bottom))] w-64 shrink-0 self-start xl:w-80">
      <aside aria-label={t('Discover on Nostr')} className="space-y-7 overscroll-y-contain px-4 py-5 xl:px-6">
        {pathname !== '/social/explore' && <DiscoverySearch />}
        {reading ? <ReadingShelf /> : !networkExplore && <ActiveTopics />}
        {user && pathname !== '/social/people' && <div className="-mx-4 border-t"><PeopleList key={user.pubkey} owner={user.pubkey} preview /></div>}
      </aside>
    </ScrollArea>
  );
}
