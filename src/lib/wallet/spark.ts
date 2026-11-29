import type { WalletBackend } from '@/lib/wallet/types';

/** The built-in wallet (Breez SDK, Spark). Filled in by the next step. */
export const SparkWallet = {
  async connect(_mnemonic: string): Promise<WalletBackend> {
    throw new Error('The built-in wallet is not available yet.');
  },
};
