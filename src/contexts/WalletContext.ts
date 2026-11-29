import { createContext } from 'react';

import type { WalletBackend } from '@/lib/wallet/types';

export type WalletKind = 'nwc' | 'spark';

export interface WalletContextValue {
  /** Which wallet is saved for this account (known without unlocking it). */
  configured: WalletKind | null;
  backend: WalletBackend | null;
  status: 'idle' | 'connecting' | 'ready' | 'error';
  error?: string;
  /** Unlock and connect the saved wallet (no-op when already connected). */
  connect(): Promise<WalletBackend>;
  /** Save and connect a Nostr Wallet Connect string (it is tested first). */
  connectNwc(uri: string): Promise<void>;
  /** Forget the wallet on this device. */
  disconnect(): Promise<void>;
}

export const WalletContext = createContext<WalletContextValue | undefined>(undefined);
