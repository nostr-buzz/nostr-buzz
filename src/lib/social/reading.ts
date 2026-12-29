import { type PlainNode, plainNodes } from '@/lib/plainNodes';
import { sanitizeUrl } from '@/lib/sanitize';
import { type AboutItem, readAbout } from '@/lib/social/about';
import { readIsbn } from '@/lib/social/books';

/*
 * Wikipedia, the Internet Archive and Open Library, asked straight from the browser. They are
 * public and let any site read them. Their answers are data from elsewhere: nothing is trusted.
 */
export interface Found { item: AboutItem; title: string; line?: string; image?: string }

const text = (value: unknown): string | undefined => {
  const first: unknown = Array.isArray(value) ? value[0] : value;
  return typeof first === 'string' || typeof first === 'number' ? String(first).replace(/\s+/g, ' ').trim() || undefined : undefined;
};
const record = (value: unknown): Record<string, unknown> => value && typeof value === 'object' ? value as Record<string, unknown> : {};
const list = (value: unknown): Record<string, unknown>[] => Array.isArray(value) ? value.map(record) : [];

async function json(url: string, signal: AbortSignal): Promise<Record<string, unknown>> {
  const response = await fetch(url, { signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)]), credentials: 'omit', referrerPolicy: 'no-referrer' });
  if (!response.ok) throw new Error(String(response.status));
  return record(await response.json());
}

const join = (...parts: (string | undefined)[]) => parts.filter(Boolean).join(' · ') || undefined;
const picture = (url: unknown) => sanitizeUrl((text(url) ?? '').replace(/^(?:https?:)?\/\//, 'https://'));
export const archivePicture = (id: string): string => `https://archive.org/services/img/${id}`;
const coverOf = (id: unknown) => typeof id === 'number' && id > 0 ? `https://covers.openlibrary.org/b/id/${id}-M.jpg` : undefined;

export async function searchWikipedia(lang: string, words: string, signal: AbortSignal): Promise<Found[]> {
  const answer = await json(`https://${lang}.wikipedia.org/w/rest.php/v1/search/page?${new URLSearchParams({ q: words, limit: '20' })}`, signal);
  return list(answer.pages).flatMap((page): Found[] => {
    const title = text(page.title);
    const item = title && readAbout('wikipedia', `${lang}/${title}`);
    return item ? [{ item, title, line: text(page.description), image: picture(record(page.thumbnail).url) }] : [];
  });
}

export async function searchArchive(words: string, signal: AbortSignal): Promise<Found[]> {
  // As words, not as the search language of the site.
  const asked = words.replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\b(?:AND|OR|NOT|TO)\b/g, ' ').trim();
  if (!asked) return [];
  const params = new URLSearchParams({ q: `(${asked}) AND mediatype:(movies OR audio OR texts OR software OR image)`, rows: '30', output: 'json' });
  for (const field of ['identifier', 'title', 'creator', 'year', 'mediatype']) params.append('fl[]', field);
  const answer = await json(`https://archive.org/advancedsearch.php?${params}`, signal);
  return list(record(answer.response).docs).flatMap((doc): Found[] => {
    const id = text(doc.identifier);
    const item = id && readAbout('archive', id);
    return item ? [{ item, title: text(doc.title) ?? id, line: join(text(doc.creator), text(doc.year)), image: archivePicture(id) }] : [];
  });
}

export async function searchBooks(words: string, signal: AbortSignal): Promise<Found[]> {
  const isbn = readIsbn(words);
  const answer = await json(`https://openlibrary.org/search.json?${new URLSearchParams({ q: isbn ?? words, limit: '20', fields: 'title,author_name,first_publish_year,cover_i,isbn' })}`, signal);
  return list(answer.docs).flatMap((doc): Found[] => {
    const number = isbn ?? (Array.isArray(doc.isbn) ? doc.isbn.slice(0, 50).map((value) => readIsbn(text(value))).find(Boolean) : undefined);
    const title = text(doc.title);
    return number && title ? [{ item: { type: 'isbn', isbn: number }, title, line: join(text(doc.author_name), text(doc.first_publish_year)), image: coverOf(doc.cover_i) }] : [];
  });
}

export interface Page { title: string; line?: string; image?: string; nodes?: PlainNode[]; text?: string; facts?: string[] }

/** Parts of an article that only make sense on the site itself. */
const LEFT_OUT = '.navbox, .navbar, .infobox, .sidebar, .metadata, .noprint, .mw-editsection, .hatnote, .reference, .references, .reflist, .mw-references-wrap, .toc, .shortdescription, .ambox, .sistersitebox, .side-box, .portal-bar, .authority-control, .mw-empty-elt, .mw-kartographer-maplink, [style*="display:none"]';

export async function readWikipedia(lang: string, title: string, signal: AbortSignal): Promise<Page> {
  const host = `https://${lang}.wikipedia.org`;
  const [answer, summary] = await Promise.all([
    json(`${host}/w/api.php?${new URLSearchParams({ action: 'parse', page: title, prop: 'text', format: 'json', formatversion: '2', redirects: '1', disableeditsection: '1', origin: '*' })}`, signal),
    json(`${host}/api/rest_v1/page/summary/${encodeURIComponent(title.replace(/ /g, '_'))}`, signal).catch(() => ({} as Record<string, unknown>)),
  ]);
  const parse = record(answer.parse);
  if (typeof parse.text !== 'string') throw new Error('No such page');
  // A document of its own, never attached: nothing in it loads or runs.
  const page = new DOMParser().parseFromString(parse.text, 'text/html');
  const root = page.querySelector('.mw-parser-output') ?? page.body;
  // Headings with nothing left under them ("References") go too.
  root.querySelectorAll(LEFT_OUT).forEach((element) => element.remove());
  const headings = [...root.querySelectorAll('h2, h3, h4')].map((heading) => heading.closest('.mw-heading') ?? heading).reverse();
  for (const heading of headings) {
    let next = heading.nextElementSibling;
    while (next && !next.textContent?.trim() && !next.querySelector('img')) next = next.nextElementSibling;
    const level = (element: Element | null) => Number(/^h([2-4])$/i.exec((element?.matches('h2,h3,h4') ? element : element?.querySelector(':scope > h2, :scope > h3, :scope > h4'))?.tagName ?? '')?.[1] ?? 9);
    if (!next || level(next) <= level(heading)) heading.remove();
  }
  const nodes = plainNodes(root, {
    image: (element) => {
      // Small ones are icons and flags.
      const width = Number(element.getAttribute('width'));
      return width && width < 60 ? undefined : picture(element.getAttribute('src'));
    },
    link: (address) => {
      if (address.startsWith('#')) return { to: { path: '', fragment: address.slice(1) } };
      try {
        const url = new URL(address, host);
        const name = url.host === new URL(host).host && url.pathname.startsWith('/wiki/') && !url.search ? decodeURIComponent(url.pathname.slice(6)) : undefined;
        // Pages like "File:..." belong to the site.
        return name && !/^[^\s:_]+:[^\s_]/.test(name) ? { to: { path: name } } : { href: sanitizeUrl(url.href) };
      } catch {
        return {};
      }
    },
  });
  return { title: text(parse.title) ?? title, line: text(record(summary).description), image: picture(record(record(summary).thumbnail).source), nodes };
}

const plainText = (html: string) => new DOMParser().parseFromString(html.replace(/<br\s*\/?>|<\/p>/gi, '\n'), 'text/html').body.textContent?.replace(/\n{3,}/g, '\n\n').trim() || undefined;

export async function readArchive(id: string, signal: AbortSignal): Promise<Page> {
  const { metadata, is_dark } = await json(`https://archive.org/metadata/${id}`, signal);
  const about = record(metadata);
  if (is_dark || !text(about.identifier)) throw new Error('No such item');
  const description: unknown = about.description;
  const words = (Array.isArray(description) ? description : [description]).filter((part) => typeof part === 'string').join('\n');
  return { title: text(about.title) ?? id, line: join(text(about.creator), text(about.year) ?? text(about.date)), image: archivePicture(id), text: plainText(words) };
}

export async function readBook(isbn: string, signal: AbortSignal): Promise<Page> {
  const answer = record((await json(`https://openlibrary.org/api/books?${new URLSearchParams({ bibkeys: `ISBN:${isbn}`, format: 'json', jscmd: 'data' })}`, signal))[`ISBN:${isbn}`]);
  const pages = text(answer.number_of_pages);
  return {
    title: text(answer.title) ?? isbn, line: list(answer.authors).flatMap(({ name }) => text(name) ?? []).slice(0, 5).join(', ') || undefined,
    image: picture(record(answer.cover).medium), facts: [text(record(list(answer.publishers)[0]).name), text(answer.publish_date), pages].filter((fact) => fact !== undefined),
  };
}
