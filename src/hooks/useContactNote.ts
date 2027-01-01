import { useCallback, useSyncExternalStore } from 'react';

import { contactNotes, subscribeContactNotes } from '@/lib/contactNotes';
import { allNicknames, nicknameOf, subscribeNicknames } from '@/lib/nicknames';

/** The user's own name and note for this person, and whether they compared codes. */
export function useContactNote(pubkey: string | undefined) {
  const read = useCallback(() => (pubkey ? contactNotes().get(pubkey) : undefined), [pubkey]);
  return useSyncExternalStore(subscribeContactNotes, read, read);
}

/** Only the name. */
export function useNickname(pubkey: string | undefined): string | undefined {
  const read = useCallback(() => (pubkey ? nicknameOf(pubkey) : undefined), [pubkey]);
  return useSyncExternalStore(subscribeNicknames, read, read);
}

/** All of them, by pubkey. */
export const useNicknames = () => useSyncExternalStore(subscribeNicknames, allNicknames, allNicknames);
