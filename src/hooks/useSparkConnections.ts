import { createContext, useContext } from 'react';

import type { SparkAccess, SparkConnection } from '@/lib/wallet/sparkConnections';
import type { PairingStatus } from '@/lib/wallet/sparkMobilePairing';

export interface SparkConnections {
  connections: readonly SparkConnection[];
  available: boolean;
  create(name: string, access: SparkAccess): Promise<string>;
  preparePairing(id: string, signal: AbortSignal, onStatus: (status: PairingStatus) => void): Promise<void>;
  updateAccess(id: string, change: Partial<SparkAccess>): Promise<void>;
  revoke(id: string): Promise<void>;
}

export const SparkConnectionsContext = createContext<SparkConnections | undefined>(undefined);

export function useSparkConnections() {
  const value = useContext(SparkConnectionsContext);
  if (!value) throw new Error('Wallet provider is missing.');
  return value;
}
