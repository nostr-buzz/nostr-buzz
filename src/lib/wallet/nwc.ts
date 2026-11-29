import { type NostrEvent, NSecSigner } from '@nostrify/nostrify';
import type { useNostr } from '@nostrify/react';
import { verifyEvent } from 'nostr-tools';

import { normalizeRelayUrl } from '@/lib/sanitize';
import type { WalletBackend, WalletTx } from '@/lib/wallet/types';

type Pool = ReturnType<typeof useNostr>['nostr'];

const HEX64 = /^[0-9a-f]{64}$/;
const REQUEST = 23194;
const RESPONSE = 23195;
const INFO = 13194;

export interface NwcConnection {
  walletPubkey: string;
  relays: string[];
  secret: string;
  lud16?: string;
}

/** Parse "nostr+walletconnect://<wallet pubkey>?relay=wss://…&secret=<hex>&lud16=…" (NIP-47). */
export function parseNwcUri(value: string): NwcConnection {
  const text = value.trim();
  if (!/^nostr\+walletconnect:/i.test(text)) throw new Error('Paste a connection string that starts with nostr+walletconnect://');
  const url = new URL(text.replace(/^nostr\+walletconnect:(\/\/)?/i, 'https://'));
  const walletPubkey = url.hostname.toLowerCase();
  const secret = (url.searchParams.get('secret') ?? '').toLowerCase();
  const relays = url.searchParams
    .getAll('relay')
    .map((relay) => normalizeRelayUrl(relay))
    .filter((relay): relay is string => !!relay);
  if (!HEX64.test(walletPubkey) || !HEX64.test(secret) || relays.length === 0) throw new Error("This connection string isn't complete.");
  const lud16 = url.searchParams.get('lud16') ?? undefined;
  return { walletPubkey, relays, secret, lud16 };
}

function fromHex(hex: string): Uint8Array {
  return new Uint8Array(hex.match(/../g)?.map((byte) => parseInt(byte, 16)) ?? []);
}

interface NwcError {
  code: string;
  message: string;
}

const ERROR_TEXT: Record<string, string> = {
  INSUFFICIENT_BALANCE: 'Not enough sats in the wallet.',
  QUOTA_EXCEEDED: 'This connection reached its spending limit.',
  RATE_LIMITED: 'Too many requests. Try again in a moment.',
  RESTRICTED: "This connection isn't allowed to do that.",
  UNAUTHORIZED: 'The wallet no longer accepts this connection.',
  PAYMENT_FAILED: 'The payment failed.',
  NOT_IMPLEMENTED: "The wallet doesn't support this.",
};

/** A wallet reached over Nostr Wallet Connect (NIP-47): Alby Hub, Primal, Coinos and others. */
export class NwcWallet implements WalletBackend {
  readonly kind = 'nwc' as const;
  readonly label: string;
  readonly lightningAddress?: string;
  private readonly signer: NSecSigner;
  private encryption: Promise<'nip44_v2' | 'nip04'> | undefined;

  constructor(
    private readonly pool: Pool,
    private readonly connection: NwcConnection,
  ) {
    this.signer = new NSecSigner(fromHex(connection.secret));
    this.lightningAddress = connection.lud16;
    this.label = connection.lud16 ? connection.lud16.split('@')[1] ?? 'Connected wallet' : 'Connected wallet';
  }

  /** NIP-44 when the wallet says it supports it (its info event), the older NIP-04 otherwise. */
  private scheme(): Promise<'nip44_v2' | 'nip04'> {
    this.encryption ??= (async () => {
      try {
        const events = await this.pool.query([{ kinds: [INFO], authors: [this.connection.walletPubkey], limit: 1 }], {
          relays: this.connection.relays,
          signal: AbortSignal.timeout(5000),
        });
        const info = events[0];
        const supported = info?.tags.find(([name]) => name === 'encryption')?.[1]?.split(/\s+/) ?? [];
        return supported.includes('nip44_v2') ? 'nip44_v2' : 'nip04';
      } catch {
        return 'nip04';
      }
    })();
    return this.encryption;
  }

  private async request<T>(method: string, params: Record<string, unknown>, timeoutMs = 30_000): Promise<T> {
    const scheme = await this.scheme();
    const wallet = this.connection.walletPubkey;
    const payload = JSON.stringify({ method, params });
    const content =
      scheme === 'nip44_v2' ? await this.signer.nip44.encrypt(wallet, payload) : await this.signer.nip04.encrypt(wallet, payload);
    const event = await this.signer.signEvent({
      kind: REQUEST,
      content,
      tags: [['p', wallet], ...(scheme === 'nip44_v2' ? [['encryption', 'nip44_v2']] : [])],
      created_at: Math.floor(Date.now() / 1000),
    });

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      // Listen first, then send, so a fast answer isn't missed.
      const answer = (async (): Promise<NostrEvent> => {
        for await (const message of this.pool.req([{ kinds: [RESPONSE], authors: [wallet], '#e': [event.id] }], {
          relays: this.connection.relays,
          signal: controller.signal,
        })) {
          if (message[0] === 'EVENT' && message[2].pubkey === wallet && verifyEvent(message[2])) return message[2];
        }
        throw new Error('The wallet did not answer.');
      })();
      await new Promise((resolve) => setTimeout(resolve, 150));
      await this.pool.event(event, { relays: this.connection.relays, signal: AbortSignal.timeout(10_000) });
      const response = await answer;
      const plain =
        scheme === 'nip44_v2' || !response.content.includes('?iv=')
          ? await this.signer.nip44.decrypt(wallet, response.content).catch(() => this.signer.nip04.decrypt(wallet, response.content))
          : await this.signer.nip04.decrypt(wallet, response.content);
      const body = JSON.parse(plain) as { result?: T; error?: NwcError | null };
      if (body.error) throw new Error(ERROR_TEXT[body.error.code] ?? body.error.message ?? 'The wallet returned an error.');
      if (body.result === undefined) throw new Error('The wallet sent an empty answer.');
      return body.result;
    } catch (error) {
      if (controller.signal.aborted) throw new Error('The wallet did not answer in time. Is it online?', { cause: error });
      throw error;
    } finally {
      clearTimeout(timer);
      controller.abort();
    }
  }

  async getBalance(): Promise<number> {
    const result = await this.request<{ balance: number }>('get_balance', {});
    return Math.floor(result.balance / 1000);
  }

  async payInvoice(invoice: string): Promise<{ feeSats?: number }> {
    const result = await this.request<{ preimage: string; fees_paid?: number }>('pay_invoice', { invoice }, 90_000);
    return { feeSats: result.fees_paid !== undefined ? Math.ceil(result.fees_paid / 1000) : undefined };
  }

  async makeInvoice(sats: number, description?: string): Promise<string> {
    const result = await this.request<{ invoice: string }>('make_invoice', { amount: sats * 1000, ...(description ? { description } : {}) });
    return result.invoice;
  }

  async listTransactions(limit = 30): Promise<WalletTx[]> {
    const result = await this.request<{
      transactions: {
        type: 'incoming' | 'outgoing';
        description?: string;
        payment_hash?: string;
        amount: number;
        fees_paid?: number;
        created_at: number;
        settled_at?: number | null;
        state?: string;
      }[];
    }>('list_transactions', { limit });
    return result.transactions.map((tx, index) => ({
      id: tx.payment_hash ?? `${tx.created_at}-${index}`,
      direction: tx.type,
      amountSats: Math.floor(tx.amount / 1000),
      feeSats: tx.fees_paid ? Math.ceil(tx.fees_paid / 1000) : undefined,
      description: tx.description || undefined,
      createdAt: tx.created_at,
      status: tx.state === 'failed' ? 'failed' : tx.settled_at || tx.state === 'settled' ? 'completed' : tx.state === 'pending' ? 'pending' : 'completed',
    }));
  }

  async close(): Promise<void> {
    // Relay connections belong to the shared pool.
  }
}
