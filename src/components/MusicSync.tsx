import type { NUser } from '@nostrify/react/login';
import { useNostr } from '@nostrify/react';
import { useEffect, useMemo } from 'react';

import { useAppContext } from '@/hooks/useAppContext';
import { useChatSettings } from '@/hooks/useChatSettings';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { uniqueRelays } from '@/lib/dm/relays';

/** The app opens first; music can wait a moment. */
const START = 5000;
/** Changes wait this long, so a run of taps is sent once. */
const SETTLE = 3000;
/** Coming back to the app looks for changes from elsewhere, at most this often. */
const LOOK_AGAIN = 60_000;

function Runner({ user }: { user: NUser }) {
  const { nostr } = useNostr();
  const { config } = useAppContext();
  const { pubkey: me, signer } = user;
  const own = useMemo(() => uniqueRelays(config.relayMetadata.relays.filter(({ write }) => write).map(({ url }) => url)).join('|'), [config.relayMetadata]);

  useEffect(() => {
    if (!own) return;
    const stop = new AbortController();
    const { signal } = stop;
    let run: (() => void) | undefined;
    let looked = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const start = async () => {
      const [{ MusicSync }, { onListsChanged }] = await Promise.all([import('@/lib/media/musicSync'), import('@/lib/media/myMusic')]);
      if (signal.aborted) return;
      const sync = new MusicSync({ nostr, me, signer, relays: own.split('|'), signal });
      run = () => {
        looked = Date.now();
        // One tab at a time, and one round after another.
        void navigator.locks.request(`music-sync:${me}`, () => sync.run())
          .catch((error: unknown) => { if (!signal.aborted) console.warn('Music is not in step yet', error); });
      };
      signal.addEventListener('abort', onListsChanged(() => {
        clearTimeout(timer);
        timer = setTimeout(() => run?.(), SETTLE);
      }));
      run();
    };
    timer = setTimeout(() => void start().catch((error: unknown) => console.warn('Music sync did not start', error)), START);
    const back = () => { if (document.visibilityState === 'visible' && Date.now() - looked > LOOK_AGAIN) run?.(); };
    const online = () => run?.();
    document.addEventListener('visibilitychange', back);
    window.addEventListener('online', online);
    return () => {
      stop.abort();
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', back);
      window.removeEventListener('online', online);
    };
  }, [own, me, signer, nostr]);

  return null;
}

/** Keeps liked songs and playlists the same on every device. Goes with "Sync settings". */
export function MusicSync() {
  const { user } = useCurrentUser();
  const { settings } = useChatSettings();
  if (!user || !settings.syncSettings || !user.signer.nip44) return null;
  return <Runner key={user.pubkey} user={user} />;
}
