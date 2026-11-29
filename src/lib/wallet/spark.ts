import initBreez, { type BreezSdk, connect, defaultConfig, type Payment, type SdkEvent } from '@breeztech/breez-sdk-spark/web';

import { BREEZ_API_KEY, BREEZ_LNURL_DOMAIN, SPARK_NETWORK } from '@/lib/wallet/sparkConfig';
import type { LightningAddressService, WalletBackend, WalletEvent, WalletTx } from '@/lib/wallet/types';

let engine: Promise<void> | undefined;

/** Loads the WebAssembly engine once per page. */
function loadEngine(): Promise<void> {
  engine ??= initBreez().catch((error: unknown) => {
    engine = undefined;
    throw new Error("The wallet engine couldn't load. Check your connection and try again.", { cause: error });
  });
  return engine;
}

/** SDK errors are technical; keep the useful part. */
function friendly(error: unknown, fallback: string): Error {
  const text = error instanceof Error ? error.message : typeof error === 'string' ? error : '';
  if (/insufficient|not enough/i.test(text)) return new Error('Not enough sats in the wallet.', { cause: error });
  if (/expired/i.test(text)) return new Error('This invoice has expired.', { cause: error });
  if (/already paid|duplicate/i.test(text)) return new Error('This invoice was already paid.', { cause: error });
  if (/network|fetch|timeout|timed out|connect/i.test(text)) return new Error('The wallet is offline. Check your connection.', { cause: error });
  return new Error(fallback, { cause: error });
}

/**
 * The same invoice always gets the same payment id (a UUID made from its hash), so if a send
 * is retried after a timeout, the SDK finds the first attempt instead of paying twice.
 */
async function paymentKey(invoice: string): Promise<string> {
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(invoice.trim().toLowerCase())));
  hash[6] = (hash[6] & 0x0f) | 0x40;
  hash[8] = (hash[8] & 0x3f) | 0x80;
  const hex = Array.from(hash.slice(0, 16), (byte) => byte.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

function describe(payment: Payment): string | undefined {
  const details = payment.details;
  if (!details) return undefined;
  if (details.type === 'lightning') return details.description || details.lnurlPayInfo?.lnAddress || undefined;
  if (details.type === 'deposit') return 'Bitcoin deposit';
  if (details.type === 'withdraw') return 'Bitcoin withdrawal';
  return undefined;
}

/**
 * The built-in wallet: a self-custodial Bitcoin wallet on Spark, run by the Breez SDK right
 * here in the browser. No node, no server of ours. The recovery phrase is the wallet.
 */
export class SparkWallet implements WalletBackend {
  readonly kind = 'spark' as const;
  readonly label = 'nostr.buzz wallet';
  lightningAddress?: string;
  readonly addresses?: LightningAddressService;
  private readonly listeners = new Set<(event: WalletEvent) => void>();
  private listenerId?: string;
  private closed = false;

  private constructor(
    private readonly sdk: BreezSdk,
    lnurlDomain: string | undefined,
  ) {
    if (lnurlDomain) {
      this.addresses = {
        domain: lnurlDomain,
        get: async () => {
          const info = await this.sdk.getLightningAddress();
          this.lightningAddress = info?.lightningAddress;
          return this.lightningAddress;
        },
        available: (username) => this.sdk.checkLightningAddressAvailable({ username }),
        register: async (username) => {
          try {
            const info = await this.sdk.registerLightningAddress({ username, description: `Pay ${username} on nostr.buzz` });
            this.lightningAddress = info.lightningAddress;
            return info.lightningAddress;
          } catch (error) {
            throw friendly(error, 'This name could not be registered. Try another one.');
          }
        },
        remove: async () => {
          await this.sdk.deleteLightningAddress();
          this.lightningAddress = undefined;
        },
      };
    }
  }

  /** Opens (or creates) the wallet for this recovery phrase. */
  static async connect(mnemonic: string, storageName: string): Promise<SparkWallet> {
    await loadEngine();
    const config = defaultConfig(SPARK_NETWORK);
    if (BREEZ_API_KEY) config.apiKey = BREEZ_API_KEY;
    if (BREEZ_LNURL_DOMAIN && SPARK_NETWORK === 'mainnet') config.lnurlDomain = BREEZ_LNURL_DOMAIN;
    // Pay other Spark wallets directly when an invoice allows it: instant and free.
    config.preferSparkOverLightning = true;
    let sdk: BreezSdk;
    try {
      sdk = await connect({ config, seed: { type: 'mnemonic', mnemonic }, storageDir: storageName });
    } catch (error) {
      if (error instanceof Error && /api key/i.test(error.message)) throw new Error('The built-in wallet is not set up on this site yet.', { cause: error });
      throw friendly(error, "The wallet couldn't be opened. Try again.");
    }
    const wallet = new SparkWallet(sdk, config.lnurlDomain);
    await wallet.start();
    return wallet;
  }

  private async start(): Promise<void> {
    this.listenerId = await this.sdk.addEventListener({ onEvent: (event) => this.onEvent(event) });
    // The address is nice to show right away, but the wallet works without it.
    await this.addresses?.get().catch(() => undefined);
  }

  private onEvent(event: SdkEvent): void {
    let out: WalletEvent | undefined;
    switch (event.type) {
      case 'paymentSucceeded': {
        // A restore syncs old payments too; only announce ones that just arrived.
        const fresh = event.payment.timestamp >= Date.now() / 1000 - 300;
        out = event.payment.paymentType === 'receive' && fresh ? { type: 'received', sats: Number(event.payment.amount) } : { type: 'changed' };
        break;
      }
      case 'lightningAddressChanged':
        this.lightningAddress = event.lightningAddress?.lightningAddress;
        out = { type: 'changed' };
        break;
      case 'synced':
      case 'paymentPending':
      case 'paymentFailed':
      case 'paymentMetadataUpdated':
      case 'claimedDeposits':
        out = { type: 'changed' };
        break;
      default:
        break;
    }
    if (out) for (const listener of this.listeners) listener(out);
  }

  subscribe(listener: (event: WalletEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  async getBalance(): Promise<number> {
    const info = await this.sdk.getInfo({ ensureSynced: false });
    return info.balanceSats;
  }

  private async prepare(invoice: string) {
    try {
      return await this.sdk.prepareSendPayment({ paymentRequest: { type: 'input', input: invoice } });
    } catch (error) {
      throw friendly(error, "This invoice can't be paid.");
    }
  }

  async estimateFee(invoice: string): Promise<number> {
    const { paymentMethod } = await this.prepare(invoice);
    if (paymentMethod.type === 'bolt11Invoice') return paymentMethod.sparkTransferFeeSats ?? paymentMethod.lightningFeeSats;
    if (paymentMethod.type === 'sparkAddress' || paymentMethod.type === 'sparkInvoice') return Number(paymentMethod.fee);
    return 0;
  }

  async payInvoice(invoice: string): Promise<{ feeSats?: number; pending?: boolean }> {
    const prepareResponse = await this.prepare(invoice);
    try {
      const { payment } = await this.sdk.sendPayment({
        prepareResponse,
        idempotencyKey: await paymentKey(invoice),
        ...(prepareResponse.paymentMethod.type === 'bolt11Invoice'
          ? { options: { type: 'bolt11Invoice' as const, preferSpark: true, completionTimeoutSecs: 30 } }
          : {}),
      });
      if (payment.status === 'failed') throw new Error('The payment failed.');
      return { feeSats: Number(payment.fees), pending: payment.status === 'pending' };
    } catch (error) {
      // After a timeout the payment may still go through: don't call it a failure.
      const text = error instanceof Error ? error.message : String(error);
      if (/timeout|timed out/i.test(text)) throw new Error('The payment may still be going through. Check your history before trying again.', { cause: error });
      throw friendly(error, 'The payment failed.');
    }
  }

  async makeInvoice(sats: number, description?: string): Promise<string> {
    try {
      const { paymentRequest } = await this.sdk.receivePayment({
        paymentMethod: { type: 'bolt11Invoice', description: description ?? '', amountSats: sats },
      });
      return paymentRequest;
    } catch (error) {
      throw friendly(error, 'Could not create an invoice.');
    }
  }

  async listTransactions(limit = 30): Promise<WalletTx[]> {
    const { payments } = await this.sdk.listPayments({ limit, sortAscending: false });
    return payments.map((payment) => ({
      id: payment.id,
      direction: payment.paymentType === 'receive' ? 'incoming' : 'outgoing',
      amountSats: Number(payment.amount),
      feeSats: Number(payment.fees) || undefined,
      description: describe(payment),
      createdAt: payment.timestamp,
      status: payment.status,
    }));
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    this.listeners.clear();
    if (this.listenerId) await this.sdk.removeEventListener(this.listenerId).catch(() => false);
    await this.sdk.disconnect().catch(() => undefined);
  }
}
