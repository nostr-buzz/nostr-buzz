import { Image as ImageIcon, PlayCircle } from 'lucide-react';
import { nip19 } from 'nostr-tools';
import { type ReactNode, useMemo } from 'react';
import { Link } from 'react-router-dom';

import { CustomEmojiText } from '@/components/CustomEmoji';
import { LinkPreviewCard } from '@/components/chat/LinkPreviewCard';
import { AuthorName } from '@/components/chat/UserAvatar';
import { BlobAudio, BlobImage, BlobVideo, RemoteFileCard } from '@/components/media/BlobMedia';
import type { ViewerItem } from '@/contexts/MediaViewerContext';
import { useMediaViewer } from '@/hooks/useMediaViewer';
import type { MediaKind } from '@/lib/media/blobs';
import { type Part, type QuoteRef, tokenize, tokenizeEmojiMessage, type UrlPart } from '@/lib/messageParts';
import { chatReference, type ChatReference } from '@/lib/social/chatReference';
import { cn } from '@/lib/utils';

import { t, tf } from '@/lib/i18n';
export type { QuoteRef } from '@/lib/messageParts';

function prettyUrl(url: string): string {
  return url.replace(/^https?:\/\//, '').replace(/\/$/, '');
}

interface MessageTextProps {
  content: string;
  emojiTags?: readonly string[][];
  className?: string;
  /** Show pictures, videos, audio and files inline, and a card for the first web link. */
  previews?: boolean;
  /** Links known to be images (from a post's imeta tags), for image URLs without an extension. */
  imageUrls?: ReadonlySet<string>;
  /** Links known to be videos (imeta), likewise. */
  videoUrls?: ReadonlySet<string>;
  /** A cover picture for a video link (imeta `image`). */
  posters?: ReadonlyMap<string, string>;
  /** Draw quoted posts (nostr:note / nevent) under the text; without it they show as links. */
  renderQuote?: (quote: QuoteRef) => ReactNode;
  renderShared?: (reference: ChatReference) => ReactNode;
  /** Color #hashtags. */
  hashtags?: boolean;
  /** Inside a chat bubble: media is smaller, and audio and files sit in the bubble without their own frame. */
  compact?: boolean;
  /** Fit the full frame of published media and composer previews. */
  fullMedia?: boolean;
}

/**
 * Renders message text with safe links, media and @mentions. Never injects HTML. Media is shown
 * from memory (blob:) and pictures open in the in-app viewer, so original addresses stay hidden.
 */
export function MessageText({ content, emojiTags, className, previews = true, imageUrls, videoUrls, posters, renderQuote, renderShared, hashtags = false, compact = false, fullMedia = true }: MessageTextProps) {
  const viewer = useMediaViewer();
  const tagged = !!emojiTags?.some(([tag]) => tag === 'emoji');
  const keepCode = tagged || !!renderShared;
  const parts = useMemo(() => (keepCode ? tokenizeEmojiMessage : tokenize)(content, imageUrls, videoUrls), [content, imageUrls, videoUrls, keepCode]);
  const inChat = !!renderShared;
  const shared = useMemo(() => {
    const refs = new Map<Part, ChatReference>();
    if (inChat) for (const part of parts) {
      if (part.type !== 'quote' && part.type !== 'article' && part.type !== 'url') continue;
      const reference = chatReference(part.value);
      if (reference) refs.set(part, reference);
    }
    return refs;
  }, [inChat, parts]);
  const cards = new Map([...shared].slice(0, 2));
  const quotes = renderQuote ? parts.filter((part): part is Extract<Part, { type: 'quote' }> => part.type === 'quote').slice(0, 2) : [];

  const withMedia = (kind: MediaKind, limit: number) =>
    previews ? parts.filter((part): part is UrlPart & { safe: string } => part.type === 'url' && part.media === kind && !!part.safe && !shared.has(part)).slice(0, limit) : [];
  const images = withMedia('image', 4);
  const videos = withMedia('video', fullMedia ? 4 : 2);
  const audios = withMedia('audio', 2);
  const files = withMedia('file', 3);
  const shown = new Set<(typeof parts)[number]>([...images, ...videos, ...audios, ...files]);

  /** Pictures and videos of this message, in order, for the viewer. */
  const gallery: ViewerItem[] = [...images.map((part) => ({ kind: 'image' as const, src: part.safe })), ...videos.map((part) => ({ kind: 'video' as const, src: part.safe }))];
  const openAt = (src: string) => viewer.open(gallery, Math.max(0, gallery.findIndex((item) => item.src === src)));

  const onlyMedia =
    (shown.size > 0 || cards.size > 0) &&
    parts.every((part) => shown.has(part) || (part.type !== 'code' && cards.has(part)) || (part.type === 'text' && !part.value.trim()) || (part.type === 'quote' && !!renderQuote));
  // One card for the first web link (not media), like other messengers.
  const linkCard = previews ? parts.find((part): part is UrlPart => part.type === 'url' && !part.media && !!part.safe && !shared.has(part))?.safe : undefined;

  const nodes: ReactNode[] = parts.map((part, index) => {
    if (part.type === 'code') return part.value;
    if (cards.has(part)) return null;
    const reference = shared.get(part);
    if (reference) return <Link key={index} to={reference.path} className="font-semibold">{reference.type === 'article' ? t('Read article') : t('Open post')}</Link>;
    if (part.type === 'text') return <CustomEmojiText key={index} text={part.value} tags={emojiTags} />;
    if (part.type === 'article') return <Link key={index} to={`/${part.reference}`} className="font-semibold hover:opacity-80">{t('Read article')}</Link>;
    if (part.type === 'hashtag') {
      return hashtags ? (
        <Link key={index} to={`/social/explore?q=${encodeURIComponent(part.value)}`} className="font-semibold text-amber-700 hover:opacity-80 dark:text-amber-400">
          {part.value}
        </Link>
      ) : (
        part.value
      );
    }
    if (part.type === 'quote') {
      // Shown as a card below; otherwise a plain link to the post.
      if (renderQuote) return null;
      return (
        <Link key={index} to={`/${part.quote.reference}`} className="font-semibold hover:opacity-80">
          {`${part.quote.reference.slice(0, 12)}…`}
        </Link>
      );
    }
    if (part.type === 'mention') {
      return (
        <Link
          key={index}
          to={`/${nip19.npubEncode(part.pubkey)}`}
          className="font-semibold hover:opacity-80"
        >
          @<AuthorName pubkey={part.pubkey} />
        </Link>
      );
    }
    if (!part.safe) return part.value;
    // Media shown below isn't repeated as an address in the text.
    if (shown.has(part)) return null;
    if (part.media === 'image' || part.media === 'video') {
      // Without inline previews, pictures and videos still open in the app, never in a new tab.
      const safe = part.safe;
      const kind = part.media;
      return (
        <button
          key={index}
          type="button"
          onClick={() => viewer.open([{ kind, src: safe }])}
          className="inline-flex items-center gap-1 rounded font-semibold hover:opacity-80 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        >
          {kind === 'image' ? <ImageIcon className="size-4" /> : <PlayCircle className="size-4" />}
          {kind === 'image' ? t('Photo') : t('Video')}
        </button>
      );
    }
    return (
      <a
        key={index}
        href={part.safe}
        target="_blank"
        rel="noopener noreferrer nofollow"
        className="font-semibold [overflow-wrap:anywhere] hover:opacity-80"
      >
        {prettyUrl(part.value)}
      </a>
    );
  });

  return (
    <div className={cn('min-w-0', className)}>
      {!onlyMedia && (
        <p dir="auto" className="whitespace-pre-wrap break-words [overflow-wrap:anywhere]">
          {nodes}
        </p>
      )}
      {images.length > 0 && (
        <div className={cn(fullMedia ? 'media-gallery' : 'grid gap-1 overflow-hidden rounded-xl', !onlyMedia && 'mt-1.5', !fullMedia && images.length > 1 && 'grid-cols-2', compact && 'w-72 max-w-full')}>
          {images.map((image, index) => (
            <button
              key={`${image.safe}-${index}`}
              type="button"
              onClick={() => openAt(image.safe)}
              aria-label={images.length > 1 ? tf('Open photo {n} of {total}', { n: index + 1, total: images.length }) : t('Open photo')}
              className={cn(
                'group relative block overflow-hidden bg-black/5 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none dark:bg-white/5',
                fullMedia && 'grid min-w-0 place-items-center rounded-xl',
                !fullMedia && (images.length > 1 ? 'aspect-square' : compact ? 'min-h-24' : 'min-h-40'),
                !fullMedia && images.length === 3 && index === 0 && 'row-span-2 aspect-auto',
              )}
            >
              <BlobImage
                src={image.safe}
                className={fullMedia ? 'w-full' : 'size-full'}
                imgClassName={fullMedia ? 'media-contain' : cn(
                  'w-full object-cover transition-transform duration-300 group-hover:scale-[1.02] motion-reduce:transition-none motion-reduce:group-hover:scale-100',
                  images.length > 1 ? 'h-full' : compact ? 'max-h-80' : 'max-h-[28rem]',
                )}
              />
            </button>
          ))}
        </div>
      )}
      {videos.map((video) => (
        <BlobVideo
          key={video.safe}
          src={video.safe}
          poster={posters?.get(video.safe)}
          fullMedia={fullMedia}
          onExpand={() => openAt(video.safe)}
          className={cn(!onlyMedia && 'mt-1.5', compact && 'w-72 max-w-full')}
        />
      ))}
      {(audios.length > 0 || files.length > 0) && (
        <div className={cn('flex flex-col gap-1.5', !onlyMedia && 'mt-1.5')}>
          {audios.map((audio) => (
            <BlobAudio key={audio.safe} src={audio.safe} framed={!compact} />
          ))}
          {files.map((file) => (
            <RemoteFileCard key={file.safe} src={file.safe} framed={!compact} />
          ))}
        </div>
      )}
      {linkCard && <LinkPreviewCard url={linkCard} fullMedia={fullMedia} />}
      {[...cards.values()].map((reference, i) => (
        <div key={i} className={cn((i > 0 || !onlyMedia) && 'mt-2')}>{renderShared?.(reference)}</div>
      ))}
      {quotes.map((part, index) => (
        <div key={index} className="mt-2">
          {renderQuote?.(part.quote)}
        </div>
      ))}
    </div>
  );
}
