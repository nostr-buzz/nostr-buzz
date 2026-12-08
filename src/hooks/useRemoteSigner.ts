import { useMemo, useSyncExternalStore } from 'react';

import { parseSignerState, signerSnapshot, subscribeSigner, type SignerState } from '@/lib/remoteSigner';

/** The account's remote signer (connected apps and their permissions), kept current across tabs. */
export function useRemoteSigner(account: string | undefined): SignerState | undefined {
  const raw = useSyncExternalStore(subscribeSigner, () => signerSnapshot(account), () => null);
  return useMemo(() => parseSignerState(raw), [raw]);
}
