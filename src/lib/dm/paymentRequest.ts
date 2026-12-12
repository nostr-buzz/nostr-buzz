import type { ChatMessage } from './types';
import { decodeMainnetInvoice, verifiedPreimage } from '@/lib/wallet/bolt11';
export { walletInvoiceState as chatInvoiceState } from '@/lib/wallet/invoiceState';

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
