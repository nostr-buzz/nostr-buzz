import { useEffect, useState, useSyncExternalStore } from 'react';

import { type LiveShare, liveShares, type LiveState, liveStates } from '@/lib/dm/liveLocation';
import type { Rumor } from '@/lib/dm/types';

/** Unix seconds, brought up to date every few seconds while `active`. */
export function useNow(active = true, everyMs = 5000): number {
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => setNow(Math.floor(Date.now() / 1000)), everyMs);
    return () => clearInterval(timer);
  }, [active, everyMs]);
  return now;
}

/** The newest place of every live location seen since the app opened. */
export function useLiveStates(): ReadonlyMap<string, LiveState> {
  return useSyncExternalStore(liveStates.subscribe, liveStates.getSnapshot);
}

export function useLiveState(message: Pick<Rumor, 'id' | 'pubkey'>): LiveState | undefined {
  const read = () => liveStates.of(liveStates.getSnapshot(), message);
  return useSyncExternalStore(liveStates.subscribe, read);
}

/** What this device is sharing now. */
export function useLiveShares(owner: string | undefined): readonly LiveShare[] {
  return useSyncExternalStore(liveShares.subscribe, () => liveShares.get(owner));
}
