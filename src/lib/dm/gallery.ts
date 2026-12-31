import { attachmentInfo } from '@/lib/dm/attachment';
import { getTagValue } from '@/lib/dm/conversation';
import { isExpired } from '@/lib/dm/disappearing';
import { DM_KIND, type ChatMessage } from '@/lib/dm/types';
import { isViewOnce } from '@/lib/dm/viewOnce';
import { formatBytes } from '@/lib/format';
import type { MediaKind } from '@/lib/media/blobs';
import { mediaOf, tokenizeEmojiMessage } from '@/lib/messageParts';
import { sanitizeUrl } from '@/lib/sanitize';
import { searchableText } from '@/lib/search';
import { chatReference, type ChatReference } from '@/lib/social/chatReference';

export type GalleryTab = 'media' | 'files' | 'links' | 'posts';
export interface GalleryItem {
  key: string;
  messageId: string;
  createdAt: number;
  kind: MediaKind | 'link' | 'post' | 'article' | 'listing';
  name?: string;
  detail?: string;
  encrypted?: boolean;
  reference?: ChatReference;
  attachmentIndex?: number;
  bytes?: number;
  /** Never contains a ciphertext URL. */
  imageCacheKey?: string;
  videoCacheKey?: string;
  localPreview?: string;
}

function webUrl(value?: string) {
  const safe = sanitizeUrl(value);
  if (!safe) return;
  const url = new URL(safe);
  return !url.username && !url.password ? url : undefined;
}

function label(value?: string) {
  return value?.replace(/[\p{Cc}\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/gu, '').trim().slice(0, 160) || undefined;
}

function filename(url: URL) {
  try {
    const name = decodeURIComponent(url.pathname.split('/').pop() ?? '');
    return /\.[\w-]{1,12}$/u.test(name) ? label(name) : undefined;
  } catch { return undefined; }
}

function mimeType(raw?: string) {
  const mime = raw?.split(';', 1)[0].trim().toLowerCase();
  return mime && /^[\w.+-]{1,32}\/[\w.+-]{1,80}$/.test(mime) ? mime : undefined;
}

function mediaKind(mime: string | undefined): MediaKind {
  if (mime?.startsWith('image/')) return 'image';
  if (mime?.startsWith('video/')) return 'video';
  if (mime?.startsWith('audio/')) return 'audio';
  return 'file';
}

function fileSize(size?: string) {
  const bytes = Number(size);
  return Number.isSafeInteger(bytes) && bytes > 0 ? bytes : undefined;
}

function fileDetails(mime?: string, bytes?: number) {
  return [mime, bytes && formatBytes(bytes)].filter(Boolean).join(' · ');
}

/** Read only display metadata. Key material and ciphertext URLs never become gallery links. */
function attachment(message: ChatMessage): Omit<GalleryItem, 'key'> | undefined {
  const url = webUrl(message.content);
  const local = message.id.startsWith('local-') && message.localPreviewUrl?.startsWith('blob:') ? message.localPreviewUrl : undefined;
  if (!url && !local) return;
  const info = attachmentInfo(message);
  const mime = mimeType(info.mimeType);
  const kind = mediaKind(mime);
  const bytes = fileSize(getTagValue(message, 'size'));
  const encrypted = info.encrypted;
  return {
    messageId: message.id, createdAt: message.created_at, kind, encrypted,
    name: label(getTagValue(message, 'filename') ?? getTagValue(message, 'name')) ?? (!encrypted && url ? filename(url) : undefined),
    bytes, detail: fileDetails(mime, bytes),
    imageCacheKey: kind === 'image' && !encrypted ? url?.href : undefined,
    videoCacheKey: kind === 'video' && !encrypted ? url?.href : undefined,
    localPreview: kind === 'image' || kind === 'video' ? local : undefined,
  };
}

function taggedMedia(tags: string[][]) {
  const result = new Map<string, { url: URL; mime?: string; name?: string; size?: string; poster?: string }>();
  for (const [tag, ...fields] of tags) {
    if (tag !== 'imeta') continue;
    const field = (name: string) => fields.find(value => value.startsWith(name + ' '))?.slice(name.length + 1);
    const url = webUrl(field('url'));
    if (url) result.set(url.href, { url, mime: mimeType(field('m')), name: label(field('name') ?? field('alt')),
      size: field('size'), poster: webUrl(field('image'))?.href });
  }
  return result;
}

/** The conversation model supplies edited, surviving messages oldest first, across all loaded pages. */
export function sharedGallery(messages: readonly ChatMessage[], now = Math.floor(Date.now() / 1000)) {
  const gallery: Record<GalleryTab, GalleryItem[]> = { media: [], files: [], links: [], posts: [] };
  let ordinal = 0;
  function add(item: Omit<GalleryItem, 'key'>) {
    const tab = item.kind === 'image' || item.kind === 'video' ? 'media' : item.kind === 'link' ? 'links'
      : item.kind === 'post' || item.kind === 'article' || item.kind === 'listing' ? 'posts' : 'files';
    gallery[tab].push({ ...item, key: item.messageId + ':' + ordinal++ });
  }
  for (let i = messages.length - 1; i >= 0; i--) {
    const message = messages[i];
    ordinal = 0;
    if (isExpired(message, now)) continue;
    if (isViewOnce(message)) continue;
    if (message.kind === DM_KIND.file) {
      const item = attachment(message);
      if (item) add({ ...item, attachmentIndex: i });
      continue;
    }
    const content = searchableText(message);
    if (content === undefined) continue;
    const source = { messageId: message.id, createdAt: message.created_at };
    const seen = new Set<string>();
    const metadata = taggedMedia(message.tags);
    function addUrl(url: URL, inferred?: MediaKind) {
      if (seen.has(url.href)) return;
      seen.add(url.href);
      const tag = metadata.get(url.href);
      const kind = tag?.mime ? mediaKind(tag.mime) : inferred ?? (tag ? 'file' : 'link');
      if (kind === 'link') {
        add({ ...source, kind, name: url.host, detail: label(url.pathname === '/' ? '' : url.pathname) });
      } else {
        const bytes = fileSize(tag?.size);
        add({ ...source, kind, bytes, name: tag?.name ?? filename(url), detail: fileDetails(tag?.mime, bytes) || url.host,
          imageCacheKey: kind === 'image' ? url.href : kind === 'video' ? tag?.poster : undefined,
          videoCacheKey: kind === 'video' ? url.href : undefined });
      }
    }
    for (const part of tokenizeEmojiMessage(content)) {
      if (part.type !== 'url' && part.type !== 'quote' && part.type !== 'article' && part.type !== 'listing') continue;
      const ref = chatReference(part.value);
      if (ref) {
        if (part.type === 'url' && part.safe) seen.add(part.safe);
        if (!seen.has(ref.uri)) add({ ...source, kind: ref.type, reference: ref });
        seen.add(ref.uri);
      } else if (part.type === 'url' && part.safe) {
        const url = webUrl(part.safe);
        if (url) addUrl(url, part.media);
      }
    }
    for (const tag of metadata.values()) {
      if (seen.has(tag.url.href)) continue;
      addUrl(tag.url, mediaOf(tag.url.href));
    }
  }
  return gallery;
}
