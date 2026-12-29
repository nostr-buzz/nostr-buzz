/** A piece of someone's page, with nothing left of its own styles, scripts and attributes. */
export type PlainNode = string | { tag: string; id?: string; dir?: 'ltr' | 'rtl'; to?: { path: string; fragment?: string }; href?: string; image?: string; alt?: string; span?: [number, number]; children: PlainNode[] };

const TAGS = new Set(['h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'p', 'div', 'section', 'blockquote', 'ul', 'ol', 'li', 'dl', 'dt', 'dd', 'em', 'i', 'strong', 'b', 'u', 's', 'sub', 'sup', 'small', 'span', 'br', 'hr', 'table', 'thead', 'tbody', 'tr', 'td', 'th', 'pre', 'code', 'figure', 'figcaption', 'cite', 'q', 'caption']);
const LEFT_OUT = new Set(['script', 'style', 'head', 'title', 'iframe', 'object', 'embed', 'form', 'input', 'button', 'template', 'audio', 'video', 'link', 'meta', 'math', 'noscript']);
/** Deeper than any real page. */
const MAX_DEPTH = 60;

export interface PlainRules {
  /** The address of a picture, or undefined to leave it out. */
  image: (element: Element) => string | undefined;
  /** Where a link goes: a place inside (`to`) or an outside address (`href`). */
  link: (address: string) => { to?: { path: string; fragment?: string }; href?: string };
  skip?: (element: Element) => boolean;
}

/** Reads markup into known elements only. Drawing it is React's work, so nothing of it can run. */
export function plainNodes(root: Element, { image, link, skip }: PlainRules): PlainNode[] {
  const walk = (node: Node, depth: number): PlainNode[] => {
    if (node.nodeType === Node.TEXT_NODE || node.nodeType === Node.CDATA_SECTION_NODE) return node.nodeValue ? [node.nodeValue] : [];
    if (node.nodeType !== Node.ELEMENT_NODE || depth > MAX_DEPTH) return [];
    const element = node as Element;
    const tag = element.localName.toLowerCase();
    if (LEFT_OUT.has(tag) || skip?.(element)) return [];
    if (tag === 'img' || tag === 'image') {
      const source = image(element);
      return source ? [{ tag: 'img', image: source, alt: element.getAttribute('alt') ?? '', children: [] }] : [];
    }
    const children = [...element.childNodes].flatMap((child) => walk(child, depth + 1));
    const dir = element.getAttribute('dir');
    const base = { id: element.id || undefined, dir: dir === 'rtl' || dir === 'ltr' ? dir : undefined, children } as const;
    if (tag === 'a') return [{ tag: 'a', ...base, ...link(element.getAttribute('href') ?? '') }];
    if (!TAGS.has(tag)) return base.id ? [{ tag: 'div', ...base }] : children;
    const cells = (name: string) => Math.min(50, Math.max(1, Number(element.getAttribute(name)) || 1));
    return [{ tag, ...base, ...((tag === 'td' || tag === 'th') && { span: [cells('colspan'), cells('rowspan')] as [number, number] }) }];
  };
  return [...root.childNodes].flatMap((child) => walk(child, 0));
}
