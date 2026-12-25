import { useCallback, useEffect, useRef, useState } from 'react';

import { whenCalm } from '@/lib/media/calm';
import { knownMediaSize, type MediaSize, rememberMediaSize } from '@/lib/media/dimensions';

/**
 * The size of a picture or video: from its `dim`, else from an earlier load in this session.
 * `learn` records the real size on load; with `adapt` an unknown size then takes it (once), at a
 * moment when the change can't move the page under the reader (see `whenCalm`). `box` goes on
 * the element whose shape follows the size.
 */
export function useMediaSize(src: string, given?: MediaSize, adapt = true) {
  const [learned, setLearned] = useState(() => knownMediaSize(src));
  const element = useRef<HTMLElement | null>(null);
  const waiting = useRef<(() => void) | undefined>(undefined);
  const box = useCallback((node: HTMLElement | null) => {
    element.current = node;
  }, []);
  const learn = useCallback((natural: MediaSize) => {
    rememberMediaSize(src, natural);
    if (!adapt) return;
    waiting.current?.();
    waiting.current = whenCalm(element.current, () => setLearned((current) => current ?? natural));
  }, [src, adapt]);
  useEffect(() => () => waiting.current?.(), []);
  return { size: given ?? learned, learn, box };
}
