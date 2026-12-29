import { tf } from '@/lib/i18n';
import { Clock3, EyeOff } from 'lucide-react';
import { Link } from 'react-router-dom';

import { ProfileLink } from '@/components/ProfileLink';
import { RelativeTime } from '@/components/RelativeTime';
import { CustomEmojiText } from '@/components/CustomEmoji';
import { ProfileEmojiText } from '@/components/chat/UserAvatar';
import { BlobImage } from '@/components/media/BlobMedia';
import { ArticleInteractions } from '@/components/social/ArticleInteractions';
import { SocialBlockMenu } from '@/components/social/SocialBlockMenu';
import { StoryAvatar } from '@/components/social/StoryAvatar';
import { useAuthor } from '@/hooks/useAuthor';
import { displayName } from '@/lib/format';
import { sanitizeUrl } from '@/lib/sanitize';
import { type Article, articleRoute } from '@/lib/social/articles';
import { contentWarning } from '@/lib/social/notes';

export function ArticleCard({ article }: { article: Article }) {
  const { pubkey } = article.event;
  const { data } = useAuthor(pubkey);
  const warning = contentWarning(article.event);
  const cover = !warning && sanitizeUrl(article.image);
  const summary = article.summary || article.event.content.trim().slice(0, 280);

  return (
    <article className="group relative isolate border-b px-4 py-4 hover:bg-muted/40 focus-within:bg-muted/40 motion-safe:transition-colors motion-safe:duration-150 sm:px-6">
      <div className="mb-2 flex min-w-0 items-center gap-2 text-sm">
        <span className="relative z-10 inline-flex shrink-0">
          <StoryAvatar pubkey={pubkey} metadata={data?.metadata} emojiTags={data?.event?.tags} className="size-6 text-xs" />
        </span>
        <ProfileLink pubkey={pubkey} className="relative z-10 min-w-0 truncate rounded-sm font-semibold hover:underline focus-visible:ring-2 focus-visible:ring-ring">
          <span dir="auto" className="truncate"><ProfileEmojiText text={displayName(pubkey, data?.metadata)} tags={data?.event?.tags ?? []} /></span>
        </ProfileLink>
        <RelativeTime seconds={article.publishedAt} className="relative z-10 shrink-0 text-muted-foreground" />
        <div className="relative z-10 ms-auto"><SocialBlockMenu pubkey={pubkey} /></div>
      </div>
      <div className="flex items-start gap-4">
        <div className="min-w-0 flex-1">
          <h2 className="line-clamp-3 text-xl leading-tight font-bold tracking-tight wrap-anywhere sm:text-2xl" dir="auto">
            <Link to={articleRoute(article)} className="outline-none after:absolute after:inset-0 after:z-1 focus-visible:after:ring-2 focus-visible:after:ring-ring focus-visible:after:ring-inset">
              <CustomEmojiText text={article.title} tags={article.event.tags} />
            </Link>
          </h2>
          {warning ? (
            <p className="mt-2 flex items-center gap-2 text-sm text-muted-foreground">
              <EyeOff aria-hidden="true" className="size-4 shrink-0" /><bdi className="line-clamp-2 wrap-anywhere">{warning}</bdi>
            </p>
          ) : summary && <p dir="auto" className="mt-1.5 line-clamp-2 leading-snug wrap-anywhere text-muted-foreground"><CustomEmojiText text={summary} tags={article.event.tags} /></p>}
        </div>
        {cover && (
          <BlobImage src={cover} className="pointer-events-none h-20 w-24 shrink-0 rounded-lg bg-muted motion-reduce:[&_*]:animate-none sm:h-24 sm:w-32"
            imgClassName="size-full object-contain" fallback={<span />} />
        )}
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
        <span className="inline-flex items-center gap-1 whitespace-nowrap"><Clock3 aria-hidden="true" className="size-3.5" />{tf('{n} min read', { n: article.minutes })}</span>
        {!warning && article.topics.slice(0, 3).map(topic => (
          <span key={topic} dir="auto" className="max-w-36 truncate rounded-full bg-muted px-2 py-1">#{topic}</span>
        ))}
      </div>
      <ArticleInteractions article={article} />
    </article>
  );
}
