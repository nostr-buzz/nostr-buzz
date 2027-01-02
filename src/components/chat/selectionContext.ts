import { createContext, useContext } from 'react';

import { isCallOffer } from '@/lib/calls/protocol';
import { parseBillSplit, parseSplitUpdate } from '@/lib/dm/billSplit';
import { isBuzz } from '@/lib/dm/conversation';
import { isTimerMessage } from '@/lib/dm/disappearing';
import { liveUntil } from '@/lib/dm/liveLocation';
import { recoveryNote } from '@/lib/dm/recoveryNote';
import { isInviteAnswer } from '@/lib/dm/inviteAnswer';
import { chatInvoice, chatReceipt } from '@/lib/dm/paymentRequest';
import { type ChatMessage, type Conversation, DM_KIND } from '@/lib/dm/types';
import { isViewOnce } from '@/lib/dm/viewOnce';
import { isGroupInvite, isGroupJoin } from '@/lib/groups/groups';
import { isImported } from '@/lib/move/imported';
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

/** Still on its way out, or it never left. A message that was sent is as good as any other. */
export function unsent(message: Pick<ChatMessage, 'status'>): boolean {
  return message.status === 'sending' || message.status === 'failed';
}

/** A sent, ordinary message: not a call, a buzz, a notice, or one still on its way. */
export function isSelectable(message: ChatMessage): boolean {
  return !message.id.startsWith('local-') && !unsent(message)
    && !isCallOffer(message) && !isTimerMessage(message) && !isGroupJoin(message) && !isGroupInvite(message) && !isInviteAnswer(message) && !recoveryNote(message) && !isBuzz(message);
}

/** Text and files can be forwarded (not calls, buzzes, group invites, live locations, invoices or receipts). */
export function canForwardMessage(message: ChatMessage, conversation: Conversation): boolean {
  // The files of brought chats are on this device only.
  if (isImported(message) && message.kind === DM_KIND.file) return false;
  if (message.id.startsWith('local-') || unsent(message) || isViewOnce(message) || liveUntil(message) !== undefined) return false;
  const privateText = !conversation.isGroup && !conversation.isSelf && (message.kind === DM_KIND.chat || message.kind === DM_KIND.legacy);
  const groupText = conversation.isGroup && message.kind === DM_KIND.chat;
  if (privateText && (chatInvoice(message.content) || chatReceipt(message.content))) return false;
  if (groupText && (parseBillSplit(message.content) || parseSplitUpdate(message.content))) return false;
  return message.kind === DM_KIND.file || searchableText(message) !== undefined;
}
