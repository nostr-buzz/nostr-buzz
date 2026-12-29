import { useEffect, useMemo, useState } from 'react';

import { callRingKey } from '@/lib/calls/ringTag';
import { pushGet } from '@/lib/push/store';

/** Each key takes about a millisecond to make, and the worker tries them one by one. */
const MAX_PEOPLE = 1000;
/** Time spent making keys before the page gets a turn (ms). */
const SLICE = 6;

const NONE: Record<string, string> = {};

/**
 * The keys that let the service worker show who is calling while it has no account key (see
 * lib/calls/ringTag.ts), by pubkey. Undefined without a local secret.
 */
export function useCallRingKeys(me: string | undefined, secret: string | undefined, people: ReadonlySet<string>): Record<string, string> | undefined {
  const [made, setMade] = useState<{ me?: string; keys: Record<string, string> }>({ keys: NONE });
  const wanted = useMemo(() => [...people].filter((pubkey) => pubkey !== me).slice(0, MAX_PEOPLE), [people, me]);

  useEffect(() => {
    if (!me || !secret) return;
    let live = true;
    void (async () => {
      const saved = await pushGet('state');
      const keys: Record<string, string> = { ...(saved?.me === me && saved.callKeys) };
      let until = performance.now() + SLICE;
      for (const pubkey of wanted) {
        if (keys[pubkey]) continue;
        try {
          keys[pubkey] = callRingKey(secret, pubkey);
        } catch {
          continue; // Not a valid public key.
        }
        if (performance.now() < until) continue;
        await new Promise((resolve) => setTimeout(resolve, 0));
        if (!live) return;
        until = performance.now() + SLICE;
      }
      if (live) setMade({ me, keys: Object.fromEntries(wanted.filter((pubkey) => keys[pubkey]).map((pubkey) => [pubkey, keys[pubkey]])) });
    })();
    return () => { live = false; };
  }, [me, secret, wanted]);

  return secret ? made.me === me ? made.keys : NONE : undefined;
}
