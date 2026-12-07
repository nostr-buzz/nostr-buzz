import { useCallback, useState } from 'react';

import { knownMediaSize, type MediaSize, rememberMediaSize } from '@/lib/media/dimensions';

/**
 * The size of a picture or video: from its `dim`, else from an earlier load in this session.
 * `learn` records the real size on load; with `adapt` an unknown size then takes it (once).
 */
export function useMediaSize(src: string, given?: MediaSize, adapt = true) {
  const [learned, setLearned] = useState(() => knownMediaSize(src));
  const learn = useCallback((natural: MediaSize) => {
    rememberMediaSize(src, natural);
    if (adapt) setLearned((current) => current ?? natural);
  }, [src, adapt]);
  return { size: given ?? learned, learn };
}
