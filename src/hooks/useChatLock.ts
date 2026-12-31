import { useEffect, useMemo, useSyncExternalStore } from 'react';

import { useAppLock } from '@/hooks/useAppLock';
import { chatsOpen, holdChats, lockedChatsOf, subscribeChatLock } from '@/lib/chatLock';

const NONE: ReadonlySet<string> = new Set();

/** This account's locked chats on this device, and whether they are open now. */
export function useChatLock(owner: string | undefined): { locked: ReadonlySet<string>; open: boolean } {
  const read = () => lockedChatsOf(owner);
  const list = useSyncExternalStore(subscribeChatLock, read, read);
  const open = useSyncExternalStore(subscribeChatLock, chatsOpen, chatsOpen);
  // Without a PIN nothing could open them again.
  const { pin } = useAppLock();
  const usable = !!pin && list.length > 0;
  const locked = useMemo(() => (usable ? new Set(list) : NONE), [usable, list]);
  return { locked, open };
}

/** Keeps locked chats open while `active`: one of them is on screen. */
export function useHoldChats(active: boolean) {
  useEffect(() => (active ? holdChats() : undefined), [active]);
}
