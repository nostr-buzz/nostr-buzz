import { Clock3, EyeOff } from 'lucide-react';
import { nip19 } from 'nostr-tools';
import { Link } from 'react-router-dom';

import { CustomEmojiText } from '@/components/CustomEmoji';
import { ProfileAvatar, ProfileEmojiText } from '@/components/chat/UserAvatar';
import { BlobImage } from '@/components/media/BlobMedia';
import { ArticleInteractions } from '@/components/social/ArticleInteractions';
import { SocialBlockMenu } from '@/components/social/SocialBlockMenu';
import { useAuthor } from '@/hooks/useAuthor';
import { displayName } from '@/lib/format';
import { sanitizeUrl } from '@/lib/sanitize';
import { type Article, articleRoute } from '@/lib/social/articles';
import { contentWarning, timeAgo } from '@/lib/social/notes';

export function ArticleCard({ article }: { article: Article }) {
  const { pubkey } = article.event;
  const { data } = useAuthor(pubkey);
  const warning = contentWarning(article.event);
  const cover = !warning && sanitizeUrl(article.image);
  const summary = article.summary || article.event.content.trim().slice(0, 280);
  const date = new Date(article.publishedAt * 1000);

  return (
    <article className="group relative isolate border-b px-4 py-4 hover:bg-muted/40 focus-within:bg-muted/40 motion-safe:transition-colors motion-safe:duration-150 sm:px-6">
      <div className="mb-2 flex min-w-0 items-center gap-2 text-sm">
        <Link to={`/${nip19.npubEncode(pubkey)}`} className="relative z-10 inline-flex min-w-0 items-center gap-2 rounded-sm font-semibold hover:underline focus-visible:ring-2 focus-visible:ring-ring">
          <ProfileAvatar pubkey={pubkey} metadata={data?.metadata} emojiTags={data?.event?.tags} className="size-6 shrink-0 text-xs" />
          <span dir="auto" className="truncate"><ProfileEmojiText text={displayName(pubkey, data?.metadata)} tags={data?.event?.tags ?? []} /></span>
        </Link>
        {Number.isFinite(date.getTime()) && (
          <time dateTime={date.toISOString()} title={date.toLocaleDateString()} className="shrink-0 text-muted-foreground">
            · {timeAgo(article.publishedAt)}
          </time>
        )}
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
            imgClassName="size-full object-cover motion-safe:transition-transform motion-safe:duration-200 motion-safe:group-hover:scale-105 motion-safe:group-focus-within:scale-105" fallback={<span />} />
        )}
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
        <span className="inline-flex items-center gap-1 whitespace-nowrap"><Clock3 aria-hidden="true" className="size-3.5" />{article.minutes} min read</span>
        {!warning && article.topics.slice(0, 3).map(topic => (
          <span key={topic} dir="auto" className="max-w-36 truncate rounded-full bg-muted px-2 py-1">#{topic}</span>
        ))}
      </div>
      <ArticleInteractions article={article} />
    </article>
  );
}
