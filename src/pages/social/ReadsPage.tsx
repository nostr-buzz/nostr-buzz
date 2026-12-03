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

import { t } from '@/lib/i18n';
function ArticleList({ author }: { author?: string }) {
  const { articles, isLoading, hasNextPage, isFetchingNextPage, fetchNextPage } = useArticles(author);
  if (isLoading && !articles.length) {
    return (
      <div aria-busy="true" aria-label={t('Loading articles')} className="motion-reduce:[&_*]:animate-none">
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
    <section aria-label={author ? t('My articles') : t('Latest articles')}>
      {articles.map((article) => <ArticleCard key={articleCoordinate(article)} article={article} />)}
      {!articles.length && <FeedEmpty>{author ? t('No published articles found for this account.') : t('No articles found on your relays.')}</FeedEmpty>}
      {hasNextPage && (
        <div className="flex justify-center py-6">
          <Button variant="outline" className="rounded-full" disabled={isFetchingNextPage} onClick={() => void fetchNextPage()}>
            {isFetchingNextPage ? t('Loading more…') : t('Load more articles')}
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
  useSeoMeta({ title: t('Reads · nostr.buzz'), description: t('Read long-form articles on Nostr.') });

  return (
    <>
      <SocialHeader>
        <div className="flex items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <h1 className="font-display text-2xl font-bold tracking-tight">{t('Reads')}</h1>
          <Button asChild className="rounded-full">
            <Link to={newDraftRoute}><PenLine aria-hidden="true" /> {drafts ? t('New draft') : t('Write article')}</Link>
          </Button>
        </div>
        <nav aria-label={t('Article feeds')} className="flex px-4 pb-2 sm:px-6">
          {[
            { label: t('Latest'), to: '/social/reads', selected: !mine && !drafts },
            { label: t('My articles'), to: '/social/reads?mine=1', selected: mine },
            { label: t('My drafts'), to: draftLibraryRoute, selected: drafts },
          ].map((item) => (
            <Link key={item.to} to={item.to} aria-current={item.selected ? 'page' : undefined} className="social-filter-link px-4">{item.label}</Link>
          ))}
        </nav>
      </SocialHeader>
      {(mine || drafts) && !user ? (
        <FeedEmpty><p className="mb-4">{drafts ? t('Sign in to see your drafts on this device.') : t('Sign in to see your published articles.')}</p><LoginArea /></FeedEmpty>
      ) : drafts && user ? (
        <ArticleDraftList key={user.pubkey} pubkey={user.pubkey} />
      ) : <ArticleList key={mine ? user?.pubkey : 'latest'} author={mine ? user?.pubkey : undefined} />}
    </>
  );
}
