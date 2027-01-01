import { listNoteId } from '@/lib/dm/sharedList';
import { type ChatMessage, type Conversation, DM_KIND } from '@/lib/dm/types';

/** A gift wrap may be dated up to two days back; older unsent texts need a person to decide. */
const RESEND_WINDOW_SECONDS = 2 * 24 * 60 * 60;

/**
 * An unsent message that the outbox sends again by itself, without anyone pressing Retry: a
 * recent text, photo, file or voice message, or a change to a shared list. Calls, reactions and older texts are left to the person.
 */
export function resendsByItself(message: ChatMessage, now = Date.now()): boolean {
  // A tick has no Retry button, and is right however late it arrives.
  if (listNoteId(message)) return true;
  if (message.created_at < now / 1000 - RESEND_WINDOW_SECONDS) return false;
  return message.kind === DM_KIND.chat || message.id.startsWith('local-');
}

/** How many of one's own messages, across all chats, are waiting to go out. */
export function countWaiting(conversations: readonly Conversation[], me: string | undefined): number {
  if (!me) return 0;
  const now = Date.now();
  let count = 0;
  for (const conversation of conversations) {
    for (const message of conversation.messages) {
      if (message.pubkey === me && message.status === 'failed' && resendsByItself(message, now)) count++;
    }
  }
  return count;
}
