import { useEffect } from 'react';

/**
 * Keep the screen on while `active`. The system drops the lock whenever the page is hidden,
 * so it is taken again each time the page comes back.
 */
export function useWakeLock(active: boolean): void {
  useEffect(() => {
    if (!active || !('wakeLock' in navigator)) return;
    let lock: WakeLockSentinel | undefined;
    let stopped = false;
    let asking = false;

    const acquire = () => {
      if (stopped || asking || document.visibilityState !== 'visible' || (lock && !lock.released)) return;
      asking = true;
      navigator.wakeLock
        .request('screen')
        .then((sentinel) => {
          if (stopped) void sentinel.release().catch(() => undefined);
          else lock = sentinel;
        })
        .catch(() => undefined)
        .finally(() => {
          asking = false;
        });
    };

    acquire();
    document.addEventListener('visibilitychange', acquire);
    return () => {
      stopped = true;
      document.removeEventListener('visibilitychange', acquire);
      void lock?.release().catch(() => undefined);
    };
  }, [active]);
}
