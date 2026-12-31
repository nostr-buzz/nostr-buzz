import { useEffect, useState, useSyncExternalStore } from 'react';

import { biometricsAvailable, isLocked, lockConfig, pinConfig, subscribeLock } from '@/lib/appLock';

/** Whether the app is locked now, and the lock's settings (undefined when it is off). */
export function useAppLock() {
  // Read through the store: called on their own, the React Compiler would keep the first answer.
  const locked = useSyncExternalStore(subscribeLock, isLocked, isLocked);
  const config = useSyncExternalStore(subscribeLock, lockConfig, lockConfig);
  /** The PIN of the app lock, or of locked chats when only they have one. */
  const pin = useSyncExternalStore(subscribeLock, pinConfig, pinConfig);
  return { locked, config, pin };
}

/** Whether this device can check a face or fingerprint. */
export function useBiometricsAvailable() {
  const [available, setAvailable] = useState(false);
  useEffect(() => {
    let live = true;
    void biometricsAvailable().then((yes) => {
      if (live) setAvailable(yes);
    });
    return () => { live = false; };
  }, []);
  return available;
}
