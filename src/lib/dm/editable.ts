import { parseGroupCall } from '@/lib/calls/groupCallMessage';
import { parseBillSplit, parseSplitUpdate } from '@/lib/dm/billSplit';
import { parseChatPoll } from '@/lib/dm/chatPoll';
import { isBuzz } from '@/lib/dm/conversation';
import { liveUntil } from '@/lib/dm/liveLocation';
import { chatInvoice, chatReceipt } from '@/lib/dm/paymentRequest';
import { parseSharedList } from '@/lib/dm/sharedList';
import { type ChatMessage, type Conversation, DM_KIND } from '@/lib/dm/types';
import { isImported } from '@/lib/move/imported';
import { parseGameInvite } from '@/lib/games/combs';
import { parseMiniAppInvite } from '@/lib/miniapps';

/**
 * Whether its sender can edit this message: plain text sent with enhanced security, not a
 * payment request or receipt, a bill split, a poll, a shared list, a game or mini app invite, a group call, a live location or a buzz, and not still sending.
 */
export function isEditable(message: ChatMessage, conversation: Conversation, basic: boolean): boolean {
  if (basic || isImported(message) || message.protocol !== 'nip17' || message.kind !== DM_KIND.chat || message.status === 'sending' || isBuzz(message) || liveUntil(message) !== undefined) return false;
  const text = message.content;
  if (conversation.isGroup ? parseBillSplit(text) || parseSplitUpdate(text) : !conversation.isSelf && (chatInvoice(text) || chatReceipt(text))) return false;
  if (!conversation.isSelf && parseChatPoll(text)) return false;
  return !parseSharedList(text) && !parseGameInvite(text) && !parseMiniAppInvite(text) && !parseGroupCall(text);
}
