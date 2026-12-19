import { createContext, useContext } from 'react';

import { isCallOffer } from '@/lib/calls/protocol';
import { parseBillSplit, parseSplitUpdate } from '@/lib/dm/billSplit';
import { isBuzz } from '@/lib/dm/conversation';
import { isTimerMessage } from '@/lib/dm/disappearing';
import { chatInvoice, chatReceipt } from '@/lib/dm/paymentRequest';
import { type ChatMessage, type Conversation, DM_KIND } from '@/lib/dm/types';
import { isGroupInvite, isGroupJoin } from '@/lib/groups/groups';
import { searchableText } from '@/lib/search';

/** Picking several messages of the open chat, to copy, forward or delete them together. */
export interface MessageSelection {
  /** At least one message is picked: taps pick instead of opening things. */
  active: boolean;
  has(id: string): boolean;
  /** Pick these messages, or let them go when all are picked already. */
  toggle(messages: readonly ChatMessage[]): void;
}

export const MessageSelectionContext = createContext<MessageSelection | undefined>(undefined);

export function useMessageSelection(): MessageSelection | undefined {
  return useContext(MessageSelectionContext);
}

/** A sent, ordinary message: not a call, a buzz, a notice, or one still on its way. */
export function isSelectable(message: ChatMessage): boolean {
  return !message.id.startsWith('local-') && !message.status
    && !isCallOffer(message) && !isTimerMessage(message) && !isGroupJoin(message) && !isGroupInvite(message) && !isBuzz(message);
}

/** Text and files can be forwarded (not calls, buzzes, group invites, invoices or receipts). */
export function canForwardMessage(message: ChatMessage, conversation: Conversation): boolean {
  if (message.id.startsWith('local-') || message.status) return false;
  const privateText = !conversation.isGroup && !conversation.isSelf && (message.kind === DM_KIND.chat || message.kind === DM_KIND.legacy);
  const groupText = conversation.isGroup && message.kind === DM_KIND.chat;
  if (privateText && (chatInvoice(message.content) || chatReceipt(message.content))) return false;
  if (groupText && (parseBillSplit(message.content) || parseSplitUpdate(message.content))) return false;
  return message.kind === DM_KIND.file || searchableText(message) !== undefined;
}
