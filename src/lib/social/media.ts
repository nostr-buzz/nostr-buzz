import type { NostrEvent } from '@nostrify/nostrify';
import { nip19 } from 'nostr-tools';

import { rememberBlurhash } from '@/lib/media/blurhash';
import { formatDim, type MediaSize, parseDim } from '@/lib/media/dimensions';
import { isHls } from '@/lib/media/hls';
import { sanitizeUrl } from '@/lib/sanitize';
import { FILE, parseSharedFile } from '@/lib/social/postKinds';

/** NIP-68 picture post. */
export const PICTURE = 20;
/** NIP-71 video posts: normal and short, and the same as addressable events. */
export const VIDEO = 21;
export const SHORT_VIDEO = 22;
export const VIDEO_ADDRESSABLE = 34235;
export const SHORT_VIDEO_ADDRESSABLE = 34236;
export const VIDEO_KINDS = [VIDEO, SHORT_VIDEO, VIDEO_ADDRESSABLE, SHORT_VIDEO_ADDRESSABLE];

export interface MediaItem {
  url: string;
  mime?: string;
  size?: MediaSize;
  alt?: string;
  /** A video's cover picture. */
  poster?: string;
  /** Seconds, for a video. */
  duration?: number;
}

export interface MediaPost {
  event: NostrEvent;
  title: string;
  description: string;
  items: MediaItem[];
  video: boolean;
  /** A vertical, TikTok-style video. */
  short: boolean;
  /** The `d` of an addressable video. */
  identifier?: string;
  /** NIP-36 reason, if the author marked it sensitive. */
  warning?: string;
}

const IMAGE_TYPES = /^image\/(?:apng|avif|bmp|gif|jpeg|png|webp)$/;
const VIDEO_TYPES = /^(?:video\/(?:mp4|webm|quicktime|ogg|x-m4v|x-matroska)|application\/(?:x-mpegurl|vnd\.apple\.mpegurl))$/i;

function imetaFields(tag: string[]): Map<string, string[]> {
  const fields = new Map<string, string[]>();
  for (const field of tag.slice(1)) {
    const space = field.indexOf(' ');
    if (space < 1) continue;
    const name = field.slice(0, space);
    fields.set(name, [...(fields.get(name) ?? []), field.slice(space + 1).trim()]);
  }
  return fields;
}

function parseItem(tag: string[], video: boolean): MediaItem | undefined {
  const fields = imetaFields(tag);
  const url = sanitizeUrl(fields.get('url')?.[0]);
  if (!url) return;
  const mime = fields.get('m')?.[0]?.toLowerCase();
  if (video ? (mime ? !VIDEO_TYPES.test(mime) : false) : (mime ? !IMAGE_TYPES.test(mime) : false)) return;
  const duration = Number(fields.get('duration')?.[0]);
  const poster = fields.get('image')?.map((value) => sanitizeUrl(value)).find((value): value is string => !!value);
  rememberBlurhash(poster ?? url, fields.get('blurhash')?.[0]);
  return {
    url,
    mime,
    size: parseDim(fields.get('dim')?.[0]),
    alt: fields.get('alt')?.[0]?.slice(0, 2000) || undefined,
    poster,
    duration: Number.isFinite(duration) && duration > 0 ? duration : undefined,
  };
}

/** A picture or video post with at least one playable item, or undefined. */
export function parseMediaPost(event: NostrEvent): MediaPost | undefined {
  const video = VIDEO_KINDS.includes(event.kind);
  if (event.kind !== PICTURE && !video) return;
  const addressable = event.kind === VIDEO_ADDRESSABLE || event.kind === SHORT_VIDEO_ADDRESSABLE;
  const identifier = event.tags.find(([name]) => name === 'd')?.[1];
  if (addressable && identifier === undefined) return;
  let items = event.tags.filter(([name]) => name === 'imeta').flatMap((tag) => parseItem(tag, video) ?? []);
  // A video post may list several sizes of the same video and an audio track: play the first
  // that a browser plays without help, keeping HLS as the fallback.
  if (video) items = [items.find((item) => !isHls(item.url)) ?? items[0]].filter((item): item is MediaItem => !!item);
  else items = items.slice(0, 20);
  if (!items.length) return;
  const warning = event.tags.find(([name]) => name === 'content-warning');
  const size = items[0].size;
  return {
    event,
    title: (event.tags.find(([name]) => name === 'title')?.[1] ?? '').trim().slice(0, 200),
    description: event.content.trim().slice(0, 4000),
    items,
    video,
    short: event.kind === SHORT_VIDEO || event.kind === SHORT_VIDEO_ADDRESSABLE || (!!size && size.height > size.width),
    identifier: addressable ? identifier : undefined,
    warning: warning ? warning[1] || '' : undefined,
  };
}

/**
 * A picture or video post as a note shows it: its title, and its words followed by its photo or
 * video links (spelled as its imeta tags spell them), which the note turns into media.
 */
export function mediaPostText(event: NostrEvent): { title: string; text: string } | undefined {
  const file = parseSharedFile(event);
  if (file) {
    // A shared photo or video reads as a post with that photo or video in it.
    const url = event.tags.find(([name]) => name === 'url')?.[1] ?? '';
    const shown = /^(?:image|video)\//.test(file.mime) && !event.content.includes(url);
    return { title: '', text: [event.content.trim(), shown && url].filter(Boolean).join('\n') };
  }
  const post = parseMediaPost(event);
  if (!post) return;
  const written = event.tags.filter(([name]) => name === 'imeta').flatMap((tag) => imetaFields(tag).get('url')?.[0] ?? []);
  const links = post.items.flatMap((item) => written.find((url) => sanitizeUrl(url) === item.url) ?? [])
    .filter((url) => !event.content.includes(url));
  return {
    title: post.title && !event.content.includes(post.title) ? post.title : '',
    text: [event.content.trim(), ...links].filter(Boolean).join('\n'),
  };
}

/** Where a post opens: its event code, or for an addressable video its address. */
export function mediaRoute(post: MediaPost, relays: string[] = []): string {
  const { event } = post;
  if (post.identifier !== undefined) {
    return '/' + nip19.naddrEncode({ kind: event.kind, pubkey: event.pubkey, identifier: post.identifier, relays: relays.slice(0, 2) });
  }
  return '/' + nip19.neventEncode({ id: event.id, author: event.pubkey, kind: event.kind, relays: relays.slice(0, 2) });
}

export interface UploadedMedia {
  url: string;
  mime: string;
  size?: MediaSize;
  /** The file's sha256, as the upload server named it. */
  hash?: string;
  alt?: string;
  poster?: string;
  duration?: number;
  /** A blurred preview of the photo, or of the video's cover. */
  blurhash?: string;
}

function imeta(item: UploadedMedia): string[] {
  return ['imeta', ...[
    `url ${item.url}`,
    `m ${item.mime}`,
    item.size && `dim ${formatDim(item.size)}`,
    item.hash && `x ${item.hash}`,
    item.blurhash && `blurhash ${item.blurhash}`,
    item.alt && `alt ${item.alt}`,
    item.poster && `image ${item.poster}`,
    item.duration && `duration ${item.duration.toFixed(3)}`,
  ].filter((field): field is string => !!field)];
}

/** Tags of a picture post (kind 20): an imeta per photo, with its type and hash to filter by. */
export function pictureTags(items: UploadedMedia[], title: string): string[][] {
  return [
    ...(title ? [['title', title]] : []),
    ...items.map(imeta),
    ...[...new Set(items.map((item) => item.mime))].map((mime) => ['m', mime]),
    ...items.flatMap((item) => item.hash ? [['x', item.hash]] : []),
  ];
}

/** Tags of a video post (kind 21 or 22). */
export function videoTags(item: UploadedMedia, title: string, at: number): string[][] {
  return [
    ['title', title],
    ['published_at', String(at)],
    imeta(item),
    ...(item.alt ? [['alt', item.alt]] : []),
  ];
}

export interface PostMedia {
  images: ReadonlySet<string>;
  videos: ReadonlySet<string>;
  /** A video's cover picture (imeta `image`). */
  posters: ReadonlyMap<string, string>;
  /** Pixel sizes (imeta `dim`), so photos and videos get their box before they load. */
  sizes: ReadonlyMap<string, MediaSize>;
  /** What photos show (imeta `alt`). */
  alts: ReadonlyMap<string, string>;
}

/** Media links of a post, from its NIP-92 imeta tags (Blossom URLs often have no file extension). */
export function imetaMedia(event: Pick<NostrEvent, 'kind' | 'tags'>): PostMedia {
  const images = new Set<string>();
  const videos = new Set<string>();
  const posters = new Map<string, string>();
  const sizes = new Map<string, MediaSize>();
  const alts = new Map<string, string>();
  // A shared file (NIP-94) says in its own tags what a post says in `imeta`.
  const described = event.kind === FILE ? [['imeta', ...event.tags.map(([name, value]) => `${name} ${value}`)]] : event.tags;
  for (const tag of described) {
    if (tag[0] !== 'imeta') continue;
    const fields = new Map(tag.slice(1).map((field) => [field.slice(0, field.indexOf(' ')), field.slice(field.indexOf(' ') + 1)]));
    const url = fields.get('url');
    const mime = fields.get('m');
    if (!url) continue;
    const size = parseDim(fields.get('dim'));
    if (size) sizes.set(url, size);
    const alt = fields.get('alt')?.trim();
    if (alt) alts.set(url, alt.slice(0, 2000));
    // A video post's media is video even when its type is left out.
    if (mime?.startsWith('video/') || (!mime && VIDEO_KINDS.includes(event.kind))) {
      videos.add(url);
      const poster = sanitizeUrl(fields.get('image'));
      if (poster) posters.set(url, poster);
      rememberBlurhash(poster, fields.get('blurhash'));
    } else if (!mime || mime.startsWith('image/')) {
      images.add(url);
      rememberBlurhash(sanitizeUrl(url), fields.get('blurhash'));
    }
  }
  return { images, videos, posters, sizes, alts };
}
