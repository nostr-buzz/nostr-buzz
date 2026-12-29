import { Switch } from '@/components/ui/switch';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Lexer, type MarkedToken, type Token } from 'marked';
import { nip19 } from 'nostr-tools';
import { Fragment, type ReactNode, useMemo, useRef } from 'react';
import { Link } from 'react-router-dom';

import { CustomEmojiText } from '@/components/CustomEmoji';
import { useBlobUrl, useNearViewport } from '@/hooks/useBlobUrl';
import { useMediaViewer } from '@/hooks/useMediaViewer';
import { profilePath } from '@/lib/profilePath';
import { sanitizeUrl } from '@/lib/sanitize';
import { articleRelayHints } from '@/lib/social/articles';
import { wikiRoute } from '@/lib/social/library';

import { t } from '@/lib/i18n';
const linkStyle = 'rounded-sm font-semibold text-amber-800 hover:opacity-80 focus-visible:ring-2 focus-visible:ring-ring dark:text-amber-300';
const entities: Readonly<Record<string, string>> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0' };

function decodeText(value: string): string {
  return value.replace(/&(amp|lt|gt|quot|apos|nbsp|#\d{1,7}|#x[\da-fA-F]{1,6});/g, (raw, name: string) => {
    if (name[0] !== '#') return entities[name];
    const point = name[1] === 'x' ? parseInt(name.slice(2), 16) : Number(name.slice(1));
    return point > 0 && point <= 0x10ffff ? String.fromCodePoint(point) : raw;
  });
}

function nostrRoute(value: string): string | undefined {
  if (!value.startsWith('nostr:') || value.length > 5006) return;
  const ref = value.slice(6);
  try {
    const decoded = nip19.decode(ref);
    switch (decoded.type) {
      case 'npub':
      case 'note':
        return /^[a-f0-9]{64}$/.test(decoded.data) ? `/${ref}` : undefined;
      case 'nprofile':
        return profilePath(decoded.data.pubkey);
      case 'nevent':
        return `/${nip19.neventEncode({ ...decoded.data, relays: articleRelayHints(decoded.data.relays ?? []) })}`;
      case 'naddr':
        return `/${nip19.naddrEncode({ ...decoded.data, relays: articleRelayHints(decoded.data.relays ?? []) })}`;
    }
  } catch { /* Invalid references remain ordinary text. */ }
}

function renderText(value: string, tags: string[][]): ReactNode {
  const plain = (text: string) => <CustomEmojiText text={text} tags={tags} />;
  if (!value.includes('nostr:')) return plain(value);
  return value.split(/(nostr:(?:npub|nprofile|note|nevent|naddr)1[0-9a-z]+)/g).map((part, i) => {
    const route = nostrRoute(part);
    return route ? <Link key={i} className={linkStyle} to={route}>{part.slice(6, 20)}…{part.slice(-6)}</Link> : <Fragment key={i}>{plain(part)}</Fragment>;
  });
}

function ArticleImage({ src, alt, inLink }: { src: string; alt: string; inLink: boolean }) {
  const ref = useRef<HTMLSpanElement>(null);
  const near = useNearViewport(ref);
  const media = useBlobUrl(src, 'image', near);
  const viewer = useMediaViewer();
  const image = media.src && <img src={media.src} alt={alt} className="mx-auto max-h-[80dvh] max-w-full rounded-lg object-contain" />;
  return (
    <span ref={ref} className="my-4 block">
      {/* A tap opens it full screen to zoom, unless the picture is itself a link. */}
      {image ? (inLink ? image : (
        <button type="button" aria-label={alt ? undefined : t('Open photo')} onClick={() => viewer.open([{ kind: 'image', src }])}
          className="mx-auto block cursor-zoom-in rounded-lg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">
          {image}
        </button>
      )) : media.error ? (
        <span className="block rounded-lg bg-muted p-4 text-sm text-muted-foreground">{alt || t('Image unavailable')}</span>
      ) : (
        // Room held for the picture while it loads, so the text below does not jump.
        <span className="flex aspect-video w-full items-center justify-center rounded-lg bg-muted p-4 text-center text-sm text-muted-foreground">{alt || t('Loading image…')}</span>
      )}
    </span>
  );
}

// Lexer.lex below uses only Marked's built-in tokens, with no custom token extensions.
/** The page a `wiki:` link names (see `wikiMarkdown`). */
function readWikiName(target: string): string {
  const name = target.slice('wiki:'.length);
  try {
    return decodeURIComponent(name);
  } catch {
    return name;
  }
}

function renderTokens(tokens: Token[], tags: string[][], inLink = false): ReactNode {
  return tokens.map((token, i) => <Fragment key={i}>{renderToken(token as MarkedToken, tags, inLink)}</Fragment>);
}

function renderToken(token: MarkedToken, tags: string[][], inLink: boolean): ReactNode {
  switch (token.type) {
    case 'space':
    case 'def': return null;
    case 'html': return token.raw;
    case 'escape': return token.text;
    case 'text': {
      if (token.tokens) return renderTokens(token.tokens, tags, inLink);
      const value = decodeText(token.text);
      return inLink ? value : renderText(value, tags);
    }
    case 'paragraph': return <p dir="auto">{renderTokens(token.tokens, tags)}</p>;
    case 'heading': {
      const Heading = (['h2', 'h3', 'h4', 'h5', 'h6', 'h6'] as const)[token.depth - 1];
      return <Heading dir="auto" className="mt-8 font-display leading-tight font-bold tracking-tight">{renderTokens(token.tokens, tags)}</Heading>;
    }
    case 'strong': return <strong>{renderTokens(token.tokens, tags, inLink)}</strong>;
    case 'em': return <em>{renderTokens(token.tokens, tags, inLink)}</em>;
    case 'del': return <del>{renderTokens(token.tokens, tags, inLink)}</del>;
    case 'hr': return <hr className="my-8 border-border" />;
    case 'br': return <br />;
    case 'blockquote': return <blockquote dir="auto" className="space-y-3 border-s-4 border-primary ps-4 italic">{renderTokens(token.tokens, tags)}</blockquote>;
    case 'code': return <ScrollArea asChild axis="x">
      <pre dir="ltr" className="max-w-full rounded-xl border bg-muted p-4 text-sm leading-relaxed"><code>{token.text}</code></pre>
    </ScrollArea>;
    case 'codespan': return <code dir="auto" className="rounded bg-muted px-1 font-mono text-[0.88em]">{token.text}</code>;
    case 'list': {
      const items = renderTokens(token.items, tags);
      return token.ordered
        ? <ol dir="auto" start={token.start || undefined} className="list-decimal space-y-2 ps-7">{items}</ol>
        : <ul dir="auto" className="list-disc space-y-2 ps-7">{items}</ul>;
    }
    case 'list_item': return <li className="[&>ol]:mt-2 [&>ul]:mt-2">{renderTokens(token.tokens, tags)}</li>;
    case 'checkbox': return <Switch size="sm" checked={token.checked} disabled aria-label={token.checked ? t('Completed') : t('Incomplete')} className="me-2" />;
    case 'link': {
      const label = renderTokens(token.tokens, tags, true);
      const target = token.autolink ? token.href : decodeText(token.href);
      const route = nostrRoute(target);
      if (target.startsWith('wiki:')) return <Link to={wikiRoute(readWikiName(target))} className={linkStyle}>{label}</Link>;
      if (route) return <Link to={route} title={token.title ?? undefined} className={linkStyle}>{label}</Link>;
      const safe = sanitizeUrl(target);
      return safe ? <a href={safe} target="_blank" rel="noopener noreferrer" title={token.title ?? undefined} className={linkStyle}>{label}</a> : label;
    }
    case 'image': {
      const src = sanitizeUrl(decodeText(token.href));
      const alt = decodeText(token.text);
      return src ? <ArticleImage src={src} alt={alt} inLink={inLink} /> : alt;
    }
    // wrap-normal: the article's wrap-anywhere let columns shrink to one letter instead of scrolling.
    case 'table': return (
      <ScrollArea asChild axis="x">
        <div className="rounded-lg border">
          <table className="w-full border-collapse text-start wrap-normal text-base [&_td]:border-t [&_td]:p-3 [&_th]:bg-muted [&_th]:p-3 [&_th]:text-start">
            <thead><tr>{token.header.map((cell, i) => <th key={i} scope="col">{renderTokens(cell.tokens, tags)}</th>)}</tr></thead>
            <tbody>{token.rows.map((row, i) => <tr key={i}>{row.map((cell, j) => <td key={j}>{renderTokens(cell.tokens, tags)}</td>)}</tr>)}</tbody>
          </table>
        </div>
      </ScrollArea>
    );
  }
}

export function ArticleMarkdown({ content, emojiTags }: { content: string; emojiTags: string[][] }) {
  const body = useMemo(() => {
    try {
      return renderTokens(Lexer.lex(content, { gfm: true }), emojiTags);
    } catch {
      // Even an article nested beyond the parser's stack limit remains readable.
      return <p dir="auto" className="whitespace-pre-wrap">{content}</p>;
    }
  }, [content, emojiTags]);
  return <div className="min-w-0 space-y-5 text-lg leading-[1.75] wrap-anywhere text-foreground [&_h2]:text-3xl [&_h3]:text-2xl [&_h4]:text-xl">{body}</div>;
}
