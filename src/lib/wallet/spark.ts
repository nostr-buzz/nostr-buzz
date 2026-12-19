import { decodeSparkAddress, getElectrsUrl, type SparkSigner, SparkWallet as SparkSdk } from '@buildonspark/spark-sdk';
import type { LightningReceiveRequest, LightningSendRequest } from '@buildonspark/spark-sdk/types';
import { sha256 } from '@noble/hashes/sha2.js';
import { hex } from '@scure/base';
import { type NostrEvent, nip57 } from 'nostr-tools';

import { decodeMainnetInvoice, readHistoryInvoice, verifiedPreimage } from '@/lib/wallet/bolt11';
import { listSparkLightningTransactions, sparkAmountMsats, sparkSendState } from '@/lib/wallet/sparkHistory';
import { sparkHoldBackend } from './sparkHoldInvoices';
import type { SharedHistoryLookup } from './sparkSharedHistory';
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
  if (/already[ _-](?:paid|settled)/i.test(text)) return new Error('This invoice was already paid.', { cause: error });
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

function trimmedText(value: unknown): string | undefined {
  return typeof value === 'string' ? value.trim() || undefined : undefined;
}

function parseMemoJson(text: string): unknown {
  if (!/^[{["]/.test(text.trimStart())) return;
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function invoiceMemo(raw: string | undefined, amount: number, descriptionHash?: string): Pick<WalletTx, 'message' | 'description'> {
  if (typeof raw !== 'string') return {};
  const text = raw.trim();
  if (!text) return {};
  const data = parseMemoJson(text);
  if (!data || typeof data !== 'object') {
    if (typeof data === 'string' && typeof parseMemoJson(data) === 'object') return {};
    const literal = typeof data === 'string' ? data.trim() : text;
    if (/^(?:[\da-f]{64}|(?:lightning:)?ln(?:bc|tb|bcrt)\w+|(?:spark|sp)1\w+)$/i.test(literal)) return {};
    return { description: text };
  }
  try {
    // Some providers retain the LNURL metadata or signed request as the invoice memo.
    if (descriptionHash && hex.encode(sha256(new TextEncoder().encode(raw))) !== descriptionHash) return {};
    if (Array.isArray(data)) return { description: trimmedText(data.find(entry => Array.isArray(entry) && entry[0] === 'text/plain')?.[1]) };
    if (!('kind' in data) || data.kind !== 9734 || nip57.validateZapRequest(raw) !== null) return {};
    const { tags, content } = data as NostrEvent;
    const amounts = tags.filter(([t]) => t === 'amount');
    if (tags.filter(([t]) => t === 'p').length === 1 && tags.filter(([t]) => t === 'e').length <= 1 &&
        (amounts.length === 0 || (amounts.length === 1 && amounts[0][1] === String(amount)))) return { message: trimmedText(content) };
  } catch { /* Unrecognized structured memos are omitted from the activity feed. */ }
  return {};
}

function sparkInvoiceDetails(encoded?: string) {
  if (!encoded) return;
  try {
    const fields = decodeSparkAddress(encoded, 'MAINNET').sparkInvoiceFields;
    if (fields?.paymentType?.type === 'sats') {
      const { description } = invoiceMemo(fields.memo, (fields.paymentType.amount ?? 0) * 1000);
      return { sparkInvoice: encoded.toLowerCase(), description };
    }
  } catch {
    // Old transfers can carry a plain address or an unrecognized fallback.
  }
}

/** A per-payment Spark invoice carried by the signed BOLT11. The two amounts must agree. */
function directPayment(terms: ReturnType<typeof decodeMainnetInvoice>, amountSatsToSend?: number) {
  const encoded = terms.sparkInvoice;
  if (!encoded || !isMainnetSparkInvoice(encoded)) return;
  const fields = decodeSparkAddress(encoded, 'MAINNET').sparkInvoiceFields;
  const sats = terms.msats ? terms.msats / 1000 : amountSatsToSend;
  if (!sats || !Number.isSafeInteger(sats) || sats < 0 || fields?.paymentType?.type !== 'sats' ||
      (fields.paymentType.amount ?? 0) !== terms.msats / 1000 || (terms.msats && amountSatsToSend !== undefined)) {
    throw new Error('The Spark invoice amount does not match the payment request.');
  }
  if (fields.expiryTime && fields.expiryTime.getTime() <= Date.now()) throw new Error('This Spark invoice has expired.');
  return { invoice: encoded, amount: BigInt(sats), transferId: paymentKey(terms.invoice) };
}

// The Spark SDK's own grouping (its send-outcome service): from these on the sender is committed.
const SENDER_COMMITTED = new Set(['TRANSFER_STATUS_SENDER_KEY_TWEAKED', 'TRANSFER_STATUS_RECEIVER_KEY_TWEAK_LOCKED',
  'TRANSFER_STATUS_RECEIVER_KEY_TWEAK_APPLIED', 'TRANSFER_STATUS_RECEIVER_KEY_TWEAKED', 'TRANSFER_STATUS_RECEIVER_REFUND_SIGNED',
  'TRANSFER_STATUS_COMPLETED']);

/**
 * What a direct Spark transfer's status means for the payer. Once the sender's key is tweaked the
 * sats have left this wallet, and a transfer for a Spark invoice carries no expiry that would
 * bring them back: it is paid at once, and the recipient's wallet claims it when it is next
 * online. Before that point the outcome is not known yet. Returned or expired: it never left.
 */
export function directTransferOutcome(status: unknown): 'paid' | 'pending' | 'failed' {
  const text = String(status);
  if (SENDER_COMMITTED.has(text)) return 'paid';
  return text === 'TRANSFER_STATUS_RETURNED' || text === 'TRANSFER_STATUS_EXPIRED' ? 'failed' : 'pending';
}

function isMainnetSparkInvoice(value: string): value is `spark1${string}` {
  return value.startsWith('spark1');
}

function historyDetails(transfer: Transfer): Pick<WalletTx, 'paymentHash' | 'descriptionHash' | 'sparkInvoice' | 'description' | 'message'> {
  if (transfer.type === 'COOPERATIVE_EXIT') return { description: 'Bitcoin withdrawal' };
  if (transfer.type === 'UTXO_SWAP') return { description: 'Bitcoin deposit' };
  const direct = sparkInvoiceDetails(transfer.sparkInvoice);
  const request = transfer.userRequest;
  if (!request || transfer.type !== 'PREIMAGE_SWAP') return direct ?? {};
  // Omit<UserRequestType, 'transfer'> in the SDK erases the variant-specific fields.
  const received = transfer.transferDirection === 'INCOMING' && 'invoice' in request && (!request.typename || request.typename === 'LightningReceiveRequest')
    ? (request as LightningReceiveRequest) : undefined;
  const sent = transfer.transferDirection === 'OUTGOING' && 'encodedInvoice' in request && (!request.typename || request.typename === 'LightningSendRequest')
    ? (request as LightningSendRequest) : undefined;
  const encoded = received?.invoice?.encodedInvoice ?? sent?.encodedInvoice;
  const invoice = encoded ? readHistoryInvoice(encoded) : undefined;
  const reported = received?.invoice?.paymentHash;
  const hash = reported && /^[a-f\d]{64}$/i.test(reported) ? reported.toLowerCase() : undefined;
  if (invoice && hash && invoice.paymentHash !== hash) return { ...direct, paymentHash: hash };
  const fallback = direct ?? sparkInvoiceDetails(received?.sparkInvoice ?? invoice?.sparkInvoice);
  const amount = invoice?.msats || (transfer.transferDirection === 'INCOMING' ? transfer.valueReceivedByWallet : transfer.valueSentByWallet) * 1000;
  const terms = invoiceMemo(invoice?.description, amount);
  const memo = invoiceMemo(received?.invoice?.memo, amount, invoice?.descriptionHash);
  return {
    ...fallback,
    paymentHash: invoice?.paymentHash ?? hash,
    descriptionHash: invoice?.description === undefined ? invoice?.descriptionHash : undefined,
    message: terms.message ?? memo.message,
    description: terms.description ?? memo.description ?? fallback?.description,
  };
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

  /** The wallet's signature of a text (hex, r then s), to show a server who holds this wallet. */
  signWithIdentity(text: string): Promise<string> {
    return this.wallet.signMessageWithIdentityKey(text, true);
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

  async estimateFee(invoice: string, amountSatsToSend?: number, requirePreimage = false): Promise<number> {
    const decoded = this.payableInvoice(invoice);
    try {
      if (!requirePreimage && directPayment(decoded, amountSatsToSend)) return 0;
      return await this.wallet.getLightningSendFeeEstimate({ encodedInvoice: decoded.invoice, amountSats: amountSatsToSend });
    } catch (error) {
      throw friendly(error, "This invoice can't be paid.");
    }
  }

  async payInvoice(invoice: string, options?: WalletPaymentOptions): Promise<WalletPaymentResult> {
    const approvedFee = options?.maxFeeSats;
    const requirePreimage = approvedFee !== undefined;
    const decoded = this.payableInvoice(invoice);
    let result: SendResult;
    let submitted = false;
    try {
      const direct = !requirePreimage && directPayment(decoded, options?.amountSatsToSend);
      if (direct) {
        // Submit only the per-invoice transfer. A failed or uncertain Spark send must never start another payment.
        submitted = true;
        const response = await this.wallet.fulfillSparkInvoice([direct]);
        const failure = response.invalidInvoices[0] ?? response.satsTransactionErrors[0];
        if (failure) throw failure.error;
        const transfer = response.satsTransactionSuccess.find(entry => entry.invoice === direct.invoice)?.transferResponse;
        if (!transfer?.id) throw new Error('Spark payment outcome unknown. Check wallet activity.');
        return { feeSats: 0, feeMsats: 0, transferId: transfer.id, paymentHash: decoded.paymentHash,
          ...this.directOutcome(transfer.status) };
      }
      const maxFeeSats = approvedFee ?? Math.ceil((await this.estimateFee(invoice, options?.amountSatsToSend)) * 1.1) + 1;
      if (!Number.isSafeInteger(maxFeeSats) || maxFeeSats < 0) throw new Error('Invalid payment fee limit.');
      submitted = true;
      result = await this.wallet.payLightningInvoice({
        invoice: decoded.invoice,
        maxFeeSats,
        preferSpark: !requirePreimage, // A direct Spark transfer has no Lightning preimage.
        amountSatsToSend: options?.amountSatsToSend,
        transferId: paymentKey(decoded.invoice),
      });
    } catch (error) {
      // After a timeout the payment may still go through: don't call it a failure.
      const text = error instanceof Error ? `${error.name} ${error.message}` : String(error);
      if (submitted && /timeout|timed out|outcome unknown|SendOutcomeUnknown|in use|duplicate|in progress|network|fetch|unavailable|connection/i.test(text)) {
        throw new Error('The payment may still be going through. Check your history before trying again.', { cause: error });
      }
      throw friendly(error, 'The payment failed.');
    }

    // Paid straight to another Spark wallet: instant and free.
    if (!('encodedInvoice' in result)) return { feeSats: 0, transferId: result.id, paymentHash: decoded.paymentHash,
      ...this.directOutcome(result.status) };

    // A Lightning payment: give it a few seconds to settle.
    let request = result;
    for (let attempt = 0; attempt < 20; attempt++) {
      const state = sparkSendState(request.status);
      if (state === 'failed' || (state === 'settled' && (!requirePreimage || request.paymentPreimage))) break;
      await wait(1500);
      request = (await this.wallet.getLightningSendRequest(request.id).catch(() => null)) ?? request;
    }
    const state = sparkSendState(request.status);
    if (state === 'failed') throw new Error('The payment failed. The sats stay in your wallet.');
    const feeMsats = sparkAmountMsats(request.fee);
    return {
      transferId: request.transfer?.sparkId,
      paymentHash: decoded.paymentHash,
      feeMsats,
      feeSats: feeMsats === undefined ? undefined : Math.ceil(feeMsats / 1000),
      preimage: state === 'settled' ? verifiedPreimage(request.paymentPreimage, decoded.paymentHash) : undefined,
      pending: state !== 'settled',
    };
  }

  private directOutcome(status: unknown): Pick<WalletPaymentResult, 'pending'> {
    const outcome = directTransferOutcome(status);
    if (outcome === 'failed') throw new Error('The payment failed. The sats stay in your wallet.');
    return { pending: outcome === 'pending' };
  }

  async makeInvoice(sats: number, description?: string, options?: WalletInvoiceOptions): Promise<string> {
    try {
      const request = await this.wallet.createLightningInvoice({
        amountSats: sats,
        includeSparkInvoice: true,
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
    // Older payments come page by page: the wallet gives at most 100 transfers at a time.
    const size = Math.min(100, limit * 2);
    const shown = new Map<string, Awaited<ReturnType<typeof this.wallet.getTransfers>>['transfers'][number]>();
    for (let offset = 0; shown.size < limit && offset < 2000; offset += size) {
      const { transfers } = await this.wallet.getTransfers(size, offset);
      for (const transfer of transfers) if (SHOWN_TYPES.has(String(transfer.type))) shown.set(transfer.id, transfer);
      if (transfers.length < size) break;
    }
    return [...shown.values()]
      .slice(0, limit)
      .map((transfer) => {
        const incoming = String(transfer.transferDirection) === 'INCOMING';
        const status = String(transfer.status);
        return {
          id: transfer.id,
          direction: incoming ? 'incoming' : 'outgoing',
          amountSats: incoming ? transfer.valueReceivedByWallet : transfer.valueSentByWallet,
          feeSats: transfer.type === 'TRANSFER' ? 0 : undefined,
          ...historyDetails(transfer),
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

  listLightningTransactions(query: WalletHistoryQuery, lookup?: SharedHistoryLookup) {
    return listSparkLightningTransactions(this.wallet, query, lookup);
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
