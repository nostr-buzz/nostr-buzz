import type { NostrEvent, NostrFilter } from '@nostrify/nostrify';

import { decodeGeohash } from '@/lib/geohash';
import { normalizeSecureRelayUrl } from '@/lib/sanitize';

/** Where the posts of a feed come from: one relay, one site's people, one app, or one place. */
export type SourceType = 'relay' | 'site' | 'app' | 'place';
export interface Source { type: SourceType; value: string }

const DOMAIN = /^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/;

/** A source as an address names it, or undefined for one that can't be. */
export function readSource(type: string | undefined, raw: string | undefined): Source | undefined {
  const text = raw?.trim() ?? '';
  switch (type) {
    case 'relay': {
      const relay = normalizeSecureRelayUrl(/^wss:\/\//i.test(text) ? text : `wss://${text}`);
      return relay ? { type, value: relay } : undefined;
    }
    case 'site': return DOMAIN.test(text.toLowerCase()) ? { type, value: text.toLowerCase() } : undefined;
    case 'app': return text && text.length <= 80 ? { type, value: text } : undefined;
    case 'place': return decodeGeohash(text.toLowerCase()) ? { type, value: text.toLowerCase() } : undefined;
    default: return undefined;
  }
}

export const relayHost = (relay: string): string => relay.replace(/^wss:\/\//, '').replace(/\/$/, '');
export const sourceRoute = ({ type, value }: Source): string => `/social/from/${type}/${encodeURIComponent(type === 'relay' ? relayHost(value) : value)}`;

/** Relays that can be asked for posts by the app they were made with; most can't. */
export const APP_RELAYS = ['wss://relay.ditto.pub/'];

/** The filter for a source. `people`: who a site names. */
export function sourceFilter({ type, value }: Source, people?: string[]): NostrFilter | undefined {
  switch (type) {
    case 'relay': return {};
    case 'site': return people?.length ? { authors: people } : undefined;
    // Not a single-letter tag, so only relays that index it answer. The type knows only the usual ones.
    case 'app': return { '#client': [value] } as NostrFilter;
    case 'place': return { '#g': [value] };
  }
}

/** The app a post says it was made with. */
export function appOf(event: Pick<NostrEvent, 'tags'>): string | undefined {
  const name = event.tags.find(([key]) => key === 'client')?.[1]?.trim();
  return name && name.length <= 80 ? name : undefined;
}

/** The place a post was made at, as wide as a district, so there is something nearby to find. */
export function placeOf(event: Pick<NostrEvent, 'tags'>): string | undefined {
  const places = event.tags.filter(([key, value]) => key === 'g' && value && decodeGeohash(value.toLowerCase())).map(([, value]) => value.toLowerCase());
  return places.sort((a, b) => Math.abs(a.length - 5) - Math.abs(b.length - 5))[0];
}
