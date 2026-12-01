import { sanitizeUrl } from '@/lib/sanitize';

export type CustomEmoji = { shortcode: string; url: string; address?: string };
type Tags = readonly (readonly string[])[];
const shortcodeToken = /:([A-Za-z0-9_-]+)(?=:)/g;

export function parseEmojiPackAddress(address: string | undefined) {
  const match = typeof address === 'string' && address.match(/^30030:([0-9a-f]{64}):([^\r\n]*)$/u);
  if (!match || match[0] !== address) return undefined;
  return { address, pubkey: match[1], identifier: match[2] };
}

function validatedEmoji(shortcode: string, value: string, address?: string): CustomEmoji | undefined {
  if (typeof shortcode !== 'string' || !shortcode || /[^A-Za-z0-9_-]/.test(shortcode)) return;
  const url = sanitizeUrl(value);
  if (!url) return;
  const { username, password } = new URL(url);
  if (username || password) return;
  return parseEmojiPackAddress(address) ? { shortcode, url, address } : { shortcode, url };
}

function* emojiDefinitions(tags: Tags) {
  for (const tag of tags) {
    if (!Array.isArray(tag) || tag[0] !== 'emoji') continue;
    const [, shortcode, url, address] = tag;
    const emoji = validatedEmoji(shortcode, url, address);
    if (emoji) yield emoji;
  }
}

/** The first usable definition of an exact, case-sensitive shortcode wins. */
export function readCustomEmoji(tags: Tags): CustomEmoji[] {
  const definitions = new Map<string, CustomEmoji>();
  for (const emoji of emojiDefinitions(tags)) {
    if (!definitions.has(emoji.shortcode)) definitions.set(emoji.shortcode, emoji);
  }
  return [...definitions.values()];
}

/** Preserve pack collisions for the picker, reserving every real shortcode before assigning aliases. */
export function buildCustomEmojiPalette(groups: { address?: string; tags: Tags }[]): CustomEmoji[] {
  const sources = groups.map(({ address, tags }) => ({ address, emojis: [...emojiDefinitions(tags)] }));
  const reserved = new Set(sources.flatMap(group => group.emojis.map(emoji => emoji.shortcode)));
  const seen = new Map<string, Set<string>>();
  const nextSuffix = new Map<string, number>();
  const palette: CustomEmoji[] = [];
  for (const { address, emojis } of sources) {
    const identifier = parseEmojiPackAddress(address)?.identifier;
    const prefix = identifier?.replace(/[^A-Za-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48) || 'pack';
    for (const emoji of emojis) {
      let urls = seen.get(emoji.shortcode);
      if (!urls) {
        urls = new Set();
        seen.set(emoji.shortcode, urls);
      }
      if (urls.has(emoji.url)) continue;
      let shortcode = emoji.shortcode;
      if (urls.size) {
        const base = `${prefix}-${shortcode}`;
        shortcode = base;
        let suffix = nextSuffix.get(base) ?? 2;
        while (reserved.has(shortcode)) shortcode = `${base}-${suffix++}`;
        nextSuffix.set(base, suffix);
        reserved.add(shortcode);
      }
      urls.add(emoji.url);
      palette.push({ ...emoji, shortcode, address: emoji.address ?? address });
    }
  }
  return palette;
}

// Look ahead for the closing colon so an unknown token cannot swallow a known one.
export function* customEmojiMatches(text: string, definitions: ReadonlyMap<string, CustomEmoji>) {
  let end = 0;
  for (const match of text.matchAll(shortcodeToken)) {
    const emoji = definitions.get(match[1]);
    if (!emoji || match.index < end) continue;
    end = match.index + match[0].length + 1;
    yield { emoji, start: match.index, end };
  }
}

export function customEmojiTextParts(text: string, tags: Tags): (string | CustomEmoji)[] {
  if (!tags.length || !text.includes(':')) return [text];
  const definitions = new Map(readCustomEmoji(tags).map(emoji => [emoji.shortcode, emoji]));
  const parts: (string | CustomEmoji)[] = [];
  let offset = 0;
  for (const { emoji, start, end } of customEmojiMatches(text, definitions)) {
    if (offset < start) parts.push(text.slice(offset, start));
    parts.push(emoji);
    offset = end;
  }
  if (offset < text.length) parts.push(text.slice(offset));
  return parts;
}

export function emojiTagsForText(text: string, emojis: readonly CustomEmoji[]): string[][] {
  if (!text.includes(':') || !emojis.length) return [];
  const wanted = new Set(Array.from(text.matchAll(shortcodeToken), match => match[1]));
  const definitions = new Map<string, CustomEmoji>();
  for (const { shortcode, url, address } of emojis) {
    if (!wanted.has(shortcode)) continue;
    const emoji = validatedEmoji(shortcode, url, address);
    if (emoji) {
      definitions.set(shortcode, emoji);
      wanted.delete(shortcode);
      if (!wanted.size) break;
    }
  }
  const tags: string[][] = [];
  const emitted = new Set<string>();
  for (const { emoji } of customEmojiMatches(text, definitions)) {
    if (emitted.has(emoji.shortcode)) continue;
    emitted.add(emoji.shortcode);
    const tag = ['emoji', emoji.shortcode, emoji.url];
    if (emoji.address) tag.push(emoji.address);
    tags.push(tag);
  }
  return tags;
}
