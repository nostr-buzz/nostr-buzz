import { createContext, useContext } from 'react';

import type { SparkConnection } from '@/lib/wallet/sparkConnections';

export interface SparkConnections {
  connections: readonly SparkConnection[];
  available: boolean;
  create(name: string, allowPayments: boolean): Promise<string>;
  revoke(id: string): void;
}

export const SparkConnectionsContext = createContext<SparkConnections | undefined>(undefined);

export function useSparkConnections() {
  const value = useContext(SparkConnectionsContext);
  if (!value) throw new Error('Wallet provider is missing.');
  return value;
}
