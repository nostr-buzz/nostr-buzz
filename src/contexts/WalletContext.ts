import { createContext } from 'react';

import type { WalletScan } from '@/lib/qr';
import type { WalletBackend } from '@/lib/wallet/types';

export type WalletKind = 'nwc' | 'spark';

export interface WalletContextValue {
  /** Which wallet is saved for this account (known without unlocking it). */
  configured: WalletKind | null;
  backend: WalletBackend | null;
  /** Storage instance that was opened for the active Spark backend. */
  sparkInstance?: string;
  /** One-time handoff from the chat scanner, in memory for this account only. */
  incomingScan?: WalletScan;
  setIncomingScan: (scan: WalletScan | undefined) => void;
  status: 'idle' | 'connecting' | 'ready' | 'error';
  error?: string;
  /** Unlock and connect the saved wallet (no-op when already connected). */
  connect(): Promise<WalletBackend>;
  /** Save and connect a Nostr Wallet Connect string (it is tested first). */
  connectNwc(uri: string, signal: AbortSignal): Promise<void>;
  /** Open the built-in wallet for a recovery phrase (a new one, or one being restored), then save it. */
  createSpark(mnemonic: string): Promise<WalletBackend>;
  /** The built-in wallet's recovery phrase, for a backup. */
  recoveryPhrase(): Promise<string>;
  /** Forget the wallet on this device. */
  disconnect(): Promise<void>;
}

export const WalletContext = createContext<WalletContextValue | undefined>(undefined);
