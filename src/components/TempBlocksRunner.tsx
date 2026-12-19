import { useEffect } from 'react';

import { useEditMuteList } from '@/hooks/useBlockList';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { nowSeconds } from '@/lib/dm/nip17';
import { readTempBlocks, setTempBlock } from '@/lib/tempBlocks';

/** Lifts temporary blocks whose time has come, while the app is open. */
export function TempBlocksRunner() {
  const me = useCurrentUser().user?.pubkey;
  const { mutateAsync: edit } = useEditMuteList();

  useEffect(() => {
    if (!me) return;
    let busy = false;
    const check = async () => {
      if (busy) return;
      busy = true;
      try {
        const now = nowSeconds();
        for (const [pubkey, until] of Object.entries(readTempBlocks(me))) {
          if (until > now) continue;
          // Kept for the next round when the list could not be saved (offline, signer away).
          await edit({ tag: 'p', value: pubkey, muted: false }).then(() => setTempBlock(me, pubkey), () => undefined);
        }
      } finally {
        busy = false;
      }
    };
    void check();
    const timer = window.setInterval(() => void check(), 60_000);
    return () => window.clearInterval(timer);
  }, [me, edit]);

  return null;
}
