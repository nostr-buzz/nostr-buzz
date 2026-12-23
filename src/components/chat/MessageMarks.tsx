import { type KeyboardEvent, type ReactNode, useEffect, useRef, useState } from 'react';

import { t } from '@/lib/i18n';
import type { CodePart, Mark, Part } from '@/lib/messageParts';
import { cn } from '@/lib/utils';

/** One tap shows every hidden passage of the message, like Telegram. */
const REVEAL_EVENT = 'nostr-buzz:spoiler-reveal';

/**
 * Draws one part of a chat message with the formatting `tokenizeFormatted` read for it: bold,
 * italic, strike, hidden text and code. Only elements, never markup built from the message.
 */
export function Marked({ part, children }: { part: Part | CodePart; children: ReactNode }) {
  if (part.type === 'code') {
    return part.block ? (
      <code dir="ltr" className="my-1 block overflow-x-auto rounded-lg bg-current/10 px-3 py-2 text-start font-mono text-[0.9em] whitespace-pre-wrap">
        {children}
      </code>
    ) : (
      <code className="rounded bg-current/10 px-1 py-0.5 font-mono text-[0.9em]">{children}</code>
    );
  }
  const marks: readonly Mark[] = part.marks ?? [];
  let node = children;
  if (marks.includes('bold')) node = <strong className="font-bold">{node}</strong>;
  if (marks.includes('italic')) node = <em>{node}</em>;
  if (marks.includes('strike')) node = <s>{node}</s>;
  if (marks.includes('spoiler')) node = <Spoiler>{node}</Spoiler>;
  return node;
}

function Spoiler({ children }: { children: ReactNode }) {
  const cover = useRef<HTMLSpanElement>(null);
  const [shown, setShown] = useState(false);

  useEffect(() => {
    const text = cover.current?.closest('[data-message-text]');
    if (!text || shown) return;
    const reveal = () => setShown(true);
    text.addEventListener(REVEAL_EVENT, reveal);
    return () => text.removeEventListener(REVEAL_EVENT, reveal);
  }, [shown]);

  if (shown) return <span>{children}</span>;

  const reveal = () => {
    setShown(true);
    cover.current?.closest('[data-message-text]')?.dispatchEvent(new CustomEvent(REVEAL_EVENT));
  };
  const onKey = (event: KeyboardEvent<HTMLSpanElement>) => {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    event.preventDefault();
    event.stopPropagation();
    reveal();
  };

  return (
    <span
      ref={cover}
      role="button"
      tabIndex={0}
      aria-label={t('Show hidden text')}
      onClick={(event) => {
        event.preventDefault();
        event.stopPropagation();
        reveal();
      }}
      onKeyDown={onKey}
      className={cn(
        'cursor-pointer rounded bg-current/25 box-decoration-clone transition-colors select-none hover:bg-current/35',
        'focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none motion-reduce:transition-none',
      )}
    >
      {/* Hidden, not removed: the bubble keeps its size when the text appears. */}
      <span aria-hidden="true" className="pointer-events-none invisible">{children}</span>
    </span>
  );
}
