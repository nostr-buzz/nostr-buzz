import type { ChatMessage } from './types';
import { decodeMainnetInvoice, verifiedPreimage } from '@/lib/wallet/bolt11';
import type { WalletBackend } from '@/lib/wallet/types';

export interface ChatInvoice {
  invoice: string;
  sats: number;
  note: string;
  paymentHash: string;
  createdAt: number;
  expiresAt: number;
  sparkInvoice?: string;
}

// Keep the invoice usable by other messengers. Both it and receipts travel inside encrypted content.
export function chatInvoice(content: string): ChatInvoice | undefined {
  if (content.length > 16_384 || !/^lightning:lnbc/i.test(content)) return;
  const [line, ...lines] = content.split('\n');
  try {
    const terms = decodeMainnetInvoice(line);
    if (terms.msats <= 0 || terms.msats % 1000) return;
    return { ...terms, sats: terms.msats / 1000, note: (lines.join('\n').trim() || terms.description || '').slice(0, 280) };
  } catch { return; }
}

const RECEIPT = /^(Payment received|Payment proof)\nbuzz-payment-v1:([0-9a-f]{64}):([0-9a-f]{64})(?::([0-9a-f]{64}))?$/;
export function chatReceipt(content: string) {
  if (content.length > 240) return;
  return RECEIPT.exec(content);
}

export function paymentReceiptText(message: ChatMessage, hash: string, preimage?: string) {
  return (preimage ? 'Payment proof' : 'Payment received') + '\nbuzz-payment-v1:' + message.id + ':' + hash + (preimage ? ':' + preimage : '');
}

const indexed = new WeakMap<ChatMessage[], Map<string, ChatMessage[]>>();
export function hasChatReceipt(messages: ChatMessage[], request: ChatMessage, hash: string) {
  let byRequest = indexed.get(messages);
  if (!byRequest) {
    byRequest = new Map();
    for (const message of messages) {
      const receipt = chatReceipt(message.content);
      if (!receipt || message.status === 'failed' || message.status === 'sending') continue;
      const rows = byRequest.get(receipt[2]) ?? [];
      rows.push(message);
      byRequest.set(receipt[2], rows);
    }
    indexed.set(messages, byRequest);
  }
  return byRequest.get(request.id)?.some(message => {
    const receipt = chatReceipt(message.content);
    if (!receipt || receipt[3] !== hash || message.conversationId !== request.conversationId) return false;
    return receipt[1] === 'Payment received'
      ? message.pubkey === request.pubkey && !receipt[4]
      : !!verifiedPreimage(receipt[4], hash);
  }) ?? false;
}

export type InvoiceState = 'completed' | 'pending' | 'failed';
export async function chatInvoiceState(wallet: WalletBackend, terms: ChatInvoice, direction: 'incoming' | 'outgoing', signal: AbortSignal): Promise<InvoiceState | undefined> {
  if (wallet.lookupPaymentState) return wallet.lookupPaymentState(terms.invoice, direction);
  const recent = await wallet.listTransactions(100).catch(error => {
    if (!wallet.listLightningTransactions) throw error;
    return [];
  });
  signal.throwIfAborted();
  const row = recent.find(tx => tx.direction === direction && tx.amountSats === terms.sats &&
    (tx.paymentHash === terms.paymentHash || (!!terms.sparkInvoice && tx.sparkInvoice === terms.sparkInvoice)));
  if (row) return row.status;
  if (!wallet.listLightningTransactions) return;
  const records = await wallet.listLightningTransactions({ from: terms.createdAt, until: Math.floor(Date.now() / 1000),
    offset: 0, limit: 1, type: direction, unpaid: true, unpaidOutgoing: true, paymentHash: terms.paymentHash, signal });
  const exact = records.find(tx => tx.type === direction && tx.payment_hash === terms.paymentHash && tx.amount === terms.sats * 1000);
  if (!exact) return;
  return exact.state === 'settled' ? 'completed' : ['failed', 'expired'].includes(exact.state) ? 'failed' : 'pending';
}
