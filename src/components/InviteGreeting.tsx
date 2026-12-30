import { useEffect, useEffectEvent } from 'react';

import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useDM } from '@/hooks/useDM';
import { takeGreeting } from '@/lib/invites';

/** A new account that came with an invite says hello to whoever sent it, once. */
export function InviteGreeting() {
  const { user } = useCurrentUser();
  const { answerInvite } = useDM();
  const me = user?.pubkey;
  const greet = useEffectEvent((pubkey: string) => {
    const invite = takeGreeting(pubkey);
    // If it can't be delivered now, the chat keeps it and tries again.
    if (invite) void answerInvite(invite.pubkey, invite.code).catch((error: unknown) => console.warn('Could not answer the invite', error));
  });
  useEffect(() => {
    if (me) greet(me);
  }, [me]);
  return null;
}
