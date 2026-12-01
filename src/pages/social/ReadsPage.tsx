import { useSeoMeta } from '@unhead/react';
import { PenLine } from 'lucide-react';
import { Link, useSearchParams } from 'react-router-dom';

import { LoginArea } from '@/components/auth/LoginArea';
import { ArticleCard } from '@/components/social/ArticleCard';
import { ArticleDraftList } from '@/components/social/ArticleDraftList';
import { FeedEmpty } from '@/components/social/FeedList';
import { SocialHeader } from '@/components/social/SocialLayout';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { useArticles } from '@/hooks/useArticles';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { draftLibraryRoute, newDraftRoute } from '@/lib/social/articleDrafts';
import { articleCoordinate } from '@/lib/social/articles';
import { cn } from '@/lib/utils';

function ArticleList({ author }: { author?: string }) {
  const { articles, isLoading, hasNextPage, isFetchingNextPage, fetchNextPage } = useArticles(author);
  if (isLoading && !articles.length) {
    return (
      <div aria-busy="true" aria-label="Loading articles" className="motion-reduce:[&_*]:animate-none">
        {[0, 1, 2, 3].map((index) => (
          <div key={index} className="space-y-3 border-b px-4 py-5 sm:px-6" aria-hidden="true">
            <Skeleton className="h-5 w-1/3" />
            <Skeleton className="h-7 w-3/4" />
            <Skeleton className="h-4 w-2/3" />
            <Skeleton className="h-4 w-1/4" />
          </div>
        ))}
      </div>
    );
  }
  return (
    <section aria-label={author ? 'My articles' : 'Latest articles'}>
      {articles.map((article) => <ArticleCard key={articleCoordinate(article)} article={article} />)}
      {!articles.length && <FeedEmpty>{author ? 'No published articles found for this account.' : 'No articles found on your relays.'}</FeedEmpty>}
      {hasNextPage && (
        <div className="flex justify-center py-6">
          <Button variant="outline" className="rounded-full" disabled={isFetchingNextPage} onClick={() => void fetchNextPage()}>
            {isFetchingNextPage ? 'Loading more…' : 'Load more articles'}
          </Button>
        </div>
      )}
    </section>
  );
}

export function ReadsPage() {
  const { user } = useCurrentUser();
  const [params] = useSearchParams();
  const drafts = params.get('drafts') === '1';
  const mine = !drafts && params.get('mine') === '1';
  useSeoMeta({ title: 'Reads · nostr.buzz', description: 'Read long-form articles on Nostr.' });

  return (
    <>
      <SocialHeader>
        <div className="flex items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <h1 className="font-display text-2xl font-bold tracking-tight">Reads</h1>
          <Button asChild className="rounded-full">
            <Link to={newDraftRoute}><PenLine aria-hidden="true" /> {drafts ? 'New draft' : 'Write article'}</Link>
          </Button>
        </div>
        <nav aria-label="Article feeds" className="flex px-4 sm:px-6">
          {[
            { label: 'Latest', to: '/social/reads', selected: !mine && !drafts },
            { label: 'My articles', to: '/social/reads?mine=1', selected: mine },
            { label: 'My drafts', to: draftLibraryRoute, selected: drafts },
          ].map((item) => (
            <Link key={item.to} to={item.to} aria-current={item.selected ? 'page' : undefined} className={cn(
              'border-b-2 px-4 py-3 text-sm font-semibold focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset motion-safe:transition-colors',
              item.selected ? 'border-primary' : 'border-transparent text-muted-foreground hover:text-foreground',
            )}>{item.label}</Link>
          ))}
        </nav>
      </SocialHeader>
      {(mine || drafts) && !user ? (
        <FeedEmpty><p className="mb-4">{drafts ? 'Sign in to see your drafts on this device.' : 'Sign in to see your published articles.'}</p><LoginArea /></FeedEmpty>
      ) : drafts && user ? (
        <ArticleDraftList key={user.pubkey} pubkey={user.pubkey} />
      ) : <ArticleList key={mine ? user?.pubkey : 'latest'} author={mine ? user?.pubkey : undefined} />}
    </>
  );
}
