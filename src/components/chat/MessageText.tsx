import { nip19 } from 'nostr-tools';
import { type ReactNode, useMemo } from 'react';
import { Link } from 'react-router-dom';

import { LinkPreviewCard } from '@/components/chat/LinkPreviewCard';
import { AuthorName } from '@/components/chat/UserAvatar';
import { sanitizeUrl } from '@/lib/sanitize';
import { cn } from '@/lib/utils';

/** A `nostr:note1…` / `nostr:nevent1…` reference in a post, shown as a quote card. */
export interface QuoteRef {
  /** The bech32 identifier (without `nostr:`). */
  reference: string;
  id: string;
  relays: string[];
}

type Part =
  | { type: 'text'; value: string }
  | { type: 'url'; value: string; safe?: string; image: boolean }
  | { type: 'mention'; value: string; pubkey: string }
  | { type: 'quote'; value: string; quote: QuoteRef }
  | { type: 'hashtag'; value: string };

const TOKEN = /(https?:\/\/[^\s<>"']+|nostr:(?:npub1|nprofile1|note1|nevent1)[0-9a-z]+|#[\p{L}\p{N}_]{1,64})/giu;
const IMAGE_URL = /\.(?:png|jpe?g|gif|webp|avif)(?:[?#]\S*)?$/i;
const TRAILING_PUNCTUATION = /[.,!?;:)\]}'"]+$/;

function tokenize(content: string, imageUrls?: ReadonlySet<string>): Part[] {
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
      parts.push({ type: 'url', value: token, safe, image: !!safe && (IMAGE_URL.test(token) || !!imageUrls?.has(token)) });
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
  /** Show inline previews for image links and a card for the first web link. */
  previews?: boolean;
  /** Links known to be images (from a post's imeta tags), for image URLs without an extension. */
  imageUrls?: ReadonlySet<string>;
  /** Draw quoted posts (nostr:note / nevent) under the text; without it they show as links. */
  renderQuote?: (quote: QuoteRef) => ReactNode;
  /** Color #hashtags. */
  hashtags?: boolean;
}

/** Renders message text with safe links, inline images and @mentions. Never injects HTML. */
export function MessageText({ content, className, previews = true, imageUrls, renderQuote, hashtags = false }: MessageTextProps) {
  const parts = useMemo(() => tokenize(content, imageUrls), [content, imageUrls]);
  const quotes = renderQuote ? parts.filter((part): part is Extract<Part, { type: 'quote' }> => part.type === 'quote').slice(0, 2) : [];
  const images = previews
    ? parts.filter((part): part is Extract<Part, { type: 'url' }> => part.type === 'url' && part.image).slice(0, 4)
    : [];
  const onlyImages =
    images.length > 0 &&
    parts.every((part) => (part.type === 'url' && part.image) || (part.type === 'text' && !part.value.trim()) || (part.type === 'quote' && !!renderQuote));
  // One card for the first web link (not an image), like other messengers.
  const linkCard = previews
    ? parts.find((part): part is Extract<Part, { type: 'url' }> => part.type === 'url' && !part.image && !!part.safe)?.safe
    : undefined;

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
      {!onlyImages && (
        <p dir="auto" className="whitespace-pre-wrap break-words [overflow-wrap:anywhere]">
          {nodes}
        </p>
      )}
      {images.length > 0 && (
        <div className={cn('grid gap-1', !onlyImages && 'mt-1.5', images.length > 1 && 'grid-cols-2')}>
          {images.map((image, index) => (
            <a key={index} href={image.safe} target="_blank" rel="noopener noreferrer nofollow" className="block overflow-hidden rounded-lg">
              <img
                src={image.safe}
                alt=""
                loading="lazy"
                className="max-h-80 w-full bg-black/5 object-cover transition-transform hover:scale-[1.02] motion-reduce:hover:scale-100"
              />
            </a>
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
