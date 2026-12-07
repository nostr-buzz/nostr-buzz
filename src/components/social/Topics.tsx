import { Check, ChevronRight, Hash, MoreHorizontal, Plus, Volume2, VolumeX } from 'lucide-react';
import { Link } from 'react-router-dom';

import { TopicLinks } from '@/components/social/Discovery';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { useMutedTerms, useMuteTermActions } from '@/hooks/useBlockList';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useFollowedTopics, useFollowTopic } from '@/hooks/useLists';
import { useToast } from '@/hooks/useToast';
import { locale, t, tf } from '@/lib/i18n';
import type { TrendingTopic } from '@/lib/social/notes';
import { cn } from '@/lib/utils';

const topicRoute = (topic: string) => `/social/explore?q=${encodeURIComponent('#' + topic)}`;

/** A hashtag's name with Follow and Mute, above its posts in Explore. */
export function TopicHeader({ tag }: { tag: string }) {
  const { user } = useCurrentUser();
  const followed = useFollowedTopics().includes(tag);
  const follow = useFollowTopic();
  const muted = useMutedTerms().hashtags.includes(tag);
  const { mute, unmute } = useMuteTermActions();
  const { toast } = useToast();

  const toggleFollow = () => follow.mutate({ tag, follow: !followed }, {
    onError: (error) => toast({ title: followed ? t('Could not unfollow') : t('Could not follow'), description: error.message, variant: 'destructive' }),
  });

  return (
    <div className="flex items-center gap-3 border-b px-4 py-4 sm:px-6">
      <span aria-hidden="true" className="grid size-12 shrink-0 place-items-center rounded-2xl bg-primary/15 text-amber-800 dark:text-amber-300">
        <Hash className="size-6" />
      </span>
      <div className="min-w-0 flex-1">
        <h2 className="truncate font-display text-xl font-bold"><bdi>#{tag}</bdi></h2>
        {muted && <p className="text-sm text-muted-foreground">{t('Muted. Its posts are hidden.')}</p>}
      </div>
      {user && (
        <>
          <Button variant={followed ? 'outline' : 'default'} className="shrink-0 rounded-full pointer-coarse:h-11" disabled={follow.isPending} onClick={toggleFollow}
            aria-pressed={followed}>
            {followed ? <Check /> : <Plus />}{followed ? t('Following') : t('Follow')}
          </Button>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon" className="shrink-0 rounded-full pointer-coarse:size-11" aria-label={tf('Options for {name}', { name: `#${tag}` })}>
                <MoreHorizontal />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {muted
                ? <DropdownMenuItem onSelect={() => void unmute('t', tag)}><Volume2 /> {tf('Unmute {term}', { term: `#${tag}` })}</DropdownMenuItem>
                : <DropdownMenuItem onSelect={() => void mute('t', tag)}><VolumeX /> {tf('Mute {term}', { term: `#${tag}` })}</DropdownMenuItem>}
            </DropdownMenuContent>
          </DropdownMenu>
        </>
      )}
    </div>
  );
}

function SectionTitle({ id, children }: { id: string; children: string }) {
  return <h2 id={id} className="px-4 pt-5 pb-2 text-sm font-semibold text-muted-foreground sm:px-6">{children}</h2>;
}

/** Topics you follow, then the most used hashtags in recent posts, ranked by how many people use them. */
export function TrendingTopics({ topics, filter }: { topics: TrendingTopic[]; filter: string }) {
  const followed = useFollowedTopics();
  const { hashtags: muted } = useMutedTerms();
  const shown = topics.filter(item => !muted.includes(item.topic) && item.topic.includes(filter));
  const top = shown.slice(0, 10);
  const rest = shown.slice(10, 90).map(item => item.topic);
  const yours = followed.filter(topic => topic.includes(filter));
  const number = new Intl.NumberFormat(locale());

  return (
    <div className="pb-6">
      {yours.length > 0 && (
        <section aria-labelledby="topics-yours">
          <SectionTitle id="topics-yours">{t('Your topics')}</SectionTitle>
          <div className="px-4 sm:px-6"><TopicLinks topics={yours} /></div>
        </section>
      )}
      {top.length > 0 && (
        <section aria-labelledby="topics-trending">
          <SectionTitle id="topics-trending">{t('Trending')}</SectionTitle>
          <ol>
            {top.map((item, index) => (
              <li key={item.topic}>
                <Link to={topicRoute(item.topic)}
                  className="group flex items-center gap-4 px-4 py-3 hover:bg-accent/40 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring sm:px-6">
                  <span aria-hidden="true" className={cn('w-6 shrink-0 text-center font-display text-lg font-bold tabular-nums',
                    index < 3 ? 'text-amber-700 dark:text-amber-400' : 'text-muted-foreground')}>
                    {number.format(index + 1)}
                  </span>
                  <span className="min-w-0 flex-1">
                    <bdi className="block truncate font-semibold group-hover:underline">#{item.topic}</bdi>
                    <span className="block text-sm text-muted-foreground">
                      {item.people === 1 ? t('1 person posting') : tf('{n} people posting', { n: number.format(item.people) })}
                    </span>
                  </span>
                  {followed.includes(item.topic) && <Check aria-label={t('Following')} className="size-4 shrink-0 text-amber-700 dark:text-amber-400" />}
                  <ChevronRight aria-hidden="true" className="size-5 shrink-0 text-muted-foreground" />
                </Link>
              </li>
            ))}
          </ol>
        </section>
      )}
      {rest.length > 0 && (
        <section aria-labelledby="topics-more">
          <SectionTitle id="topics-more">{t('More topics')}</SectionTitle>
          <div className="px-4 sm:px-6"><TopicLinks topics={rest} /></div>
        </section>
      )}
    </div>
  );
}
