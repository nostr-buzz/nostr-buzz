/**
 * Splitting a bill in a group chat. All of it travels as ordinary encrypted group messages, with a
 * readable first line for other apps and a last line this app reads:
 *
 *   Split bill: 4000 sats each        Split paid                       Split marked paid
 *   Dinner                            buzz-split-paid-v1:<id>:         buzz-split-mark-v1:<id>:<member>
 *   buzz-split-v1:<share>:<total>:      <bolt11>:<preimage>
 *     <member>,<member>,...
 *
 * Members pay their share to the requester's lightning address and send the invoice with its
 * preimage back to the chat, which anyone there can check. The requester can also mark a share
 * paid (cash, say); only the requester's mark counts.
 */
import type { ChatMessage } from './types';
import { decodeMainnetInvoice, verifiedPreimage } from '@/lib/wallet/bolt11';

export interface BillSplit {
  share: number;
  total: number;
  /** Who pays a share (never the requester). */
  members: string[];
  note: string;
}

export const MAX_SPLIT_MEMBERS = 100;
const SPLIT_LINE = /^buzz-split-v1:(\d{1,9}):(\d{1,10}):([0-9a-f]{64}(?:,[0-9a-f]{64}){0,99})$/;
const PAID = /^Split paid\nbuzz-split-paid-v1:([0-9a-f]{64}):(lnbc[0-9a-z]{10,4000}):([0-9a-f]{64})$/;
const MARK = /^Split marked paid\nbuzz-split-mark-v1:([0-9a-f]{64}):([0-9a-f]{64})$/;

export function billSplitText(split: BillSplit): string {
  const note = split.note.replace(/\s+/g, ' ').trim().slice(0, 140);
  return `Split bill: ${split.share} sats each\n${note ? `${note}\n` : ''}buzz-split-v1:${split.share}:${split.total}:${split.members.join(',')}`;
}

export function parseBillSplit(content: string): BillSplit | undefined {
  if (content.length > 8000 || !content.startsWith('Split bill:')) return undefined;
  const lines = content.split('\n');
  const match = SPLIT_LINE.exec(lines[lines.length - 1] ?? '');
  if (!match || lines.length < 2 || lines.length > 3) return undefined;
  const share = Number(match[1]);
  const total = Number(match[2]);
  const members = [...new Set(match[3].split(','))];
  if (share < 1 || total < share) return undefined;
  return { share, total, members, note: lines.length === 3 ? lines[1].slice(0, 140) : '' };
}

export const splitPaidText = (splitId: string, invoice: string, preimage: string) =>
  `Split paid\nbuzz-split-paid-v1:${splitId}:${invoice.replace(/^lightning:/i, '').toLowerCase()}:${preimage}`;

export const splitMarkText = (splitId: string, member: string) => `Split marked paid\nbuzz-split-mark-v1:${splitId}:${member}`;

export type SplitUpdate =
  | { type: 'paid'; splitId: string; invoice: string; preimage: string }
  | { type: 'mark'; splitId: string; member: string };

export function parseSplitUpdate(content: string): SplitUpdate | undefined {
  if (content.length > 4200) return undefined;
  const paid = PAID.exec(content);
  if (paid) return { type: 'paid', splitId: paid[1], invoice: paid[2], preimage: paid[3] };
  const mark = MARK.exec(content);
  if (mark) return { type: 'mark', splitId: mark[1], member: mark[2] };
  return undefined;
}

/** True when the invoice is for exactly `sats` and the preimage is its proof of payment. */
export function validSharePayment(invoice: string, preimage: string, sats: number): boolean {
  try {
    const terms = decodeMainnetInvoice(invoice);
    return terms.msats === sats * 1000 && !!verifiedPreimage(preimage, terms.paymentHash);
  } catch {
    return false;
  }
}

/** Which members have paid, from the messages that answer this split in its chat. */
export function paidMembers(messages: readonly ChatMessage[], request: ChatMessage, split: BillSplit): Set<string> {
  const paid = new Set<string>();
  const members = new Set(split.members);
  for (const message of messages) {
    if (message.conversationId !== request.conversationId || message.status === 'failed' || message.status === 'sending') continue;
    const update = parseSplitUpdate(message.content);
    if (!update || update.splitId !== request.id) continue;
    if (update.type === 'mark') {
      if (message.pubkey === request.pubkey && members.has(update.member)) paid.add(update.member);
    } else if (members.has(message.pubkey) && validSharePayment(update.invoice, update.preimage, split.share)) {
      paid.add(message.pubkey);
    }
  }
  return paid;
}
