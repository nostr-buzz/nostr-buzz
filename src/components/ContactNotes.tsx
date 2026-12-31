import type { NUser } from '@nostrify/react/login';
import { useNostr } from '@nostrify/react';
import { useEffect, useLayoutEffect, useMemo } from 'react';

import { useAppContext } from '@/hooks/useAppContext';
import { useChatSettings } from '@/hooks/useChatSettings';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { openContactNotes, subscribeContactNotes } from '@/lib/contactNotes';
import { uniqueRelays } from '@/lib/dm/relays';

/** The app opens first. */
const START = 3000;
/** Changes wait this long, so a few in a row are sent once. */
const SETTLE = 2000;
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
      const { ContactNotesSync } = await import('@/lib/contactNotesSync');
      if (signal.aborted) return;
      const sync = new ContactNotesSync({ nostr, me, signer, relays: own.split('|'), signal });
      run = () => {
        looked = Date.now();
        // One tab at a time, and one round after another.
        void navigator.locks.request(`contact-notes:${me}`, () => sync.run())
          .catch((error: unknown) => { if (!signal.aborted) console.warn('Nicknames are not in step yet', error); });
      };
      signal.addEventListener('abort', subscribeContactNotes(() => {
        clearTimeout(timer);
        timer = setTimeout(() => run?.(), SETTLE);
      }));
      run();
    };
    timer = setTimeout(() => void start().catch((error: unknown) => console.warn('Nickname sync did not start', error)), START);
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

/** Shows the account's own names for people, and keeps them the same on its devices ("Sync settings"). */
export function ContactNotes() {
  const { user } = useCurrentUser();
  const { settings } = useChatSettings();
  const me = user?.pubkey;
  // Before the screen is drawn, so nobody's own name flashes by first.
  useLayoutEffect(() => openContactNotes(me), [me]);
  if (!user || !settings.syncSettings || !user.signer.nip44) return null;
  return <Runner key={user.pubkey} user={user} />;
}
