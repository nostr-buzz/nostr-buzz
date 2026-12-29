import { useNostr } from '@nostrify/react';
import { useEffect, useMemo, useSyncExternalStore } from 'react';

import { useAppContext } from '@/hooks/useAppContext';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { uniqueRelays } from '@/lib/dm/relays';
import { draftRelays, draftSyncOn, pullDrafts, pushDrafts, subscribeDraftSync } from '@/lib/social/draftSync';
import { subscribePostQueue } from '@/lib/social/postQueue';

const SETTLE = 2000;
/** Coming back to the app looks for drafts from elsewhere, at most this often. */
const LOOK_AGAIN = 60_000;

export function useDraftSyncOn(owner: string | undefined): boolean {
  return useSyncExternalStore(subscribeDraftSync, () => draftSyncOn(owner), () => false);
}

/** Keeps drafts the same on every device while it is turned on (NIP-37). */
export function useDraftSync(): void {
  const { nostr } = useNostr();
  const { user } = useCurrentUser();
  const { config } = useAppContext();
  const me = user?.pubkey;
  const signer = user?.signer;
  const on = useDraftSyncOn(me);
  const own = useMemo(() => uniqueRelays(config.relayMetadata.relays.filter(({ write }) => write).map(({ url }) => url)), [config.relayMetadata]);

  useEffect(() => {
    if (!on || !me || !signer?.nip44 || !own.length) return;
    const stop = new AbortController();
    const { signal } = stop;
    let relays: string[] | undefined;
    let looked = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const work = async (pull: boolean) => {
      signal.throwIfAborted();
      const job = { nostr, me, signer, signal };
      relays ??= await draftRelays({ ...job, relays: own });
      if (pull) {
        await pullDrafts({ ...job, relays });
        looked = Date.now();
      }
      await pushDrafts({ ...job, relays });
    };
    // One tab at a time, and one round after another.
    const run = (pull: boolean) => void navigator.locks.request(`draft-sync:${me}`, () => work(pull))
      .catch((error: unknown) => { if (!signal.aborted) console.warn('Drafts are not in step yet', error); });
    const changed = () => {
      clearTimeout(timer);
      timer = setTimeout(() => run(false), SETTLE);
    };
    const back = () => { if (document.visibilityState === 'visible' && Date.now() - looked > LOOK_AGAIN) run(true); };
    run(true);
    const unsubscribe = subscribePostQueue(changed);
    document.addEventListener('visibilitychange', back);
    window.addEventListener('online', back);
    return () => {
      stop.abort();
      clearTimeout(timer);
      unsubscribe();
      document.removeEventListener('visibilitychange', back);
      window.removeEventListener('online', back);
    };
  }, [on, me, signer, own, nostr]);
}
