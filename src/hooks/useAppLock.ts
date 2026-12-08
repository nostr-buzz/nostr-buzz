import { useSyncExternalStore } from 'react';

import { isLocked, lockConfig, lockVersion, subscribeLock } from '@/lib/appLock';

/** Whether the app is locked now, and the lock's settings (undefined when it is off). */
export function useAppLock() {
  useSyncExternalStore(subscribeLock, lockVersion, lockVersion);
  return { locked: isLocked(), config: lockConfig() };
}
