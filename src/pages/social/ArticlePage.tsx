import { useSeoMeta } from '@unhead/react';
import { ArrowLeft, Clock3, Link2 } from 'lucide-react';
import { nip19 } from 'nostr-tools';
import { useRef, useState } from 'react';
import { Link } from 'react-router-dom';

import { RelativeTime } from '@/components/RelativeTime';
import { CustomEmojiText } from '@/components/CustomEmoji';
import { ProfileAvatar, ProfileEmojiText } from '@/components/chat/UserAvatar';
import { BlobImage } from '@/components/media/BlobMedia';
import { ArticleMarkdown } from '@/components/social/ArticleMarkdown';
import { ArticleHighlights } from '@/components/social/ArticleHighlights';
import { ArticleInteractions } from '@/components/social/ArticleInteractions';
import { SocialBlockMenu } from '@/components/social/SocialBlockMenu';
import { TopicLinks } from '@/components/social/Discovery';
import { FeedEmpty } from '@/components/social/FeedList';
import { SocialHeader } from '@/components/social/SocialLayout';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { useArticle } from '@/hooks/useArticles';
import { useAuthor } from '@/hooks/useAuthor';
import { useBack } from '@/hooks/useBack';
import { useIsBlocked } from '@/hooks/useBlockList';
import { useToast } from '@/hooks/useToast';
import { displayName } from '@/lib/format';
import { type Article, articleRoute } from '@/lib/social/articles';
import { contentWarning } from '@/lib/social/notes';
import './article-reader.css';

import { t, tf } from '@/lib/i18n';
function Reader({ article, relays }: { article: Article; relays: string[] }) {
  const { event, title, summary, image, publishedAt, minutes, topics } = article;
  const { data: author } = useAuthor(event.pubkey);
  const warning = contentWarning(event);
  const [revealedId, setRevealedId] = useState<string>();
  const revealed = revealedId === event.id;
  const body = useRef<HTMLDivElement>(null);

  return (
    <article aria-labelledby="article-title" className="mx-auto w-full max-w-prose px-4 pt-8 pb-12 motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-bottom-1 motion-safe:duration-200 sm:px-8 sm:pt-10">
      <header>
        <h1 id="article-title" dir="auto" className="font-display text-[2.5rem] leading-[1.12] font-bold tracking-tight text-balance wrap-anywhere sm:text-5xl"><CustomEmojiText text={title} tags={event.tags} /></h1>
        {summary && (!warning || revealed) && <p dir="auto" className="mt-4 text-xl leading-relaxed wrap-anywhere text-muted-foreground"><CustomEmojiText text={summary} tags={event.tags} /></p>}
        <div className="my-6 flex min-w-0 items-center gap-3">
          <Link to={`/${nip19.npubEncode(event.pubkey)}`} className="flex min-w-0 items-center gap-3 rounded-lg hover:underline focus-visible:ring-2 focus-visible:ring-ring">
            <ProfileAvatar pubkey={event.pubkey} metadata={author?.metadata} emojiTags={author?.event?.tags} className="size-11 shrink-0" />
            <bdi className="truncate font-semibold"><ProfileEmojiText text={displayName(event.pubkey, author?.metadata)} tags={author?.event?.tags ?? []} /></bdi>
          </Link>
          <div className="ms-auto"><SocialBlockMenu pubkey={event.pubkey} /></div>
        </div>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t py-4 text-sm text-muted-foreground">
          <RelativeTime seconds={publishedAt} />
          <span className="inline-flex items-center gap-1.5"><Clock3 aria-hidden="true" className="size-4" />{tf('{n} min read', { n: minutes })}</span>
        </div>
      </header>
      {warning && !revealed ? (
        <div className="rounded-xl border border-dashed p-6">
          <p dir="auto" className="mb-3 font-semibold wrap-anywhere">{warning}</p>
          <Button variant="outline" onClick={() => setRevealedId(event.id)}>{t('Show article')}</Button>
        </div>
      ) : (
        <>
          {image && <BlobImage src={image} lazy={false} alt="" className="mb-6 w-full rounded-xl bg-muted/50 motion-reduce:[&_*]:animate-none" imgClassName="media-contain" />}
          <div ref={body}><ArticleMarkdown content={event.content} emojiTags={event.tags} /></div>
          {topics.length > 0 && <footer aria-label={t('Article topics')} className="mt-8 border-t pt-6"><TopicLinks topics={topics} /></footer>}
          <ArticleHighlights article={article} relays={relays} body={body} />
        </>
      )}
      <ArticleInteractions article={article} hints={relays} reader />
    </article>
  );
}

function ReaderSkeleton() {
  return (
    <div role="group" aria-busy="true" aria-label={t('Loading article')} className="space-y-6 px-4 py-8 motion-reduce:[&_*]:animate-none sm:px-8">
      <div className="space-y-2"><Skeleton className="h-10 w-full" /><Skeleton className="h-10 w-3/5" /></div>
      <div className="flex items-center gap-3"><Skeleton className="size-11 rounded-full" /><Skeleton className="h-4 w-32" /></div>
      <Skeleton className="aspect-video w-full rounded-xl" />
      <div className="space-y-3"><Skeleton className="h-4 w-full" /><Skeleton className="h-4 w-5/6" /><Skeleton className="h-4 w-3/4" /></div>
    </div>
  );
}

export function ArticlePage({ pubkey, identifier, relays = [] }: { pubkey: string; identifier: string; relays?: string[] }) {
  const { article, isLoading } = useArticle(pubkey, identifier, relays);
  const back = useBack('/social/reads');
  const blocked = useIsBlocked(pubkey);
  const { toast } = useToast();
  useSeoMeta({ title: `${article?.title ?? t('Article')} · nostr.buzz` });

  const copyLink = async () => {
    if (!article) return;
    try {
      await navigator.clipboard.writeText(new URL(articleRoute(article, relays), window.location.origin).href);
      toast({ title: t('Link copied') });
    } catch {
      toast({ title: t('Could not copy the link'), description: t('You can copy the address from your browser.'), variant: 'destructive' });
    }
  };

  return (
    <>
      <SocialHeader>
        <div className="flex h-14 items-center gap-2 px-2">
          <Button variant="ghost" size="icon" className="shrink-0 rounded-full pointer-coarse:size-11" aria-label={t('Back')} onClick={back}><ArrowLeft className="size-5" /></Button>
          <span className="font-display text-xl font-bold">{t('Article')}</span>
          {article && <Button variant="ghost" size="icon" className="ms-auto rounded-full" aria-label={t('Copy article link')} title={t('Copy article link')} onClick={copyLink}><Link2 /></Button>}
        </div>
        {article && <span aria-hidden="true" className="article-reading-progress" />}
      </SocialHeader>
      {blocked ? <FeedEmpty>{t('You blocked this person.')}</FeedEmpty>
        : article ? <Reader key={`${pubkey}:${identifier}`} article={article} relays={relays} />
        : isLoading ? <ReaderSkeleton />
        : <FeedEmpty><p className="font-semibold text-foreground">{t('Article unavailable')}</p><p className="mt-1">{t('This article couldn\'t be found on the connected relays.')}</p></FeedEmpty>}
    </>
  );
}
