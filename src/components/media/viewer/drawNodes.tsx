import { createElement, Fragment, type ReactNode } from 'react';

import type { PlainNode } from '@/lib/plainNodes';

type Element = Exclude<PlainNode, string>;
export interface Drawing {
  /** Keeps the page's own names apart from the app's. */
  anchor: (id: string) => string;
  image: (node: Element, key: number) => ReactNode;
  inside: (node: Element, id: string | undefined, children: ReactNode, key: number) => ReactNode;
}

/** The look of a page someone else wrote. */
export const READING = 'leading-[1.75] wrap-anywhere [&_blockquote]:my-4 [&_blockquote]:border-s-4 [&_blockquote]:ps-4 [&_code]:font-mono [&_h1]:my-6 [&_h1]:font-display [&_h1]:text-[1.8em] [&_h1]:leading-tight [&_h1]:font-extrabold [&_h2]:my-5 [&_h2]:font-display [&_h2]:text-[1.5em] [&_h2]:leading-tight [&_h2]:font-bold [&_h3]:my-4 [&_h3]:text-[1.2em] [&_h3]:font-bold [&_hr]:my-8 [&_li]:my-1 [&_ol]:my-4 [&_ol]:list-decimal [&_ol]:ps-6 [&_p]:my-4 [&_pre]:my-4 [&_pre]:whitespace-pre-wrap [&_td]:border [&_td]:p-2 [&_th]:border [&_th]:p-2 [&_ul]:my-4 [&_ul]:list-disc [&_ul]:ps-6';

/** Only known elements, made by React: nothing of the page's own markup reaches this one. */
export function drawNodes(nodes: PlainNode[], drawing: Drawing): ReactNode {
  return nodes.map((node, index) => {
    if (typeof node === 'string') return <Fragment key={index}>{node}</Fragment>;
    if (node.image) return drawing.image(node, index);
    const id = node.id ? drawing.anchor(node.id) : undefined;
    if (node.tag === 'br' || node.tag === 'hr') return createElement(node.tag, { key: index, id });
    const children = drawNodes(node.children, drawing);
    if (node.tag === 'a') {
      if (node.to) return drawing.inside(node, id, children, index);
      return node.href ? <a key={index} id={id} href={node.href} target="_blank" rel="noopener noreferrer nofollow">{children}</a> : <span key={index} id={id}>{children}</span>;
    }
    return createElement(node.tag, { key: index, id, dir: node.dir, ...(node.span && { colSpan: node.span[0], rowSpan: node.span[1] }) }, children);
  });
}
