import { getElectrsUrl, type SparkSigner, SparkWallet as SparkSdk } from '@buildonspark/spark-sdk';
import { sha256 } from '@noble/hashes/sha2.js';

import { decodeMainnetInvoice, verifiedPreimage } from '@/lib/wallet/bolt11';
import { listSparkLightningTransactions, sparkAmountMsats, sparkSendState } from '@/lib/wallet/sparkHistory';
import { sparkHoldBackend } from './sparkHoldInvoices';
import type {
  LightningAddressService, WalletBackend, WalletEvent, WalletHistoryQuery, WalletInvoiceOptions, WalletPaymentOptions, WalletPaymentResult, WalletTx,
} from '@/lib/wallet/types';

type SdkWallet = InstanceType<typeof SparkSdk>;
type Transfer = Awaited<ReturnType<SdkWallet['getTransfers']>>['transfers'][number];
type SendResult = Awaited<ReturnType<SdkWallet['payLightningInvoice']>>;

/** Spark's account for mainnet wallets (also what earlier versions of the app used). */
const MAINNET_ACCOUNT = 1;

/** Payments people make; internal swaps that reorganize the wallet's coins are left out. */
const SHOWN_TYPES = new Set(['TRANSFER', 'PREIMAGE_SWAP', 'COOPERATIVE_EXIT', 'UTXO_SWAP']);

/** SDK errors are technical; keep the useful part. */
function friendly(error: unknown, fallback: string): Error {
  const text = error instanceof Error ? error.message : typeof error === 'string' ? error : '';
  if (/exceeds available balance|insufficient|not enough/i.test(text)) return new Error('Not enough sats in the wallet.', { cause: error });
  if (/expired/i.test(text)) return new Error('This invoice has expired.', { cause: error });
  if (/already paid|in use|duplicate/i.test(text)) return new Error('This invoice was already paid.', { cause: error });
  if (/clock|time skew/i.test(text)) return new Error("Your device's clock is off. Set it to the right time and try again.", { cause: error });
  if (/network|fetch|timeout|timed out|unavailable|connect/i.test(text)) return new Error('The wallet is offline. Check your connection.', { cause: error });
  return new Error(fallback, { cause: error });
}

/**
 * The same invoice always gets the same payment id (a UUID made from its hash), so if a send
 * is retried after a timeout, Spark finds the first attempt instead of paying twice.
 */
function paymentKey(invoice: string): string {
  const hash = sha256(new TextEncoder().encode(invoice.trim().toLowerCase()));
  hash[6] = (hash[6] & 0x0f) | 0x40;
  hash[8] = (hash[8] & 0x3f) | 0x80;
  const hex = Array.from(hash.slice(0, 16), (byte) => byte.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

/** Invoice notes are limited to 120 bytes. */
function shortMemo(text: string | undefined): string | undefined {
  if (!text) return undefined;
  let memo = text.trim();
  while (new TextEncoder().encode(memo).length > 120) memo = memo.slice(0, -1);
  return memo || undefined;
}

function describe(transfer: Transfer): string | undefined {
  const type = String(transfer.type);
  if (type === 'COOPERATIVE_EXIT') return 'Bitcoin withdrawal';
  if (type === 'UTXO_SWAP') return 'Bitcoin deposit';
  return memoOf(transfer.userRequest);
}

/** The note on a received Lightning invoice, when the transfer carries one. */
function memoOf(request: unknown): string | undefined {
  if (!request || typeof request !== 'object' || !('invoice' in request)) return undefined;
  const invoice = request.invoice;
  if (!invoice || typeof invoice !== 'object' || !('memo' in invoice)) return undefined;
  return typeof invoice.memo === 'string' && invoice.memo ? invoice.memo : undefined;
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * The built-in wallet: a self-custodial Bitcoin wallet on Spark, run by Spark's own SDK right
 * here in the browser. The recovery phrase is the wallet; nothing is stored by us.
 */
export class SparkWallet implements WalletBackend {
  readonly kind = 'spark' as const;
  readonly label = 'nostr.buzz wallet';
  /** Set by the app: name@nostr.buzz, served by our push server. */
  lightningAddress?: string;
  addresses?: LightningAddressService;
  private readonly listeners = new Set<(event: WalletEvent) => void>();
  private closed = false;

  readonly holdInvoices;

  private constructor(private readonly wallet: SdkWallet) {
    this.holdInvoices = sparkHoldBackend(wallet);
  }

  /** Opens the app account with recovery words or a signer that already holds its Spark keys. */
  static async connect(source: string | SparkSigner): Promise<SparkWallet> {
    let sdk: SdkWallet;
    try {
      const credentials = typeof source === 'string' ? { mnemonicOrSeed: source } : { signer: source };
      ({ wallet: sdk } = await SparkSdk.initialize({
        ...credentials,
        accountNumber: MAINNET_ACCOUNT,
        options: { network: 'MAINNET', signerWithPreExistingKeys: typeof source !== 'string' },
      }));
    } catch (error) {
      throw friendly(error, "The wallet couldn't be opened. Try again.");
    }
    const wallet = new SparkWallet(sdk);
    wallet.start();
    return wallet;
  }

  private emit(event: WalletEvent): void {
    for (const listener of this.listeners) listener(event);
  }

  private readonly onChanged = () => this.emit({ type: 'changed' });

  private readonly onClaimed = (transferId: string) => {
    void this.wallet.getTransfer(transferId).then(
      (transfer) => {
        // Only payments that just arrived, not the wallet's own coin swaps.
        const fresh = (transfer?.createdTime?.getTime() ?? 0) > Date.now() - 10 * 60_000;
        const sats = transfer?.valueReceivedByWallet ?? 0;
        this.emit(transfer && SHOWN_TYPES.has(String(transfer.type)) && fresh && sats > 0 ? { type: 'received', sats } : { type: 'changed' });
      },
      () => this.emit({ type: 'changed' }),
    );
  };

  private start(): void {
    this.wallet.on('transfer:claimed', this.onClaimed);
    this.wallet.on('balance:update', this.onChanged);
    this.wallet.on('deposit:confirmed', this.onChanged);
  }

  /** The wallet's public identity on Spark (what a Lightning address pays to). */
  identityPubkey(): Promise<string> {
    return this.wallet.getIdentityPublicKey();
  }

  subscribe(listener: (event: WalletEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  async getBalance(): Promise<number> {
    const { satsBalance } = await this.wallet.getBalance();
    return Number(satsBalance.available);
  }

  async getInfo() {
    const [pubkey, tip] = await Promise.all([this.identityPubkey(), this.chainTip().catch(() => undefined)]);
    return { pubkey, ...tip };
  }

  private async chainTip() {
    const response = await fetch(`${getElectrsUrl('MAINNET')}/blocks`, { signal: AbortSignal.timeout(2000), credentials: 'omit' });
    if (!response.ok) throw new Error('Could not read the Bitcoin chain tip.');
    const blocks: unknown = await response.json();
    const tip: unknown = Array.isArray(blocks) ? blocks[0] : undefined;
    if (!tip || typeof tip !== 'object' ||
        !('height' in tip) || typeof tip.height !== 'number' || !Number.isSafeInteger(tip.height) || tip.height < 0 ||
        !('id' in tip) || typeof tip.id !== 'string' || !/^[0-9a-f]{64}$/.test(tip.id)) {
      throw new Error('Invalid Bitcoin chain tip.');
    }
    return { blockHeight: tip.height, blockHash: tip.id };
  }

  private payableInvoice(invoice: string) {
    const decoded = decodeMainnetInvoice(invoice);
    if (decoded.expiresAt <= (Date.now() + 15_000) / 1000) throw new Error('This invoice has expired.');
    return decoded;
  }

  async estimateFee(invoice: string, amountSatsToSend?: number): Promise<number> {
    const decoded = this.payableInvoice(invoice);
    try {
      return await this.wallet.getLightningSendFeeEstimate({ encodedInvoice: decoded.invoice, amountSats: amountSatsToSend });
    } catch (error) {
      throw friendly(error, "This invoice can't be paid.");
    }
  }

  async payInvoice(invoice: string, options?: WalletPaymentOptions): Promise<WalletPaymentResult> {
    const maxFeeSats = options ? options.maxFeeSats : Math.ceil((await this.estimateFee(invoice)) * 1.1) + 1;
    if (!Number.isSafeInteger(maxFeeSats) || maxFeeSats < 0) throw new Error('Invalid payment fee limit.');
    const decoded = this.payableInvoice(invoice);
    let result: SendResult;
    try {
      result = await this.wallet.payLightningInvoice({
        invoice: decoded.invoice,
        maxFeeSats,
        preferSpark: !options, // A direct Spark transfer has no Lightning preimage.
        amountSatsToSend: options?.amountSatsToSend,
        transferId: paymentKey(decoded.invoice),
      });
    } catch (error) {
      // After a timeout the payment may still go through: don't call it a failure.
      const text = error instanceof Error ? `${error.name} ${error.message}` : String(error);
      if (/timeout|timed out|outcome unknown|SendOutcomeUnknown/i.test(text)) {
        throw new Error('The payment may still be going through. Check your history before trying again.', { cause: error });
      }
      throw friendly(error, 'The payment failed.');
    }

    // Paid straight to another Spark wallet: instant and free.
    if (!('encodedInvoice' in result)) return { feeSats: 0 };

    // A Lightning payment: give it a few seconds to settle.
    let request = result;
    for (let attempt = 0; attempt < 20; attempt++) {
      const state = sparkSendState(request.status);
      if (state === 'failed' || (state === 'settled' && (!options || request.paymentPreimage))) break;
      await wait(1500);
      request = (await this.wallet.getLightningSendRequest(request.id).catch(() => null)) ?? request;
    }
    const state = sparkSendState(request.status);
    if (state === 'failed') throw new Error('The payment failed. The sats stay in your wallet.');
    const feeMsats = sparkAmountMsats(request.fee);
    return {
      feeMsats,
      feeSats: feeMsats === undefined ? undefined : Math.ceil(feeMsats / 1000),
      preimage: state === 'settled' ? verifiedPreimage(request.paymentPreimage, decoded.paymentHash) : undefined,
      pending: state !== 'settled',
    };
  }

  async makeInvoice(sats: number, description?: string, options?: WalletInvoiceOptions): Promise<string> {
    try {
      const request = await this.wallet.createLightningInvoice({
        amountSats: sats,
        memo: options ? description : shortMemo(description),
        descriptionHash: options?.descriptionHash,
        expirySeconds: options?.expirySeconds ?? 3600,
      });
      return request.invoice.encodedInvoice;
    } catch (error) {
      throw friendly(error, 'Could not create an invoice.');
    }
  }

  async listTransactions(limit = 30): Promise<WalletTx[]> {
    const { transfers } = await this.wallet.getTransfers(Math.min(100, limit * 2), 0);
    return transfers
      .filter((transfer) => SHOWN_TYPES.has(String(transfer.type)))
      .slice(0, limit)
      .map((transfer) => {
        const incoming = String(transfer.transferDirection) === 'INCOMING';
        const status = String(transfer.status);
        return {
          id: transfer.id,
          direction: incoming ? 'incoming' : 'outgoing',
          amountSats: incoming ? transfer.valueReceivedByWallet : transfer.valueSentByWallet,
          description: describe(transfer),
          createdAt: Math.floor((transfer.createdTime?.getTime() ?? Date.now()) / 1000),
          status:
            status === 'TRANSFER_STATUS_COMPLETED'
              ? 'completed'
              : status === 'TRANSFER_STATUS_EXPIRED' || status === 'TRANSFER_STATUS_RETURNED'
                ? 'failed'
                : 'pending',
        };
      });
  }

  listLightningTransactions(query: WalletHistoryQuery) {
    return listSparkLightningTransactions(this.wallet, query);
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    this.listeners.clear();
    this.wallet.off('transfer:claimed', this.onClaimed);
    this.wallet.off('balance:update', this.onChanged);
    this.wallet.off('deposit:confirmed', this.onChanged);
    await this.wallet.cleanup().catch(() => undefined);
  }
}
