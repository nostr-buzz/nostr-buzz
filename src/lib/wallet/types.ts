/** What the wallet page and zaps need from any wallet (Nostr Wallet Connect or the built-in Breez wallet). */
export interface WalletTx {
  id: string;
  direction: 'incoming' | 'outgoing';
  amountSats: number;
  feeSats?: number;
  description?: string;
  /** Unix seconds. */
  createdAt: number;
  status: 'completed' | 'pending' | 'failed';
}

export interface WalletBackend {
  kind: 'nwc' | 'spark';
  /** Shown in the UI, e.g. "Alby Hub" or "nostr.buzz wallet". */
  label: string;
  /** A Lightning address that pays this wallet, when there is one. */
  lightningAddress?: string;
  getBalance(): Promise<number>;
  payInvoice(invoice: string): Promise<{ feeSats?: number }>;
  makeInvoice(sats: number, description?: string): Promise<string>;
  listTransactions(limit?: number): Promise<WalletTx[]>;
  close(): Promise<void>;
}
