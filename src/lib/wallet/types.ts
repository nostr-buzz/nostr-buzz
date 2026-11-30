/** What the wallet page and zaps need from any wallet (Nostr Wallet Connect or the built-in Spark wallet). */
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

/** Something changed in the wallet: a payment came in, went out, or a sync finished. */
export type WalletEvent = { type: 'changed' } | { type: 'received'; sats: number };

/** A Lightning address the wallet can register for the user. */
export interface LightningAddressService {
  domain: string;
  /** The name the user already holds on this domain, if any. */
  ownedName(): Promise<string | undefined>;
  get(): Promise<string | undefined>;
  available(username: string): Promise<boolean>;
  register(username: string): Promise<string>;
  remove(): Promise<void>;
}

export interface WalletPaymentOptions {
  /** Hard fee limit already approved for a Lightning payment requiring proof of settlement. */
  maxFeeSats: number;
  /** Only for an amountless BOLT11 invoice. */
  amountSatsToSend?: number;
}

export interface WalletPaymentResult {
  feeSats?: number;
  /** Exact fee for protocols which account in millisatoshis. */
  feeMsats?: number;
  preimage?: string;
  pending?: boolean;
}

export interface WalletInvoiceOptions {
  expirySeconds?: number;
  descriptionHash?: string;
}

export interface WalletBackend {
  kind: 'nwc' | 'spark';
  /** Shown in the UI, e.g. "Alby Hub" or "nostr.buzz wallet". */
  label: string;
  /** A Lightning address that pays this wallet, when there is one. */
  lightningAddress?: string;
  getBalance(): Promise<number>;
  getInfo?(): Promise<{ pubkey: string; blockHeight: number; blockHash: string }>;
  /** `pending`: sent, but the network hasn't confirmed it yet. */
  payInvoice(invoice: string, options?: WalletPaymentOptions): Promise<WalletPaymentResult>;
  makeInvoice(sats: number, description?: string, options?: WalletInvoiceOptions): Promise<string>;
  listTransactions(limit?: number): Promise<WalletTx[]>;
  /** The fee for paying this invoice, when the wallet can tell before paying. */
  estimateFee?(invoice: string, amountSatsToSend?: number): Promise<number>;
  /** Live updates, for wallets that push them. Returns a function that stops them. */
  subscribe?(listener: (event: WalletEvent) => void): () => void;
  /** A Lightning address the wallet can register for the user. */
  addresses?: LightningAddressService;
  close(): Promise<void>;
}
