import type { NostrEvent } from '@nostrify/nostrify';

import { decodeGeohash, osmLink } from '@/lib/geohash';
import { t } from '@/lib/i18n';
import { sanitizeUrl } from '@/lib/sanitize';
import { aboutRoute } from '@/lib/social/about';
import { topicRoute } from '@/lib/social/notes';

/** Something outside Nostr that an event is about (NIP-73): a book, a film, a place, a page. */
export interface ExternalId {
  id: string;
  type: string;
  label: string;
  href?: string;
}

const part = encodeURIComponent;

function read(value: string, hint: string | undefined): ExternalId | undefined {
  const known = (type: string, label: string, href?: string): ExternalId => ({ id: value, type, label, href: href ?? sanitizeUrl(hint) });
  const web = sanitizeUrl(value);
  const page = aboutRoute(web ?? value);
  if (web) return page ? known(t('Web page'), decodeURI(web.split('/').at(-1) ?? '').replace(/_/g, ' '), page) : known(t('Web page'), web.replace(/^https:\/\/(?:www\.)?/, '').replace(/\/$/, ''), web);
  if (/^#./.test(value)) return known(t('Topic'), value, topicRoute(value.slice(1).toLowerCase()));
  const match = /^([a-z0-9]+):([\s\S]+)$/.exec(value);
  if (!match) return undefined;
  const [, scheme, rest] = match;
  switch (scheme) {
    case 'isbn': return /^[\dX]{10,13}$/i.test(rest) ? known(t('Book'), rest, page ?? `https://openlibrary.org/isbn/${rest}`) : undefined;
    case 'doi': return known(t('Paper'), rest, `https://doi.org/${rest.split('/').map(part).join('/')}`);
    case 'isan': return known(t('Film'), rest, sanitizeUrl(hint) ?? `https://web.isan.org/public/en/isan/${part(rest)}`);
    case 'geo': {
      const place = decodeGeohash(rest);
      return place && known(t('Place'), rest, osmLink(place));
    }
    case 'osm': {
      const place = /^(node|way|relation):(\d+)$/.exec(rest);
      return place ? known(t('Place'), `${place[1]} ${place[2]}`, `https://www.openstreetmap.org/${place[1]}/${place[2]}`) : undefined;
    }
    case 'iso3166': return /^[A-Z]{2}(?:-[A-Z0-9]{1,3})?$/.test(rest) ? known(t('Country'), rest) : undefined;
    case 'podcast': {
      const podcast = /^(?:(item|publisher):)?guid:([\w-]+)$/.exec(rest);
      if (!podcast) return undefined;
      return known(podcast[1] === 'item' ? t('Podcast episode') : t('Podcast'), podcast[2],
        sanitizeUrl(hint) ?? (podcast[1] ? undefined : `https://podcastindex.org/podcast/${podcast[2]}`));
    }
    default: {
      const chain = /^(?:(\d+):)?(tx|address):([a-z0-9]+)$/i.exec(rest);
      if (!chain) return undefined;
      const [, network, kind, code] = chain;
      const label = `${code.slice(0, 8)}…${code.slice(-6)}`;
      const href = scheme === 'bitcoin' ? `https://mempool.space/${kind}/${code}`
        : scheme === 'ethereum' && (!network || network === '1') ? `https://etherscan.io/${kind}/${code}` : undefined;
      return known(kind === 'tx' ? t('Transaction') : t('Address'), label, href);
    }
  }
}

/** What an event says it is about, each once. A comment names its subject twice (`I` and `i`). */
export function externalIds(event: Pick<NostrEvent, 'tags'>): ExternalId[] {
  const found = new Map<string, ExternalId>();
  for (const [name, value, hint] of event.tags) {
    if ((name !== 'i' && name !== 'I') || !value || value.length > 500 || found.has(value)) continue;
    const item = read(value.trim(), hint);
    if (item) found.set(value, item);
  }
  return [...found.values()].slice(0, 5);
}

/** The original of a post copied here from another network (NIP-48). */
export function bridgedFrom(event: Pick<NostrEvent, 'tags'>): { network: string; href: string } | undefined {
  const [, id, protocol] = event.tags.find(([name, value, kind]) => name === 'proxy' && value && kind) ?? [];
  if (!id) return undefined;
  if (protocol === 'atproto') {
    const post = /^at:\/\/(did:[a-z0-9:.%-]+)\/app\.bsky\.feed\.post\/([a-z0-9]+)$/i.exec(id);
    return post ? { network: 'Bluesky', href: `https://bsky.app/profile/${post[1]}/post/${post[2]}` } : undefined;
  }
  let address = id;
  if (protocol === 'rss') {
    // A feed's id is the feed, then the page's own address after "#".
    try {
      const page = decodeURIComponent(id.split('#')[1] ?? '');
      if (sanitizeUrl(page)) address = page;
    } catch {
      // The feed itself, then.
    }
  }
  const href = sanitizeUrl(address);
  return href ? { network: new URL(href).hostname.replace(/^www\./, ''), href } : undefined;
}
