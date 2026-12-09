import { nip19 } from 'nostr-tools';

import type { MediaKind } from '@/lib/media/blobs';
import { sanitizeUrl } from '@/lib/sanitize';

/** A `nostr:note1…` / `nostr:nevent1…` reference in a post, shown as a quote card. */
export interface QuoteRef {
  /** The bech32 identifier (without `nostr:`). */
  reference: string;
  id: string;
  relays: string[];
}

export type UrlPart = { type: 'url'; value: string; safe?: string; media?: MediaKind };

export type Part =
  | { type: 'text'; value: string }
  | UrlPart
  | { type: 'mention'; value: string; pubkey: string }
  | { type: 'quote'; value: string; quote: QuoteRef }
  | { type: 'article'; value: string; reference: string }
  /** Something for sale (NIP-99, kind 30402). */
  | { type: 'listing'; value: string; reference: string }
  | { type: 'hashtag'; value: string };

const TOKEN = /(https?:\/\/[^\s<>"']+|nostr:(?:npub1|nprofile1|note1|nevent1|naddr1)[0-9a-z]+|#[\p{L}\p{N}_]{1,64})/giu;
const IMAGE_URL = /\.(?:png|jpe?g|gif|webp|avif|svg)(?:[?#]\S*)?$/i;
const VIDEO_URL = /\.(?:mp4|webm|mov|m4v)(?:[?#]\S*)?$/i;
const AUDIO_URL = /\.(?:mp3|m4a|ogg|oga|opus|wav|flac|aac)(?:[?#]\S*)?$/i;
const FILE_URL = /\.(?:pdf|zip|rar|7z|gz|tar|docx?|xlsx?|pptx?|odt|ods|txt|csv|epub)(?:[?#]\S*)?$/i;
const TRAILING_PUNCTUATION = /[.,!?;:)\]}'"]+$/;

export function mediaOf(url: string, imageUrls?: ReadonlySet<string>, videoUrls?: ReadonlySet<string>): MediaKind | undefined {
  if (IMAGE_URL.test(url) || imageUrls?.has(url)) return 'image';
  if (VIDEO_URL.test(url) || videoUrls?.has(url)) return 'video';
  if (AUDIO_URL.test(url)) return 'audio';
  if (FILE_URL.test(url)) return 'file';
  return undefined;
}

export function tokenize(content: string, imageUrls?: ReadonlySet<string>, videoUrls?: ReadonlySet<string>): Part[] {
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
        else if (decoded.type === 'naddr' && decoded.data.kind === 30023) parts.push({ type: 'article', value: token, reference: token.slice(6) });
        else if (decoded.type === 'naddr' && decoded.data.kind === 30402) parts.push({ type: 'listing', value: token, reference: token.slice(6) });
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

/** Whether a message shows media, and whether it is nothing but media (for the bubble's layout). */
export function mediaLayoutOf(content: string, imageUrls?: ReadonlySet<string>, videoUrls?: ReadonlySet<string>): { hasMedia: boolean; onlyMedia: boolean } {
  const parts = tokenize(content, imageUrls, videoUrls);
  const hasMedia = parts.some((part) => part.type === 'url' && !!part.media && !!part.safe);
  const onlyMedia = hasMedia && parts.every((part) => (part.type === 'url' && !!part.media && !!part.safe) || (part.type === 'text' && !part.value.trim()));
  return { hasMedia, onlyMedia };
}

/** Keep a whole code span literal, even when it contains a URL or hashtag that would split it. */
export function tokenizeEmojiMessage(content: string, imageUrls?: ReadonlySet<string>, videoUrls?: ReadonlySet<string>): (Part | { type: 'code'; value: string })[] {
  if (!content.includes('`') && !content.includes('~~~')) return tokenize(content, imageUrls, videoUrls);
  const parts: (Part | { type: 'code'; value: string })[] = [];
  let offset = 0;
  let open: RegExpExecArray | undefined;
  for (const marker of content.matchAll(/`+|~{3,}/g)) {
    if (!open) { open = marker; continue; }
    const fence = open[0];
    if (marker[0] !== fence && !(fence.length >= 3 && marker[0][0] === fence[0] && marker[0].length >= fence.length)) continue;
    const end = marker.index + marker[0].length;
    parts.push(...tokenize(content.slice(offset, open.index), imageUrls, videoUrls), { type: 'code', value: content.slice(open.index, end) });
    offset = end;
    open = undefined;
  }
  if (open && open[0].length >= 3) {
    parts.push(...tokenize(content.slice(offset, open.index), imageUrls, videoUrls), { type: 'code', value: content.slice(open.index) });
  } else {
    parts.push(...tokenize(content.slice(offset), imageUrls, videoUrls));
  }
  return parts;
}
