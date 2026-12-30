import type { NostrEvent } from '@nostrify/nostrify';

import { ARTICLE_KIND } from '@/lib/social/articles';
import { itemRoute, parseLibraryItem } from '@/lib/social/library';
import { isPostKind, postRoute, postSubject, postText } from '@/lib/social/notes';
import { threadTitle } from '@/lib/social/postKinds';

/** A post the person keeps in the side menu. */
export interface NavPin { id: string; path: string; label: string; kind: number }
export const MAX_NAV_PINS = 8;
const MAX_LABEL = 40;

export function isNavPin(value: unknown): value is NavPin {
  if (!value || typeof value !== 'object') return false;
  const { id, path, label, kind } = value as Record<string, unknown>;
  // Only links to events of this app: the list also comes from other devices.
  return typeof id === 'string' && /^[0-9a-f]{12}$/.test(id) && typeof path === 'string' && path.length <= 1000 && /^\/(?:nevent|naddr)1[a-z0-9]+$/.test(path)
    && typeof label === 'string' && !!label && label.length <= MAX_LABEL * 4 && Number.isInteger(kind);
}

/** Short, because the saved order of the menu names every page in it. */
export const navPinId = (event: Pick<NostrEvent, 'id'>): string => event.id.slice(0, 12);

/** `author` names a post without any words. */
export function navPin(event: NostrEvent, author: string, path?: string): NavPin {
  const title = event.kind === ARTICLE_KIND ? event.tags.find(([name]) => name === 'title')?.[1] : parseLibraryItem(event)?.title || threadTitle(event) || postSubject(event);
  const words = title || (isPostKind(event.kind) ? postText(event).replace(/(?:nostr:|https?:\/\/)\S+/g, '') : '');
  const text = [...words.replace(/\s+/gu, ' ').trim()];
  const label = text.length > MAX_LABEL ? `${text.slice(0, MAX_LABEL - 1).join('').trimEnd()}…` : text.join('');
  return { id: navPinId(event), path: path && /^\/(?:nevent|naddr)1/.test(path) ? path : parseLibraryItem(event) ? itemRoute(event) : postRoute(event), label: label || [...author].slice(0, MAX_LABEL).join(''), kind: event.kind };
}
