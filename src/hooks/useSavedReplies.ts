import { useCallback, useSyncExternalStore } from 'react';

import { savedReplies, subscribeSavedReplies } from '@/lib/savedReplies';

/** The account's saved replies, newest first. */
export function useSavedReplies(owner: string) {
  const read = useCallback(() => savedReplies(owner), [owner]);
  return useSyncExternalStore(subscribeSavedReplies, read, read);
}
