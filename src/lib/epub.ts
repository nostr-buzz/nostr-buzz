import { type PlainNode, plainNodes } from '@/lib/plainNodes';
import { sanitizeUrl } from '@/lib/sanitize';
import { openZip, type Zip } from '@/lib/unzip';

export interface EpubChapter { path: string; title?: string }
export interface Epub {
  title?: string;
  /** Right to left, as the book itself says. */
  rtl: boolean;
  chapters: EpubChapter[];
  contents: { title: string; path: string; fragment?: string }[];
  zip: Zip;
}

const parseXml = (text: string, type: DOMParserSupportedType = 'application/xml') => new DOMParser().parseFromString(text, type);
const all = (root: Document | Element, name: string) => [...root.getElementsByTagNameNS('*', name)];

/** A path inside the book, from an address written in one of its files. */
export function insideBook(from: string, href: string): { path: string; fragment?: string } | undefined {
  try {
    const url = new URL(href, `https://book.invalid/${from.split('/').map(encodeURIComponent).join('/')}`);
    if (url.host !== 'book.invalid') return;
    return { path: decodeURIComponent(url.pathname.slice(1)), fragment: url.hash ? decodeURIComponent(url.hash.slice(1)) : undefined };
  } catch {
    return;
  }
}

export async function openEpub(file: Blob): Promise<Epub> {
  const zip = await openZip(file);
  const root = all(parseXml(await zip.text('META-INF/container.xml')), 'rootfile')[0]?.getAttribute('full-path');
  if (!root) throw new Error('No book in this file');
  const opf = parseXml(await zip.text(root));
  const items = new Map(all(opf, 'item').map((item) => [item.getAttribute('id') ?? '', { path: insideBook(root, item.getAttribute('href') ?? '')?.path ?? '', type: item.getAttribute('media-type') ?? '', properties: item.getAttribute('properties') ?? '' }]));
  const spine = all(opf, 'spine')[0];
  const chapters = all(opf, 'itemref').flatMap((ref): EpubChapter[] => {
    const item = items.get(ref.getAttribute('idref') ?? '');
    return item && zip.has(item.path) && /html/.test(item.type) ? [{ path: item.path }] : [];
  });
  if (!chapters.length) throw new Error('No text in this book');
  let contents: Epub['contents'] = [];
  const nav = [...items.values()].find(({ properties }) => properties.split(' ').includes('nav'));
  const ncx = [...items.values()].find(({ type }) => type === 'application/x-dtbncx+xml');
  try {
    if (nav && zip.has(nav.path)) {
      const list = all(parseXml(await zip.text(nav.path)), 'nav').find((element) => (element.getAttributeNS('http://www.idpf.org/2007/ops', 'type') ?? 'toc') === 'toc');
      contents = list ? all(list, 'a').flatMap((link) => { const target = insideBook(nav.path, link.getAttribute('href') ?? ''); return target && link.textContent?.trim() ? [{ title: link.textContent.trim(), ...target }] : []; }) : [];
    } else if (ncx && zip.has(ncx.path)) {
      contents = all(parseXml(await zip.text(ncx.path)), 'navPoint').flatMap((point) => {
        const target = insideBook(ncx.path, all(point, 'content')[0]?.getAttribute('src') ?? '');
        const title = all(point, 'text')[0]?.textContent?.trim();
        return target && title ? [{ title, ...target }] : [];
      });
    }
  } catch { /* A book without a list of contents still opens. */ }
  const known = new Set(chapters.map(({ path }) => path));
  return { title: all(opf, 'title')[0]?.textContent?.trim(), rtl: spine?.getAttribute('page-progression-direction') === 'rtl', chapters, contents: contents.filter(({ path }) => known.has(path)).slice(0, 500), zip };
}

export async function readChapter(book: Epub, path: string): Promise<PlainNode[]> {
  const text = await book.zip.text(path);
  let page = parseXml(text, 'application/xhtml+xml');
  if (all(page, 'parsererror').length) page = parseXml(text, 'text/html');
  const body = all(page, 'body')[0];
  return body ? plainNodes(body, {
    image: (element) => {
      const source = element.getAttribute('src') ?? element.getAttribute('href') ?? element.getAttributeNS('http://www.w3.org/1999/xlink', 'href') ?? '';
      const image = insideBook(path, source)?.path;
      return image && book.zip.has(image) ? image : undefined;
    },
    link: (address) => {
      const to = address ? insideBook(path, address) : undefined;
      return to && book.chapters.some((chapter) => chapter.path === to.path) ? { to } : { href: sanitizeUrl(address) };
    },
  }) : [];
}
