import { useEffect, useState } from 'react';

import { useCurrentUser } from '@/hooks/useCurrentUser';
import type { CallResults } from '@/lib/calls/results';
import { onCallResults, readCallResults } from '@/lib/push/store';

const NONE: CallResults = {};
/** The last read, so a chat opens with its rows as they are instead of changing right after. */
let last: { me?: string; results: CallResults } = { results: NONE };

/** How the signed-in account's calls ended, by call id. */
export function useCallResults(): CallResults {
  const { user } = useCurrentUser();
  const me = user?.pubkey;
  const [read, setRead] = useState(() => last);
  useEffect(() => {
    if (!me) return;
    let live = true;
    const load = () => { void readCallResults(me).then((results) => {
      if (!live) return;
      last = { me, results };
      setRead(last);
    }); };
    // The service worker may have noted a missed call meanwhile.
    const shown = () => { if (document.visibilityState === 'visible') load(); };
    load();
    const off = onCallResults(load);
    document.addEventListener('visibilitychange', shown);
    return () => {
      live = false;
      off();
      document.removeEventListener('visibilitychange', shown);
    };
  }, [me]);
  return read.me === me ? read.results : NONE;
}
