import type { NostrEvent, NostrFilter } from '@nostrify/nostrify';
import { validateEvent, verifyEvent } from 'nostr-tools/pure';

import type { Rumor } from '@/lib/dm/types';
import { t } from '@/lib/i18n';
import { sanitizeUrl } from '@/lib/sanitize';

/** Draft NIP-79 wire format and the extensions documented in docs/stories-nip.md. */
export const STORY = 19;
export const STORY_SEQUENCE = 34237;
export const STORY_HIGHLIGHT = 30079;
export const STORY_RECEIPT = 15750;
export const STORY_LIFETIME = 86_400;
export const STORY_TEXT_LIMIT = 2000;
export const STORY_MEDIA_LIMIT = 24 * 1024 * 1024;
export const STORY_HOURS = [1, 6, 12, 24] as const;
const HEX = /^[a-f0-9]{64}$/;
const MAX_REFS = 256;
const MAX_SNAPSHOT = 32_768;
type StoryScope = 'public' | 'private' | 'highlight';
type Template = Pick<NostrEvent, 'kind' | 'tags' | 'content' | 'created_at'>;

export type StoryFilter = 'original' | 'warm' | 'mono';
export interface StoryDraft {
  text: string;
  file?: File;
  background?: string;
  filter?: StoryFilter;
  hours?: number;
  /** Absent for public stories. An explicitly empty private audience is invalid. */
  recipients?: string[];
}
export interface StorySlide {
  id: string;
  pubkey: string;
  createdAt: number;
  expiresAt: number;
  text: string;
  caption: string;
  media?: { url: string; type: 'image' | 'video'; mime: string; key?: string; nonce?: string };
  background?: string;
  alt?: string;
  filter?: StoryFilter;
  warning?: string;
  private: boolean;
  /** Available only for signed public slides, for author-pinned highlights. */
  event?: NostrEvent;
}
export function storyFilterStyle(filter?: StoryFilter): string | undefined {
  if (filter === 'mono') return 'grayscale(1)';
  if (filter === 'warm') return 'sepia(0.26) saturate(1.18)';
}

export function storyMediaType(mime: string) {
  if (/^image\/(?:jpeg|png|gif|webp|avif)$/i.test(mime)) return 'image';
  if (/^video\/(?:mp4|webm|ogg|quicktime|x-m4v)$/i.test(mime)) return 'video';
}
function storyUrl(value?: string) {
  if (!value || value.length > 4096) return;
  const safe = sanitizeUrl(value);
  if (safe) {
    const url = new URL(safe);
    if (!url.username && !url.password) return url.href;
  }
}
const tagValue = (event: Rumor, name: string) => event.tags.find(tag => tag[0] === name)?.[1];
const color = (value?: string) => value && /^#(?:[a-f\d]{3}|[a-f\d]{6})$/i.test(value) ? value : undefined;

function expiration(event: Rumor) {
  const tags = event.tags.filter(([key]) => key === 'expiration');
  const value = tags[0]?.[1];
  if (tags.length !== 1 || !value || !/^\d{1,12}$/.test(value)) return;
  const seconds = Number(value);
  if (event.created_at >= 0 && Number.isSafeInteger(event.created_at) &&
      seconds > event.created_at && seconds - event.created_at <= STORY_LIFETIME) return seconds;
}

export function validateStoryDraft(draft: StoryDraft) {
  if (draft.text.length > STORY_TEXT_LIMIT || (!draft.file && !draft.text.trim())) throw new Error(t('Add a photo, video or text.'));
  if (draft.file && (!storyMediaType(draft.file.type) || !draft.file.size || draft.file.size > STORY_MEDIA_LIMIT))
    throw new Error(t('Choose a photo or a supported video file'));
  if (draft.hours !== undefined && !STORY_HOURS.some(hours => hours === draft.hours)) throw new Error(t('Choose a valid story lifetime.'));
  if (draft.recipients !== undefined && (!draft.recipients.length || draft.recipients.some(key => !HEX.test(key))))
    throw new Error(t('Choose your close friends.'));
}

/** The Blossom descriptor supplies file metadata. Use the original MIME for encrypted uploads. */
export function storyTemplate(draft: StoryDraft, now: number, upload: string[][] = [],
  encryption?: { key: string; nonce: string }): Template {
  validateStoryDraft(draft);
  const text = draft.text.trim();
  const tags: string[][] = [['d', crypto.randomUUID()], ['expiration', String(now + (draft.hours ?? 24) * 3600)]];
  if (draft.recipients) tags.push(['friends-only', '']);
  if (draft.file) {
    if (!!draft.recipients !== !!encryption) throw new Error(t('Invalid file details.'));
    const field = (key: string) => upload.find(([name]) => name === key)?.[1];
    const url = storyUrl(field('url'));
    if (!url) throw new Error(t('Invalid file link.'));
    const imeta = ['imeta', 'url ' + url, 'm ' + draft.file.type.toLowerCase()];
    const hash = field('x'), dim = field('dim');
    if (hash && HEX.test(hash)) imeta.push('x ' + hash);
    if (dim && /^\d{1,5}x\d{1,5}$/.test(dim)) imeta.push('dim ' + dim);
    tags.push(imeta);
    if (encryption) tags.push(['encryption-algorithm', 'aes-gcm'], ['decryption-key', encryption.key], ['decryption-nonce', encryption.nonce]);
    if (draft.filter && storyFilterStyle(draft.filter)) tags.push(['filter', draft.filter]);
  } else {
    tags.push(['text', text]);
    const bg = color(draft.background);
    if (bg) tags.push(['bg', bg]);
  }
  tags.push(['alt', draft.file ? (storyMediaType(draft.file.type) === 'image' ? 'Photo story' : 'Video story') : 'Text story']);
  return { kind: STORY, content: text, tags, created_at: now };
}

/** Public inputs must already be signature-verified by the relay adapter. Private inputs must come from a verified seal. */
export function parseStory(event: Rumor | NostrEvent, now = Math.floor(Date.now() / 1000), scope: StoryScope = 'public'): StorySlide | undefined {
  if (event.kind !== STORY || !HEX.test(event.id) || !HEX.test(event.pubkey) || event.created_at > now) return;
  const expiresAt = expiration(event);
  if (!expiresAt || (scope !== 'highlight' && expiresAt <= now)) return;
  const restricted = event.tags.some(tag => tag[0] === 'friends-only');
  const isPrivate = scope === 'private';
  if (restricted !== isPrivate) return;
  const hasCrypto = event.tags.some(tag => ['decryption-key', 'decryption-nonce', 'encryption-algorithm'].includes(tag[0]));
  if (!isPrivate && hasCrypto) return;
  const imeta = event.tags.find(tag => tag[0] === 'imeta');
  const field = (name: string) => imeta?.slice(1).find(entry => entry.startsWith(name + ' '))?.slice(name.length + 1);
  let media: StorySlide['media'];
  if (imeta) {
    const mime = field('m')?.toLowerCase() ?? '';
    const type = storyMediaType(mime);
    const url = storyUrl(field('url'));
    if (!url || !type) return;
    media = { url, type, mime };
    if (isPrivate) {
      const key = tagValue(event, 'decryption-key'), nonce = tagValue(event, 'decryption-nonce');
      if (tagValue(event, 'encryption-algorithm') !== 'aes-gcm' || !key || !HEX.test(key) || !nonce || !/^[a-f0-9]{24}$/.test(nonce)) return;
      media = { ...media, key, nonce };
    }
  }
  const text = tagValue(event, 'text')?.trim() ?? '';
  if (!media && !text) return;
  const warning = event.tags.find(tag => tag[0] === 'content-warning');
  const filter = tagValue(event, 'filter');
  return {
    id: event.id, pubkey: event.pubkey, createdAt: event.created_at, expiresAt, private: isPrivate,
    text: text.slice(0, STORY_TEXT_LIMIT), caption: event.content.slice(0, STORY_TEXT_LIMIT),
    media, filter: filter === 'warm' || filter === 'mono' ? filter : undefined, background: color(tagValue(event, 'bg')),
    alt: (field('alt') ?? tagValue(event, 'alt'))?.slice(0, 300), warning: warning ? (warning[1] ?? '').slice(0, 300) : undefined,
    event: !isPrivate && 'sig' in event ? event : undefined,
  };
}

/** Keep the NIP-01 winner per author and identifier, including empty replacements. */
export function latestCoordinates(events: NostrEvent[], kind: number) {
  const latest = new Map<string, NostrEvent>();
  for (const event of events) {
    const d = tagValue(event, 'd');
    if (event.kind !== kind || d === undefined || d.length > 256) continue;
    const key = event.pubkey + ':' + d;
    const prior = latest.get(key);
    if (!prior || event.created_at > prior.created_at || (event.created_at === prior.created_at && event.id < prior.id)) latest.set(key, event);
  }
  return [...latest.values()].sort((a, b) => b.created_at - a.created_at || a.id.localeCompare(b.id));
}

export function storyFilters(pubkeys: string[], since: number): NostrFilter[] {
  const authors = [...new Set(pubkeys.filter(key => HEX.test(key)))].sort();
  const filters: NostrFilter[] = [];
  for (let i = 0; i < authors.length; i += 128) {
    filters.push({ kinds: [STORY, STORY_SEQUENCE], authors: authors.slice(i, i + 128), since, limit: 512 });
  }
  return filters;
}

/** Manifests order their author's slides. A missing, stale or concurrent manifest never hides a surviving slide. */
export function orderStorySlides(slides: StorySlide[], events: NostrEvent[], now: number): StorySlide[] {
  const byId = new Map(slides.map(slide => [slide.id, slide]));
  const manifestFor = new Map<string, StorySlide[]>();
  for (const event of latestCoordinates(events, STORY_SEQUENCE)) {
    if (event.created_at > now || (expiration(event) ?? 0) <= now) continue;
    const group: StorySlide[] = [];
    const refs = event.tags.filter(tag => tag[0] === 'e').slice(0, MAX_REFS);
    if (refs.every(tag => /^\d{1,4}$/.test(tag[3]))) refs.sort((a, b) => Number(a[3]) - Number(b[3]));
    for (const [, id] of refs) {
      const slide = byId.get(id);
      if (!slide || slide.private || slide.pubkey !== event.pubkey || manifestFor.has(id)) continue;
      manifestFor.set(id, group);
      group.push(slide);
    }
  }
  const ordered: StorySlide[] = [];
  const emitted = new Set<StorySlide[]>();
  for (const slide of [...byId.values()].sort((a, b) => a.pubkey.localeCompare(b.pubkey) || a.createdAt - b.createdAt || a.id.localeCompare(b.id))) {
    const group = manifestFor.get(slide.id);
    if (!group) ordered.push(slide);
    else if (!emitted.has(group)) { emitted.add(group); ordered.push(...group); }
  }
  return ordered;
}

export function highlightTemplate(slide: StorySlide, remove: boolean, now: number): Template {
  if (slide.private || !slide.event) throw new Error(t('Only a public story can be highlighted.'));
  const tags = [['d', 'story-' + slide.id], ['alt', 'Story highlight']];
  if (!remove) tags.push(['e', slide.id], ['story', JSON.stringify(slide.event)]);
  return { kind: STORY_HIGHLIGHT, content: '', created_at: now, tags };
}

export const highlightCoordinate = (event: NostrEvent) => STORY_HIGHLIGHT + ':' + event.pubkey + ':' + tagValue(event, 'd');

/** A NIP-09 coordinate deletion covers this author's revisions through its timestamp. */
export function undeletedHighlights(collections: NostrEvent[], deletions: NostrEvent[]) {
  const deletedThrough = new Map<string, number>();
  for (const event of deletions) {
    if (event.kind !== 5) continue;
    const prefix = STORY_HIGHLIGHT + ':' + event.pubkey + ':';
    for (const [tag, coordinate] of event.tags) if (tag === 'a' && coordinate?.startsWith(prefix)) {
      deletedThrough.set(coordinate, Math.max(deletedThrough.get(coordinate) ?? -1, event.created_at));
    }
  }
  return collections.filter(event => event.created_at > (deletedThrough.get(highlightCoordinate(event)) ?? -1));
}

/** A highlight may outlive the original relay copy. Both signatures must belong to the same author. */
export function highlightSlides(events: NostrEvent[], originals: NostrEvent[], owner: string, now: number) {
  const originalsById = new Map(originals.filter(event => event.pubkey === owner).map(event => [event.id, event]));
  const slides = new Map<string, StorySlide>();
  for (const collection of latestCoordinates(events.filter(event => event.pubkey === owner), STORY_HIGHLIGHT)) {
    const refs = new Set(collection.tags.filter(tag => tag[0] === 'e' && HEX.test(tag[1])).slice(0, MAX_REFS).map(tag => tag[1]));
    const snapshots = new Map<string, NostrEvent>();
    for (const [, value] of collection.tags.filter(tag => tag[0] === 'story').slice(0, MAX_REFS)) {
      if (!value || value.length > MAX_SNAPSHOT) continue;
      try {
        const candidate: unknown = JSON.parse(value);
        if (validateEvent(candidate) && 'sig' in candidate && typeof candidate.sig === 'string' && candidate.pubkey === owner &&
          'id' in candidate && typeof candidate.id === 'string' && refs.has(candidate.id) && !originalsById.has(candidate.id)) {
          const signed = candidate as NostrEvent;
          if (verifyEvent(signed)) snapshots.set(signed.id, signed);
        }
      } catch { /* Ignore an invalid embedded slide without discarding other highlights. */ }
    }
    for (const id of refs) {
      const event = originalsById.get(id) ?? snapshots.get(id);
      const slide = event && parseStory(event, now, 'highlight');
      if (slide) slides.set(id, slide);
    }
  }
  return [...slides.values()];
}
