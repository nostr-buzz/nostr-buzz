import { useNostr } from '@nostrify/react';
import { useNostrLogin } from '@nostrify/react/login';
import { useQueries, useQueryClient } from '@tanstack/react-query';
import type { NostrEvent, NostrMetadata } from '@nostrify/nostrify';

import { authorOptions } from '@/hooks/useAuthor';
import { useDiscoveryRelays } from '@/hooks/useDMRelays';

export interface Account {
  id: string;
  pubkey: string;
  event?: NostrEvent;
  metadata: NostrMetadata;
}

export function useLoggedInAccounts() {
  const { nostr } = useNostr();
  const { logins, setLogin, removeLogin } = useNostrLogin();
  const client = useQueryClient();
  const relays = useDiscoveryRelays();
  const profiles = useQueries({ queries: logins.map(login => authorOptions(client, nostr, login.pubkey, relays)) });
  const authors: Account[] = logins.map(({ id, pubkey }, index) => ({ id, pubkey, metadata: {}, ...profiles[index].data }));
  return {
    authors,
    currentUser: authors[0],
    otherUsers: authors.slice(1),
    isLoading: profiles[0]?.isLoading ?? false,
    setLogin,
    removeLogin,
  };
}
