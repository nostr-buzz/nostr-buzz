import { useNostrLogin } from '@nostrify/react/login';
import { nip19 } from 'nostr-tools';
import { useMemo } from 'react';

import { toHex } from '@/lib/groups/groups';

/** The secret key of an nsec login (already stored on this device), as hex. */
export function useLocalSecret(me: string | undefined): string | undefined {
  const { logins } = useNostrLogin();
  return useMemo(() => {
    const login = logins[0];
    if (!me || !login || login.pubkey !== me || login.type !== 'nsec') return undefined;
    try {
      const decoded = nip19.decode(login.data.nsec);
      return decoded.type === 'nsec' ? toHex(decoded.data) : undefined;
    } catch {
      return undefined;
    }
  }, [logins, me]);
}
