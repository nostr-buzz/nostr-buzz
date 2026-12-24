import type { NostrEvent } from '@nostrify/nostrify';

/** What the wallet page and zaps need from any wallet (Nostr Wallet Connect or the built-in Spark wallet). */
export interface WalletTx {
  id: string;
  direction: 'incoming' | 'outgoing';
  amountSats: number;
  feeSats?: number;
  description?: string;
  /** Human-readable payer message returned by the wallet. */
  message?: string;
  paymentHash?: string;
  descriptionHash?: string;
  sparkInvoice?: string;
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
  /** Addresses that pay this wallet but belong to another account, e.g. after restoring it there. */
  linkedElsewhere?(): Promise<string[]>;
  available(username: string): Promise<boolean>;
  register(username: string): Promise<string>;
  rename(previous: string, username: string): Promise<string>;
  remove(): Promise<void>;
}

export type WalletMessageRow = Pick<WalletTx, 'id' | 'direction' | 'paymentHash' | 'sparkInvoice'>;

export interface WalletPaymentOptions {
  /** Hard fee limit already approved for a Lightning payment requiring proof of settlement. */
  maxFeeSats?: number;
  /** Only for an amountless BOLT11 invoice. */
  amountSatsToSend?: number;
  /** NWC-06 metadata already shared with the recipient when requesting this invoice. */
  metadata?: { comment: string; nostr?: NostrEvent };
}

export interface WalletPaymentResult {
  paymentHash?: string;
  /** Spark transfer identifier for a payment made with a direct fallback. */
  transferId?: string;
  feeSats?: number;
  /** Exact fee for protocols which account in millisatoshis. */
  feeMsats?: number;
  preimage?: string;
  pending?: boolean;
  /** Whether the NWC payment request included the supplied recipient-shared metadata. */
  metadataSent?: boolean;
}

export interface WalletInvoiceOptions {
  expirySeconds?: number;
  descriptionHash?: string;
}

export interface SparkHoldTerms {
  sats: number;
  paymentHash: string;
  expirySeconds: number;
  description?: string;
  descriptionHash?: string;
}

export interface SparkHoldBackend {
  identity(): Promise<string>;
  create(terms: SparkHoldTerms): Promise<{ requestId: string; invoice: string }>;
  inspect(requestId: string, paymentHash: string): Promise<'settled' | 'settling' | 'accepted' | 'pending' | 'failed'>;
  claim(preimage: string): Promise<void>;
}

/** Normalized NWC-05 filters. Both ends of the creation-time interval are inclusive. */
export interface WalletHistoryQuery {
  from: number;
  until: number;
  offset: number;
  limit: number;
  unpaid: boolean;
  unpaidOutgoing: boolean;
  paymentHash?: string;
  /** The current grant's durable receipt, if it issued this hold invoice. */
  holdRequestId?(paymentHash: string): string | undefined;
  type?: 'incoming' | 'outgoing';
  signal?: AbortSignal;
}

/** NWC-05 BOLT11 record. Amounts are millisatoshis and timestamps are Unix seconds. */
export interface LightningHistoryRecord {
  type: 'incoming' | 'outgoing';
  state: 'pending' | 'settled' | 'accepted' | 'expired' | 'failed';
  payment_hash: string;
  amount: number;
  fees_paid: number;
  created_at: number;
  invoice?: string;
  description?: string;
  description_hash?: string;
  expires_at?: number;
  settled_at?: number;
  preimage?: string;
  metadata?: Record<string, unknown>;
}

export interface WalletInvoiceReference {
  sats: number;
  paymentHash: string;
  createdAt: number;
  sparkInvoice?: string;
}

export interface WalletBackend {
  kind: 'nwc' | 'spark';
  /** Shown in the UI, e.g. "Alby Hub" or "nostr.buzz wallet". */
  label: string;
  /** A Lightning address that pays this wallet, when there is one. */
  lightningAddress?: string;
  getBalance(): Promise<number>;
  getInfo?(): Promise<{ pubkey: string; blockHeight?: number; blockHash?: string }>;
  /** `pending`: sent, but the network hasn't confirmed it yet. */
  payInvoice(invoice: string, options?: WalletPaymentOptions): Promise<WalletPaymentResult>;
  saveSharedOutgoingMessage?(note: { paymentHash: string; transferId?: string; message: string }): Promise<void>;
  makeInvoice(sats: number, description?: string, options?: WalletInvoiceOptions): Promise<string>;
  holdInvoices?: SparkHoldBackend;
  listTransactions(limit?: number): Promise<WalletTx[]>;
  lookupPaymentState?(reference: WalletInvoiceReference | string, direction: WalletTx['direction']): Promise<WalletTx['status'] | undefined>;
  /** Shared payer messages for this account and wallet, indexed by the caller's transaction row ID. */
  historyMessages?(rows: WalletMessageRow[], signal?: AbortSignal): Promise<Map<string, string>>;
  listLightningTransactions?(query: WalletHistoryQuery): Promise<LightningHistoryRecord[]>;
  /** The fee for paying this invoice, when the wallet can tell before paying. */
  estimateFee?(invoice: string, amountSatsToSend?: number, requirePreimage?: boolean): Promise<number>;
  /** Live updates, for wallets that push them. Returns a function that stops them. */
  subscribe?(listener: (event: WalletEvent) => void): () => void;
  /** A Lightning address the wallet can register for the user. */
  addresses?: LightningAddressService;
  close(): Promise<void>;
}
