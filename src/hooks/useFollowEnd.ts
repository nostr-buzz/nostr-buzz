import { type RefObject, useEffect, useRef } from 'react';

import { pageViewport } from '@/lib/keptPages';

/** Keeps the newest message in view: at first, and while the reader is near the end. */
export function useFollowEnd(count: number): RefObject<HTMLDivElement | null> {
  const end = useRef<HTMLDivElement>(null);
  const first = useRef(true);
  useEffect(() => {
    if (!count) return;
    const pane = pageViewport() ?? document.documentElement;
    const nearEnd = pane.clientHeight + pane.scrollTop >= pane.scrollHeight - 240;
    if (first.current || nearEnd) end.current?.scrollIntoView({ block: 'end' });
    first.current = false;
  }, [count]);
  return end;
}
