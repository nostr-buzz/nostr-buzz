import { bookRoute, readIsbn } from '@/lib/social/books';

/** Something outside Nostr that people here talk about, named the NIP-73 way. */
export interface ExternalSubject { id: string; kind: 'web' | 'isbn' }

/** Tags of a comment right on it (NIP-22). */
export const subjectTags = ({ id, kind }: ExternalSubject): string[][] => [['I', id], ['K', kind], ['i', id], ['k', kind]];

export type AboutItem = { type: 'isbn'; isbn: string } | { type: 'wikipedia'; lang: string; title: string } | { type: 'archive'; id: string };

const LANG = /^[a-z]{2,3}(?:-[a-z]{2,10})?$/;
const ARCHIVE_ID = /^[\w][\w.-]{1,99}$/;

export const wikiAddress = (lang: string, title: string): string => `https://${lang}.wikipedia.org/wiki/${encodeURIComponent(title.replace(/ /g, '_')).replace(/%(?:2C|3A|2F|40)/g, decodeURIComponent)}`;
export const archiveAddress = (id: string): string => `https://archive.org/details/${id}`;

export function subjectOf(item: AboutItem): ExternalSubject {
  switch (item.type) {
    case 'isbn': return { id: `isbn:${item.isbn}`, kind: 'isbn' };
    case 'wikipedia': return { id: wikiAddress(item.lang, item.title), kind: 'web' };
    case 'archive': return { id: archiveAddress(item.id), kind: 'web' };
  }
}

export const itemPath = (item: AboutItem): string => item.type === 'isbn' ? bookRoute(item.isbn)
  : item.type === 'archive' ? `/social/about/archive/${item.id}` : `/social/about/wikipedia/${item.lang}/${encodeURIComponent(item.title.replace(/ /g, '_'))}`;

/** What a page of this app is about, from the rest of its address. */
export function readAbout(type: string | undefined, rest: string): AboutItem | undefined {
  if (type === 'isbn') { const isbn = readIsbn(rest); return isbn ? { type, isbn } : undefined; }
  if (type === 'archive') return ARCHIVE_ID.test(rest) ? { type, id: rest } : undefined;
  if (type !== 'wikipedia') return;
  const [lang, ...title] = rest.split('/');
  const name = title.join('/').replace(/_/g, ' ').trim();
  return LANG.test(lang) && name && name.length <= 255 ? { type, lang, title: name } : undefined;
}

/** This app's page for an address or a name like `isbn:...`, if it has one. */
export function aboutRoute(id: string): string | undefined {
  if (/^isbn:/i.test(id)) { const isbn = readIsbn(id); return isbn && bookRoute(isbn); }
  try {
    const { hostname, pathname, search } = new URL(id);
    if (search) return;
    const wiki = /^([a-z-]+)\.(?:m\.)?wikipedia\.org$/.exec(hostname);
    const item = wiki && pathname.startsWith('/wiki/') ? readAbout('wikipedia', `${wiki[1]}/${decodeURIComponent(pathname.slice(6))}`)
      : /^(?:www\.)?archive\.org$/.test(hostname) && pathname.startsWith('/details/') ? readAbout('archive', pathname.slice(9).replace(/\/$/, '')) : undefined;
    return item && itemPath(item);
  } catch {
    return;
  }
}
