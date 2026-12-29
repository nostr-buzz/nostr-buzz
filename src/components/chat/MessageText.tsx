import { EyeOff, Image as ImageIcon, PlayCircle } from 'lucide-react';
import { type ReactNode, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';

import { CustomEmojiText } from '@/components/CustomEmoji';
import { ProfileLink } from '@/components/ProfileLink';
import { EmbedCard } from '@/components/chat/EmbedCard';
import { LinkPreviewCard } from '@/components/chat/LinkPreviewCard';
import { LocationCard } from '@/components/chat/LocationCard';
import { AuthorName } from '@/components/chat/UserAvatar';
import { BlobAudio, BlobImage, BlobVideo, FramedImage, RemoteFileCard } from '@/components/media/BlobMedia';
import { AltBadge, type CarouselSlide, MediaCarousel } from '@/components/media/MediaCarousel';
import { MediaGrid } from '@/components/media/MediaGrid';
import type { ViewerItem } from '@/contexts/MediaViewerContext';
import { useMediaViewer } from '@/hooks/useMediaViewer';
import type { MediaKind } from '@/lib/media/blobs';
import { useMediaSize } from '@/hooks/useMediaSize';
import { useLinkPreviewsOn } from '@/hooks/useLinkPreview';
import { mapLinkPlace } from '@/lib/location';
import { type Embed, parseEmbed } from '@/lib/media/embeds';
import { frameRatio, type MediaSize, naturalBoxWidth } from '@/lib/media/dimensions';
import { type Part, type QuoteRef, tokenize, tokenizeEmojiMessage, tokenizeFormatted, type UrlPart } from '@/lib/messageParts';
import { Marked } from '@/components/chat/MessageMarks';
import { chatReference, type ChatReference } from '@/lib/social/chatReference';
import { cn } from '@/lib/utils';

import { locale, t, tf } from '@/lib/i18n';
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
  /** Pixel sizes of linked photos and videos (imeta `dim`), so their boxes are right before they load. */
  mediaSizes?: ReadonlyMap<string, MediaSize>;
  /** What linked photos show (imeta `alt`), for screen readers and an ALT badge. */
  mediaAlts?: ReadonlyMap<string, string>;
  /** Draw quoted posts (nostr:note / nevent) under the text; without it they show as links. */
  renderQuote?: (quote: QuoteRef) => ReactNode;
  renderShared?: (reference: ChatReference) => ReactNode;
  /** Color #hashtags. */
  hashtags?: boolean;
  /** Inside a chat bubble: media is smaller, and audio and files sit in the bubble without their own frame. */
  compact?: boolean;
  /** Photos, videos and link cards wait behind this until asked for; nothing of theirs loads before. */
  cover?: { label: string; onShow: () => void };
  /** Fit the full frame of published media and composer previews. */
  fullMedia?: boolean;
  /** In a feed: long text stops after twelve lines, with Show more to read the rest in place. */
  clamp?: boolean;
  /**
   * How several photos and videos of one post are laid out: one at a time (`carousel`), or all
   * in one block like X (`grid`), where a lone video also plays by itself while on screen.
   * Only posts in Hive ask for the grid; chat messages are untouched by it.
   */
  mediaLayout?: 'carousel' | 'grid';
  /** Chat messages: bold, italic, strike, hidden text and code are read from the text. */
  formatting?: boolean;
}

/** Photos and videos a post in a grid hands to the viewer; four show, the rest are behind "+N". */
const GRID_MEDIA_LIMIT = 60;

/** Videos and songs from other sites that one post plays. */
const MAX_EMBEDS = 3;

/** Shorter text than this never needs measuring: it cannot fill twelve lines. */
const CLAMP_MIN_CHARS = 280;
const CLAMP_MIN_BREAKS = 8;

/**
 * Renders message text with safe links, media and @mentions. Never injects HTML. Media is shown
 * from memory (blob:) and pictures open in the in-app viewer, so original addresses stay hidden.
 */
export function MessageText({ content, emojiTags, className, previews = true, imageUrls, videoUrls, posters, mediaSizes, mediaAlts, renderQuote, renderShared, hashtags = false, compact = false, fullMedia = true, clamp = false, cover, mediaLayout = 'carousel', formatting = false }: MessageTextProps) {
  const paragraph = useRef<HTMLParagraphElement>(null);
  const [expanded, setExpanded] = useState(false);
  const [cut, setCut] = useState(false);
  const mayBeLong = clamp && (content.length > CLAMP_MIN_CHARS || content.split('\n', CLAMP_MIN_BREAKS + 1).length > CLAMP_MIN_BREAKS);
  const clamped = mayBeLong && !expanded;
  useLayoutEffect(() => {
    const element = paragraph.current;
    // One line of slack: a post a hair over the limit is shown whole.
    if (clamped && element) setCut(element.scrollHeight > element.clientHeight + 1);
  }, [clamped, content]);
  const viewer = useMediaViewer();
  const tagged = !!emojiTags?.some(([tag]) => tag === 'emoji');
  const keepCode = tagged || !!renderShared;
  const parts = useMemo(() => (formatting ? tokenizeFormatted : keepCode ? tokenizeEmojiMessage : tokenize)(content, imageUrls, videoUrls), [content, imageUrls, videoUrls, keepCode, formatting]);
  const inChat = !!renderShared;
  const shared = useMemo(() => {
    const refs = new Map<Part, ChatReference>();
    if (inChat) for (const part of parts) {
      if (part.type !== 'quote' && part.type !== 'article' && part.type !== 'listing' && part.type !== 'url') continue;
      const reference = chatReference(part.value);
      if (reference) refs.set(part, reference);
    }
    return refs;
  }, [inChat, parts]);
  const cards = new Map([...shared].slice(0, 2));
  const quotes = renderQuote ? parts.filter((part): part is Extract<Part, { type: 'quote' }> => part.type === 'quote').slice(0, 2) : [];

  const withMedia = (kind: MediaKind, limit: number) =>
    previews ? parts.filter((part): part is UrlPart & { safe: string } => part.type === 'url' && part.media === kind && !!part.safe && !shared.has(part)).slice(0, limit) : [];
  const grid = fullMedia && mediaLayout === 'grid';
  const images = withMedia('image', grid ? GRID_MEDIA_LIMIT : 4);
  const videos = withMedia('video', grid ? GRID_MEDIA_LIMIT : fullMedia ? 4 : 2);
  const audios = withMedia('audio', 2);
  const files = withMedia('file', 3);
  const shown = new Set<(typeof parts)[number]>([...images, ...videos, ...audios, ...files]);

  const sizeOf = (part: UrlPart & { safe: string }) => mediaSizes?.get(part.value) ?? mediaSizes?.get(part.safe);
  const altOf = (part: UrlPart & { safe: string }) => mediaAlts?.get(part.value) ?? mediaAlts?.get(part.safe);
  // Several photos or videos of a post go together, in the order they were written: in Hive's
  // posts as one grid (two side by side, three as one tall and two stacked, four as a square,
  // more behind "+N"), elsewhere one at a time in a carousel.
  const visual = new Set<(typeof parts)[number]>([...images, ...videos]);
  const slides: CarouselSlide[] | undefined = fullMedia && visual.size > 1
    ? parts.filter((part): part is UrlPart & { safe: string } => visual.has(part)).map((part) => ({
      kind: part.media === 'video' ? 'video' : 'image',
      src: part.safe,
      size: sizeOf(part),
      poster: part.media === 'video' ? posters?.get(part.safe) : undefined,
      alt: part.media === 'video' ? undefined : altOf(part),
    }))
    : undefined;

  /** Pictures and videos of this message, in the order shown, for the viewer. */
  const gallery: ViewerItem[] = slides
    ? slides.map(({ kind, src }) => ({ kind, src }))
    : [...images.map((part) => ({ kind: 'image' as const, src: part.safe })), ...videos.map((part) => ({ kind: 'video' as const, src: part.safe }))];
  const openAt = (src: string) => viewer.open(gallery, Math.max(0, gallery.findIndex((item) => item.src === src)));

  // A map link in a chat is a shared place: drawn as a location card, without fetching the page.
  const spot = inChat && previews ? findPlace(parts, shared) : undefined;

  // YouTube, Spotify and the like play in place.
  const embedding = useLinkPreviewsOn() && previews;
  const embeds = new Map<(typeof parts)[number], Embed>();
  if (embedding) {
    for (const part of parts) {
      if (part.type !== 'url' || part.media || !part.safe || shared.has(part)) continue;
      const embed = parseEmbed(part.safe);
      if (!embed || [...embeds.values()].some(({ player }) => player === embed.player)) continue;
      embeds.set(part, embed);
      if (embeds.size === MAX_EMBEDS) break;
    }
  }

  /** Parts drawn below the text (media, cards, quotes) leave no trace in it. */
  const movedOut = (part: (typeof parts)[number]) => shown.has(part) || part === spot?.part || embeds.has(part) || (part.type !== 'code' && cards.has(part)) || (part.type === 'quote' && !!renderQuote);
  const onlyMedia =
    (shown.size > 0 || cards.size > 0 || embeds.size > 0 || !!spot) &&
    parts.every((part) => movedOut(part) || (part.type === 'text' && !part.value.trim()));
  const texts = tidyText(parts, movedOut);
  // One card for the first web link (not media), like other messengers.
  const linkCard = previews ? parts.find((part): part is UrlPart => part.type === 'url' && !part.media && !!part.safe && !shared.has(part) && !embeds.has(part) && part !== spot?.part)?.safe : undefined;

  const covered = !!cover && (visual.size > 0 || embeds.size > 0 || !!linkCard);

  const nodes: ReactNode[] = parts.map((part, index) => {
    if (part.type === 'code') return part.value;
    if (cards.has(part)) return null;
    const reference = shared.get(part);
    if (reference) {
      const label = reference.type === 'article' ? t('Read article') : reference.type === 'listing' ? t('View listing') : t('Open post');
      return <Link key={index} to={reference.path} className="font-semibold">{label}</Link>;
    }
    if (part.type === 'text') return <CustomEmojiText key={index} text={texts.get(index) ?? part.value} tags={emojiTags} />;
    if (part.type === 'article') return <Link key={index} to={`/${part.reference}`} className="font-semibold hover:opacity-80">{t('Read article')}</Link>;
    if (part.type === 'listing') return <Link key={index} to={`/${part.reference}`} className="font-semibold hover:opacity-80">{t('View listing')}</Link>;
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
        <ProfileLink
          key={index}
          pubkey={part.pubkey}
          className="font-semibold hover:opacity-80"
        >
          @<AuthorName pubkey={part.pubkey} />
        </ProfileLink>
      );
    }
    if (!part.safe) return part.value;
    // Media and places shown below aren't repeated as an address in the text.
    if (shown.has(part) || embeds.has(part) || part === spot?.part) return null;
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
        <p ref={paragraph} dir="auto" data-message-text="" className={cn('whitespace-pre-wrap break-words [overflow-wrap:anywhere]', clamped && 'line-clamp-[12]')}>
          {formatting ? nodes.map((node, index) => (node == null ? node : <Marked key={index} part={parts[index]}>{node}</Marked>)) : nodes}
        </p>
      )}
      {!onlyMedia && mayBeLong && (cut || expanded) && (
        <button type="button" aria-expanded={expanded}
          onClick={(event) => {
            event.stopPropagation();
            setExpanded(!expanded);
          }}
          className="relative mt-1 rounded-sm font-semibold text-amber-700 hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none dark:text-amber-400 pointer-coarse:after:absolute pointer-coarse:after:-inset-x-2 pointer-coarse:after:-inset-y-3">
          {expanded ? t('Show less') : t('Show more')}
        </button>
      )}
      {covered && <MediaCover cover={cover} count={visual.size} className={cn(!onlyMedia && 'mt-2')} />}
      {!covered && slides && grid && <MediaGrid items={slides} onOpen={(index) => viewer.open(gallery, index)} className={cn(!onlyMedia && 'mt-1.5')} />}
      {!covered && slides && !grid && <MediaCarousel slides={slides} onOpen={(index) => viewer.open(gallery, index)} className={cn(!onlyMedia && 'mt-1.5')} />}
      {!covered && !slides && images.length > 0 && (
        <div className={cn(fullMedia ? 'media-gallery' : 'grid gap-1 overflow-hidden rounded-xl', !onlyMedia && 'mt-1.5', !fullMedia && images.length > 1 && 'grid-cols-2', compact && 'w-72 max-w-full')}>
          {images.map((image, index) => (
            <ImageTile
              key={`${image.safe}-${index}`}
              src={image.safe}
              size={sizeOf(image)}
              alt={altOf(image)}
              count={images.length}
              index={index}
              fullMedia={fullMedia}
              onOpen={() => openAt(image.safe)}
            />
          ))}
        </div>
      )}
      {!covered && !slides && videos.map((video) => (
        <BlobVideo
          key={video.safe}
          src={video.safe}
          poster={posters?.get(video.safe)}
          size={sizeOf(video)}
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
      {spot && <LocationCard place={spot.place} url={spot.url} className={cn(!onlyMedia && 'mt-1.5')} />}
      {!covered && [...embeds.values()].map((embed, index) => (
        <EmbedCard key={embed.player} embed={embed} className={cn((index > 0 || !onlyMedia) && 'mt-2', compact && 'w-72 max-w-full')} />
      ))}
      {!covered && linkCard && <LinkPreviewCard url={linkCard} fullMedia={fullMedia} />}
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

/** Stands where a stranger's photos and videos would, until they are asked for. */
function MediaCover({ cover, count, className }: { cover: { label: string; onShow: () => void } | undefined; count: number; className?: string }) {
  return (
    <button type="button" onClick={(event) => { event.stopPropagation(); cover?.onShow(); }}
      className={cn('flex min-h-16 w-full items-center gap-3 rounded-xl border border-dashed px-4 py-3 text-start text-sm text-muted-foreground hover:bg-accent/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none', className)}>
      <EyeOff aria-hidden="true" className="size-5 shrink-0" />
      <span className="min-w-0 flex-1">{cover?.label}{count > 1 && ` · ${count.toLocaleString(locale())}`}</span>
      <span className="shrink-0 font-semibold text-foreground">{t('Show')}</span>
    </button>
  );
}

/** The first plain map link (not media, not a shared post) and the place it points at. */
function findPlace(parts: readonly (Part | { type: 'code'; value: string })[], shared: ReadonlyMap<unknown, ChatReference>) {
  for (const part of parts) {
    if (part.type !== 'url' || part.media || !part.safe || shared.has(part)) continue;
    const place = mapLinkPlace(part.safe);
    if (place) return { part, place, url: part.safe };
  }
  return undefined;
}

/**
 * The text around links that moved out of it (media shown below), without the blank lines they
 * leave behind: no space at the start or end, and no doubled break where a link stood alone.
 */
function tidyText<T extends Part | { type: 'code'; value: string }>(parts: readonly T[], movedOut: (part: T) => boolean): Map<number, string> {
  const texts = new Map<number, string>();
  let atBreak = true;
  let skipped = false;
  let last = -1;
  for (let index = 0; index < parts.length; index++) {
    const part = parts[index];
    if (movedOut(part)) {
      skipped = true;
      continue;
    }
    if (part.type === 'text') {
      const value = atBreak && (skipped || last < 0) ? part.value.replace(/^\s+/, '') : part.value;
      texts.set(index, value);
      // Nothing left of it (a break between two links): it changes nothing around it.
      if (!value) continue;
      atBreak = /\n\s*$/.test(value);
    } else {
      atBreak = false;
    }
    skipped = false;
    last = index;
  }
  const end = texts.get(last);
  if (end !== undefined) texts.set(last, end.trimEnd());
  return texts;
}

/**
 * One photo of a post or message. Its box has the photo's shape before it loads, so the text
 * and posts around it stay put. A lone photo in a post is shown whole and as large as fits;
 * several share a grid. In a chat bubble photos fill their tile.
 */
function ImageTile({ src, size: given, alt, count, index, fullMedia, onOpen }: {
  src: string;
  size?: MediaSize;
  /** What the photo shows, from the post. */
  alt?: string;
  count: number;
  index: number;
  fullMedia: boolean;
  onOpen: () => void;
}) {
  const { size, learn, box } = useMediaSize(src, given);
  const single = count === 1;
  const open = single ? t('Open photo') : tf('Open photo {n} of {total}', { n: index + 1, total: count });
  const label = alt ? `${open}: ${alt}` : open;
  const tile = 'group relative block overflow-hidden bg-black/5 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-offset-2 focus-visible:ring-offset-background dark:bg-white/5';

  if (fullMedia) {
    // Posts: the photo's own shape, whole. Only extreme strips get bars. A photo narrower than
    // the post keeps its own size; a wider one fits the post's width. Never enlarged.
    const ratio = frameRatio(size, 1, single ? 0.3 : 0.75, single ? 5 : 1.5);
    const natural = single ? naturalBoxWidth(size, ratio) : undefined;
    const photo = (
      <button
        ref={box}
        type="button"
        onClick={onOpen}
        aria-label={label}
        className={cn(tile, 'min-w-0 rounded-xl', single ? 'w-full' : 'grid place-items-center')}
        style={natural ? { width: `min(100%, ${natural}px)` } : undefined}
      >
        <FramedImage src={src} alt={alt} ratio={ratio} fit="scale-down" onSize={learn} className={single ? undefined : 'max-h-(--media-max-height)'} />
      </button>
    );
    // The badge sits beside the photo's button, not in it: buttons don't nest.
    return alt ? <div className="relative grid min-w-0">{photo}<AltBadge alt={alt} /></div> : photo;
  }

  if (!single) {
    return (
      <button
        type="button"
        onClick={onOpen}
        aria-label={label}
        className={cn(tile, 'aspect-square', count === 3 && index === 0 && 'row-span-2 aspect-auto')}
      >
        <BlobImage
          src={src}
          alt={alt}
          className="size-full"
          imgClassName="size-full object-cover transition-transform duration-300 group-hover:scale-[1.02] motion-reduce:transition-none motion-reduce:group-hover:scale-100"
        />
      </button>
    );
  }

  return (
    <button ref={box} type="button" onClick={onOpen} aria-label={label} className={tile}>
      <FramedImage
        src={src}
        alt={alt}
        ratio={frameRatio(size, 4 / 3, 0.9, 1.9)}
        fit="cover"
        onSize={learn}
        imgClassName="transition-transform duration-300 group-hover:scale-[1.02] motion-reduce:transition-none motion-reduce:group-hover:scale-100"
      />
    </button>
  );
}
