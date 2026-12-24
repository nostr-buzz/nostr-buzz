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

/** Telegram-style text styles a chat message can carry (see `tokenizeFormatted`). */
export type Mark = 'bold' | 'italic' | 'strike' | 'spoiler';
type Marked = { marks?: readonly Mark[] };

export type UrlPart = { type: 'url'; value: string; safe?: string; media?: MediaKind } & Marked;

export type Part =
  | ({ type: 'text'; value: string } & Marked)
  | UrlPart
  | ({ type: 'mention'; value: string; pubkey: string } & Marked)
  | ({ type: 'quote'; value: string; quote: QuoteRef } & Marked)
  | ({ type: 'article'; value: string; reference: string } & Marked)
  /** Something for sale (NIP-99, kind 30402). */
  | ({ type: 'listing'; value: string; reference: string } & Marked)
  | ({ type: 'hashtag'; value: string } & Marked);

/**
 * A code span. From `tokenizeEmojiMessage` its value is the raw text with its backticks; from
 * `tokenizeFormatted` it is the code alone, and `block` tells a fenced block from an inline span.
 */
export type CodePart = { type: 'code'; value: string; block?: boolean };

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
export function tokenizeEmojiMessage(content: string, imageUrls?: ReadonlySet<string>, videoUrls?: ReadonlySet<string>): (Part | CodePart)[] {
  if (!content.includes('`') && !content.includes('~~~')) return tokenize(content, imageUrls, videoUrls);
  const parts: (Part | CodePart)[] = [];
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

const MARKS: Readonly<Record<string, Mark>> = { '**': 'bold', '__': 'italic', '~~': 'strike', '||': 'spoiler' };
const MARK_ORDER: readonly Mark[] = ['bold', 'italic', 'strike', 'spoiler'];
const MARKER = /\*\*|__|~~|\|\|/g;
const ANY_MARKER = /\*\*|__|~~|\|\||`/;
const TRAILING_MARKER = /(?:\*\*|__|~~|\|\|)$/;
/** A custom emoji shortcode, whose underscores are part of its name. */
const SHORTCODE = /:[A-Za-z0-9_-]+:/g;
/** Stands for a link, mention or code span while the text around it is searched for markers. */
const ATOM = '\uFFFC';

/** The code inside a span found by `tokenizeEmojiMessage`, or nothing when it is not a closed, non-empty span. */
function codeInside(raw: string): { value: string; block: boolean } | undefined {
  const fence = /^(?:`+|~{3,})/.exec(raw)?.[0];
  if (!fence) return undefined;
  const closing = (fence[0] === '`' ? /`+$/ : /~+$/).exec(raw.slice(fence.length))?.[0];
  if (!closing || closing.length < fence.length) return undefined;
  const block = fence.length >= 3;
  let value = raw.slice(fence.length, raw.length - closing.length);
  // A block may name its language on the first line, and sits on its own lines.
  if (block) value = value.replace(/^[A-Za-z0-9+#.-]{0,20}\n/, '').replace(/\n$/, '');
  return value.trim() ? { value, block } : undefined;
}

/**
 * Chat messages only: the parts of a message with Telegram's formatting read out of the text.
 * `**bold**`, `__italic__`, `~~strike~~` and `||spoiler||` become `marks` on the parts between
 * them (links and mentions included) and the markers leave the text; `` `code` `` and fenced
 * blocks become code parts holding the code alone. Nothing is read inside links, nostr:
 * references, emoji shortcodes or code, and a marker without its pair stays as written.
 * Only data comes out of here, never markup: the caller draws it with elements.
 */
export function tokenizeFormatted(content: string, imageUrls?: ReadonlySet<string>, videoUrls?: ReadonlySet<string>): (Part | CodePart)[] {
  const raw = tokenizeEmojiMessage(content, imageUrls, videoUrls);
  if (!ANY_MARKER.test(content)) return raw;

  // Code spans lose their backticks; a link gives back markers it swallowed ("**https://a.b**").
  const parts: (Part | CodePart)[] = [];
  let before = '';
  for (const part of raw) {
    if (part.type === 'code') {
      const code = codeInside(part.value);
      if (code) parts.push({ type: 'code', ...code });
      else parts.push(...tokenize(part.value, imageUrls, videoUrls));
    } else if (part.type === 'url') {
      let url = part.value;
      let tail = '';
      for (let marker = TRAILING_MARKER.exec(url)?.[0]; marker && before.includes(marker); marker = TRAILING_MARKER.exec(url)?.[0]) {
        url = url.slice(0, -marker.length);
        tail = marker + tail;
      }
      if (tail) {
        const safe = sanitizeUrl(url);
        parts.push({ type: 'url', value: url, safe, media: safe ? mediaOf(url, imageUrls, videoUrls) : undefined }, { type: 'text', value: tail });
      } else parts.push(part);
    } else parts.push(part);
    before += part.value;
  }

  // One string to search: the text as written, and one character for everything else.
  const starts: number[] = [];
  const barriers: number[] = [];
  let shadow = '';
  for (const part of parts) {
    starts.push(shadow.length);
    if (part.type === 'code') barriers.push(shadow.length);
    shadow += part.type === 'text' ? part.value : ATOM;
  }
  const shortcodes = Array.from(shadow.matchAll(SHORTCODE), (match) => [match.index, match.index + match[0].length] as const);

  // Pair the markers: one opens before text, its twin closes after text. A pair closing drops
  // unclosed ones inside it, and none reaches across a code span.
  const open: { marker: string; index: number }[] = [];
  const toggles = new Map<number, { mark: Mark; on: boolean }>();
  let barrier = 0;
  for (const match of shadow.matchAll(MARKER)) {
    const marker = match[0];
    const index = match.index;
    while (barrier < barriers.length && barriers[barrier] < index) {
      open.length = 0;
      barrier++;
    }
    if (shortcodes.some(([from, to]) => index > from && index < to)) continue;
    const prev = shadow[index - 1] ?? ' ';
    const next = shadow[index + 2] ?? ' ';
    // Underscores inside a word (snake__case) are not italics.
    const inWord = marker === '__';
    const at = open.findLastIndex((entry) => entry.marker === marker);
    if (at >= 0 && open[at].index + 2 < index && !/\s/.test(prev) && !(inWord && /[\p{L}\p{N}_]/u.test(next))) {
      toggles.set(open[at].index, { mark: MARKS[marker], on: true });
      toggles.set(index, { mark: MARKS[marker], on: false });
      open.length = at;
    } else if (at < 0 && !/\s/.test(next) && !(inWord && /[\p{L}\p{N}_]/u.test(prev))) {
      open.push({ marker, index });
    }
  }
  if (toggles.size === 0 && parts.every((part, index) => part === raw[index]) && parts.length === raw.length) return raw;

  const active = new Set<Mark>();
  const marksNow = (): Marked => (active.size ? { marks: MARK_ORDER.filter((mark) => active.has(mark)) } : {});
  const result: (Part | CodePart)[] = [];
  parts.forEach((part, at) => {
    if (part.type === 'code') result.push(part);
    else if (part.type !== 'text') result.push({ ...part, ...marksNow() });
    else {
      const start = starts[at];
      let from = 0;
      for (let offset = 0; offset < part.value.length; offset++) {
        const toggle = toggles.get(start + offset);
        if (!toggle) continue;
        if (offset > from) result.push({ type: 'text', value: part.value.slice(from, offset), ...marksNow() });
        if (toggle.on) active.add(toggle.mark);
        else active.delete(toggle.mark);
        from = offset + 2;
        offset++;
      }
      if (from < part.value.length) result.push({ type: 'text', value: part.value.slice(from), ...marksNow() });
    }
  });

  // A block of code brings its own line breaks.
  return result.flatMap((part, at): (Part | CodePart)[] => {
    if (part.type !== 'text') return [part];
    let value = part.value;
    const prev = result[at - 1];
    const next = result[at + 1];
    if (prev?.type === 'code' && prev.block) value = value.replace(/^\n/, '');
    if (next?.type === 'code' && next.block) value = value.replace(/\n$/, '');
    return value ? [{ ...part, value }] : [];
  });
}

/**
 * A formatted message as plain words, for one-line previews and notifications: the markers and
 * backticks are gone, and hidden text stays hidden behind dots.
 */
export function stripFormatting(content: string): string {
  if (!ANY_MARKER.test(content)) return content;
  return tokenizeFormatted(content)
    .map((part) => (part.type !== 'code' && part.marks?.includes('spoiler') ? '•'.repeat(Math.min(Math.max(part.value.length, 3), 12)) : part.value))
    .join('');
}
