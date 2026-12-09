import type { NostrEvent } from '@nostrify/nostrify';
import { ArrowUpRight, FileText, MessageSquareText, ShoppingBag } from 'lucide-react';
import { useRef } from 'react';
import { Link } from 'react-router-dom';

import { AuthorName } from '@/components/chat/UserAvatar';
import { BlobImage } from '@/components/media/BlobMedia';
import { useArticle } from '@/hooks/useArticles';
import { useNearViewport } from '@/hooks/useBlobUrl';
import { useIsBlocked } from '@/hooks/useBlockList';
import { useListing } from '@/hooks/useMarket';
import { useNote } from '@/hooks/useSocial';
import { t } from '@/lib/i18n';
import { tokenize } from '@/lib/messageParts';
import { sanitizeUrl } from '@/lib/sanitize';
import type { ChatReference } from '@/lib/social/chatReference';
import { formatPrice } from '@/lib/social/market';
import { contentWarning } from '@/lib/social/notes';

function notePreview(event: NostrEvent) {
  // Incoming imeta can describe extensionless image URLs as well as video posters.
  let image: string | undefined;
  for (const [tag, ...fields] of event.tags) {
    if (tag !== 'imeta') continue;
    const value = (name: string) => fields.find(field => field.startsWith(name + ' '))?.slice(name.length + 1);
    image = sanitizeUrl(value('image')) ?? (value('m')?.startsWith('image/') ? sanitizeUrl(value('url')) : undefined);
    if (image) break;
  }
  const text = tokenize(event.content).map(part => {
    if (part.type === 'url' && (part.media === 'image' || part.value === image)) {
      image ??= part.safe;
      return '';
    }
    return part.value;
  }).join('').trim();
  return { text, image };
}

function PreviewBody({ event, title, text, image }: { event: NostrEvent; title?: string; text: string; image?: string }) {
  const blocked = useIsBlocked(event.pubkey);
  const warning = contentWarning(event);
  if (blocked) return <span className="text-sm text-muted-foreground">{t('Blocked')}</span>;
  return <div className="flex min-w-0 items-center gap-3">
    <div className="min-w-0 flex-1">
      <AuthorName pubkey={event.pubkey} className="block truncate text-xs font-medium text-muted-foreground" />
      {title && !warning && <strong dir="auto" className="mt-0.5 line-clamp-2 text-sm wrap-anywhere">{title}</strong>}
      {(warning || text) && <p dir="auto" className="mt-1 line-clamp-2 text-sm leading-snug whitespace-normal wrap-anywhere">{warning ?? text}</p>}
    </div>
    {image && !warning && <BlobImage src={image} className="size-14 shrink-0 rounded-lg bg-muted" imgClassName="size-full object-contain" fallback={<span />} />}
  </div>;
}

function NotePreview({ reference }: { reference: ChatReference & { type: 'post' } }) {
  const { data: event, isLoading } = useNote(reference.id, reference.relays);
  if (!event || event.kind !== 1 || (reference.author && reference.author !== event.pubkey))
    return <PreviewFallback loading={isLoading} />;
  return <PreviewBody event={event} {...notePreview(event)} />;
}

function ArticlePreview({ reference }: { reference: ChatReference & { type: 'article' } }) {
  const { article, isLoading } = useArticle(reference.author, reference.identifier, reference.relays);
  if (!article) return <PreviewFallback loading={isLoading} />;
  return <PreviewBody event={article.event} title={article.title} text={article.summary || article.event.content} image={article.image} />;
}

function ListingPreview({ reference }: { reference: ChatReference & { type: 'listing' } }) {
  const { data: listing, isLoading } = useListing(reference.author, reference.identifier, reference.relays);
  if (!listing) return <PreviewFallback loading={isLoading} />;
  const price = listing.sold ? `${formatPrice(listing.price)} · ${t('Sold')}` : formatPrice(listing.price);
  return <PreviewBody event={listing.event} title={listing.title} text={price} image={listing.images[0]} />;
}

function PreviewFallback({ loading }: { loading: boolean }) {
  return loading ? <span aria-hidden="true" className="block h-3 w-28 rounded bg-foreground/10 motion-safe:animate-pulse" />
    : <span className="text-xs text-muted-foreground">{t('Preview unavailable')}</span>;
}

interface SummaryProps { reference: ChatReference; preview?: boolean }

export function SharedPostSummary({ reference, preview = true }: SummaryProps) {
  const box = useRef<HTMLDivElement>(null);
  const near = useNearViewport(box);
  const blocked = useIsBlocked(reference.author);
  return <div ref={box}>
    {blocked ? <span className="text-xs text-muted-foreground">{t('Blocked')}</span>
      : near && preview && (reference.type === 'article' ? <ArticlePreview reference={reference} />
        : reference.type === 'listing' ? <ListingPreview reference={reference} /> : <NotePreview reference={reference} />)}
  </div>;
}

export function SharedPostCard({ reference, preview = true }: SummaryProps) {
  const Icon = reference.type === 'article' ? FileText : reference.type === 'listing' ? ShoppingBag : MessageSquareText;
  const label = reference.type === 'article' ? t('Shared article') : reference.type === 'listing' ? t('Listing') : t('Shared post');
  return <Link to={reference.path} className="block w-64 max-w-full space-y-1.5 rounded-xl bg-foreground/5 px-3 py-2 text-start transition-colors hover:bg-foreground/10 focus-visible:ring-2 focus-visible:ring-ring">
    <span className="flex items-center gap-1.5 text-xs font-semibold">
      <Icon aria-hidden="true" className="size-3.5" />{label}
      <ArrowUpRight aria-hidden="true" className="ms-auto size-3.5 opacity-60" />
    </span>
    <SharedPostSummary reference={reference} preview={preview} />
  </Link>;
}
