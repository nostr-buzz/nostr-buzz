import { useSyncExternalStore } from 'react';

import { isLocked, lockConfig, subscribeLock } from '@/lib/appLock';

/** Whether the app is locked now, and the lock's settings (undefined when it is off). */
export function useAppLock() {
  // Read through the store: called on their own, the React Compiler would keep the first answer.
  const locked = useSyncExternalStore(subscribeLock, isLocked, isLocked);
  const config = useSyncExternalStore(subscribeLock, lockConfig, lockConfig);
  return { locked, config };
}
