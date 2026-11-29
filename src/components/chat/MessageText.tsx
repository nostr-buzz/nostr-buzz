import { Image as ImageIcon, PlayCircle } from 'lucide-react';
import { nip19 } from 'nostr-tools';
import { type ReactNode, useMemo } from 'react';
import { Link } from 'react-router-dom';

import { LinkPreviewCard } from '@/components/chat/LinkPreviewCard';
import { AuthorName } from '@/components/chat/UserAvatar';
import { BlobAudio, BlobImage, BlobVideo, RemoteFileCard } from '@/components/media/BlobMedia';
import type { ViewerItem } from '@/contexts/MediaViewerContext';
import { useMediaViewer } from '@/hooks/useMediaViewer';
import type { MediaKind } from '@/lib/media/blobs';
import { sanitizeUrl } from '@/lib/sanitize';
import { cn } from '@/lib/utils';

/** A `nostr:note1…` / `nostr:nevent1…` reference in a post, shown as a quote card. */
export interface QuoteRef {
  /** The bech32 identifier (without `nostr:`). */
  reference: string;
  id: string;
  relays: string[];
}

type UrlPart = { type: 'url'; value: string; safe?: string; media?: MediaKind };

type Part =
  | { type: 'text'; value: string }
  | UrlPart
  | { type: 'mention'; value: string; pubkey: string }
  | { type: 'quote'; value: string; quote: QuoteRef }
  | { type: 'hashtag'; value: string };

const TOKEN = /(https?:\/\/[^\s<>"']+|nostr:(?:npub1|nprofile1|note1|nevent1)[0-9a-z]+|#[\p{L}\p{N}_]{1,64})/giu;
const IMAGE_URL = /\.(?:png|jpe?g|gif|webp|avif|svg)(?:[?#]\S*)?$/i;
const VIDEO_URL = /\.(?:mp4|webm|mov|m4v)(?:[?#]\S*)?$/i;
const AUDIO_URL = /\.(?:mp3|m4a|ogg|oga|opus|wav|flac|aac)(?:[?#]\S*)?$/i;
const FILE_URL = /\.(?:pdf|zip|rar|7z|gz|tar|docx?|xlsx?|pptx?|odt|ods|txt|csv|epub)(?:[?#]\S*)?$/i;
const TRAILING_PUNCTUATION = /[.,!?;:)\]}'"]+$/;

function mediaOf(url: string, imageUrls?: ReadonlySet<string>, videoUrls?: ReadonlySet<string>): MediaKind | undefined {
  if (IMAGE_URL.test(url) || imageUrls?.has(url)) return 'image';
  if (VIDEO_URL.test(url) || videoUrls?.has(url)) return 'video';
  if (AUDIO_URL.test(url)) return 'audio';
  if (FILE_URL.test(url)) return 'file';
  return undefined;
}

function tokenize(content: string, imageUrls?: ReadonlySet<string>, videoUrls?: ReadonlySet<string>): Part[] {
  const parts: Part[] = [];
  let last = 0;
  for (const match of content.matchAll(TOKEN)) {
    const index = match.index ?? 0;
    let token = match[0];
    let trailing = '';
    const punctuation = token.match(TRAILING_PUNCTUATION);
    if (punctuation && token.startsWith('http')) {
      trailing = punctuation[0];
      token = token.slice(0, -trailing.length);
    }
    if (index > last) parts.push({ type: 'text', value: content.slice(last, index) });

    if (token.startsWith('#')) {
      // A hashtag only at the start of a word (not in "a#b").
      const before = index > 0 ? content[index - 1] : ' ';
      parts.push(/\s/.test(before) ? { type: 'hashtag', value: token } : { type: 'text', value: token });
    } else if (token.startsWith('nostr:')) {
      try {
        const decoded = nip19.decode(token.slice(6));
        if (decoded.type === 'npub') parts.push({ type: 'mention', value: token, pubkey: decoded.data });
        else if (decoded.type === 'nprofile') parts.push({ type: 'mention', value: token, pubkey: decoded.data.pubkey });
        else if (decoded.type === 'note') parts.push({ type: 'quote', value: token, quote: { reference: token.slice(6), id: decoded.data, relays: [] } });
        else if (decoded.type === 'nevent') {
          parts.push({ type: 'quote', value: token, quote: { reference: token.slice(6), id: decoded.data.id, relays: decoded.data.relays ?? [] } });
        } else parts.push({ type: 'text', value: token });
      } catch {
        parts.push({ type: 'text', value: token });
      }
    } else {
      const safe = sanitizeUrl(token);
      parts.push({ type: 'url', value: token, safe, media: safe ? mediaOf(token, imageUrls, videoUrls) : undefined });
    }

    if (trailing) parts.push({ type: 'text', value: trailing });
    last = index + match[0].length;
  }
  if (last < content.length) parts.push({ type: 'text', value: content.slice(last) });
  return parts;
}

function prettyUrl(url: string): string {
  return url.replace(/^https?:\/\//, '').replace(/\/$/, '');
}

interface MessageTextProps {
  content: string;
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
  /** Color #hashtags. */
  hashtags?: boolean;
}

/**
 * Renders message text with safe links, media and @mentions. Never injects HTML. Media is shown
 * from memory (blob:) and pictures open in the in-app viewer, so original addresses stay hidden.
 */
export function MessageText({ content, className, previews = true, imageUrls, videoUrls, posters, renderQuote, hashtags = false }: MessageTextProps) {
  const viewer = useMediaViewer();
  const parts = useMemo(() => tokenize(content, imageUrls, videoUrls), [content, imageUrls, videoUrls]);
  const quotes = renderQuote ? parts.filter((part): part is Extract<Part, { type: 'quote' }> => part.type === 'quote').slice(0, 2) : [];

  const withMedia = (kind: MediaKind, limit: number) =>
    previews ? parts.filter((part): part is UrlPart & { safe: string } => part.type === 'url' && part.media === kind && !!part.safe).slice(0, limit) : [];
  const images = withMedia('image', 4);
  const videos = withMedia('video', 2);
  const audios = withMedia('audio', 2);
  const files = withMedia('file', 3);
  const shown = new Set<Part>([...images, ...videos, ...audios, ...files]);

  /** Pictures and videos of this message, in order, for the viewer. */
  const gallery: ViewerItem[] = [...images.map((part) => ({ kind: 'image' as const, src: part.safe })), ...videos.map((part) => ({ kind: 'video' as const, src: part.safe }))];
  const openAt = (src: string) => viewer.open(gallery, Math.max(0, gallery.findIndex((item) => item.src === src)));

  const onlyMedia =
    shown.size > 0 &&
    parts.every((part) => shown.has(part) || (part.type === 'text' && !part.value.trim()) || (part.type === 'quote' && !!renderQuote));
  // One card for the first web link (not media), like other messengers.
  const linkCard = previews ? parts.find((part): part is UrlPart => part.type === 'url' && !part.media && !!part.safe)?.safe : undefined;

  const nodes: ReactNode[] = parts.map((part, index) => {
    if (part.type === 'text') return part.value;
    if (part.type === 'hashtag') {
      return hashtags ? (
        <span key={index} className="font-medium text-amber-700 dark:text-amber-400">
          {part.value}
        </span>
      ) : (
        part.value
      );
    }
    if (part.type === 'quote') {
      // Shown as a card below; otherwise a plain link to the post.
      if (renderQuote) return null;
      return (
        <Link key={index} to={`/${part.quote.reference}`} className="font-medium underline decoration-1 underline-offset-2 hover:opacity-80">
          {`${part.quote.reference.slice(0, 12)}…`}
        </Link>
      );
    }
    if (part.type === 'mention') {
      return (
        <Link
          key={index}
          to={`/${nip19.npubEncode(part.pubkey)}`}
          className="font-semibold underline decoration-1 underline-offset-2 hover:opacity-80"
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
          className="inline-flex items-center gap-1 rounded font-medium underline decoration-1 underline-offset-2 hover:opacity-80 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        >
          {kind === 'image' ? <ImageIcon className="size-4" /> : <PlayCircle className="size-4" />}
          {kind === 'image' ? 'Photo' : 'Video'}
        </button>
      );
    }
    return (
      <a
        key={index}
        href={part.safe}
        target="_blank"
        rel="noopener noreferrer nofollow"
        className="font-medium underline decoration-1 underline-offset-2 [overflow-wrap:anywhere] hover:opacity-80"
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
        <div className={cn('grid gap-1 overflow-hidden rounded-xl', !onlyMedia && 'mt-1.5', images.length > 1 && 'grid-cols-2')}>
          {images.map((image, index) => (
            <button
              key={`${image.safe}-${index}`}
              type="button"
              onClick={() => openAt(image.safe)}
              aria-label={images.length > 1 ? `Open photo ${index + 1} of ${images.length}` : 'Open photo'}
              className={cn(
                'group relative block overflow-hidden bg-black/5 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none dark:bg-white/5',
                images.length > 1 ? 'aspect-square' : 'min-h-40',
                images.length === 3 && index === 0 && 'row-span-2 aspect-auto',
              )}
            >
              <BlobImage
                src={image.safe}
                className="size-full"
                imgClassName={cn(
                  'w-full object-cover transition-transform duration-300 group-hover:scale-[1.02] motion-reduce:transition-none motion-reduce:group-hover:scale-100',
                  images.length > 1 ? 'h-full' : 'max-h-[28rem]',
                )}
              />
            </button>
          ))}
        </div>
      )}
      {videos.map((video) => (
        <BlobVideo key={video.safe} src={video.safe} poster={posters?.get(video.safe)} onExpand={() => openAt(video.safe)} className="mt-1.5" />
      ))}
      {(audios.length > 0 || files.length > 0) && (
        <div className="mt-1.5 flex flex-col gap-1.5">
          {audios.map((audio) => (
            <BlobAudio key={audio.safe} src={audio.safe} />
          ))}
          {files.map((file) => (
            <RemoteFileCard key={file.safe} src={file.safe} />
          ))}
        </div>
      )}
      {linkCard && <LinkPreviewCard url={linkCard} />}
      {quotes.map((part, index) => (
        <div key={index} className="mt-2">
          {renderQuote?.(part.quote)}
        </div>
      ))}
    </div>
  );
}
