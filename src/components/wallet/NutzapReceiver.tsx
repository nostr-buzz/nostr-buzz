import { useNostr } from '@nostrify/react';
import { useEffect } from 'react';

import { useCashuEngine, useHasCashuHere } from '@/hooks/useCashu';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useToast } from '@/hooks/useToast';
import { NUTZAP } from '@/lib/cashu/nip60';
import { tf } from '@/lib/i18n';

/**
 * Nutzaps sent to the account go into its ecash wallet while the app is open, on devices where
 * that wallet has been opened (so others never decrypt anything for it).
 */
export function NutzapReceiver() {
  const here = useHasCashuHere();
  const { user } = useCurrentUser();
  return here && user ? <Receiver key={user.pubkey} pubkey={user.pubkey} /> : null;
}

function Receiver({ pubkey }: { pubkey: string }) {
  const { nostr } = useNostr();
  const { run } = useCashuEngine();
  const { toast } = useToast();

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let running = false;
    let again = false;
    const schedule = (delay: number) => {
      clearTimeout(timer);
      timer = setTimeout(() => void redeem(), delay);
    };
    const redeem = async () => {
      if (running) {
        again = true;
        return;
      }
      running = true;
      try {
        const result = await run((engine, ctx) => engine.redeemNutzaps(ctx));
        if (result.received > 0 && !signal.aborted) toast({ title: tf('Received {sats} sats ⚡', { sats: result.received.toLocaleString() }) });
      } catch {
        // A mint or the relays are away: tried again on the next nutzap or round.
      } finally {
        running = false;
        if (again && !signal.aborted) {
          again = false;
          schedule(5000);
        }
      }
    };

    // Once the app has settled, then on each new nutzap, and every 15 minutes in case one was missed.
    schedule(5000);
    const round = setInterval(() => schedule(0), 15 * 60_000);
    void (async () => {
      try {
        const since = Math.floor(Date.now() / 1000);
        for await (const message of nostr.req([{ kinds: [NUTZAP], '#p': [pubkey], since }], { signal })) {
          if (message[0] === 'EVENT') schedule(2000);
        }
      } catch {
        // Closed: the rounds above still pick nutzaps up.
      }
    })();
    return () => {
      controller.abort();
      clearTimeout(timer);
      clearInterval(round);
    };
  }, [pubkey, nostr, run, toast]);

  return null;
}
