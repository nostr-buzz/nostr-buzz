import { useEffect, useRef } from 'react';

import { ScrollArea } from '@/components/ui/scroll-area';
import { t } from '@/lib/i18n';
import type { SavedReply } from '@/lib/savedReplies';
import { cn } from '@/lib/utils';

/** Saved replies for the "/" being typed. Like MentionSuggestions, it floats above the composer and the field keeps its focus. */
export function SavedReplySuggestions({ id, replies, activeIndex, onPick }: {
  id: string;
  replies: readonly SavedReply[];
  activeIndex: number;
  onPick: (reply: SavedReply) => void;
}) {
  const list = useRef<HTMLUListElement>(null);
  useEffect(() => {
    list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [activeIndex, replies.length]);
  if (!replies.length) return null;
  return (
    <ScrollArea asChild className="absolute inset-x-0 bottom-full z-20 mb-2">
      <ul ref={list} id={id} role="listbox" aria-label={t('Saved replies')}
        className="max-h-[calc(var(--vv-height,100dvh)*0.4)] overscroll-contain rounded-2xl border bg-popover p-1 shadow-md">
        {replies.map((reply, index) => (
          <li key={reply.id} id={`${id}-${index}`} role="option" aria-selected={index === activeIndex}
            // mousedown, not click: the field must keep focus (and the keyboard stay open).
            onMouseDown={(event) => {
              event.preventDefault();
              onPick(reply);
            }}
            className={cn('flex min-h-11 cursor-pointer items-center rounded-xl px-3 py-2 text-sm', index === activeIndex ? 'bg-accent' : 'hover:bg-accent/60')}>
            <span dir="auto" className="line-clamp-2 min-w-0 flex-1 text-start [overflow-wrap:anywhere]">{reply.text}</span>
          </li>
        ))}
      </ul>
    </ScrollArea>
  );
}
