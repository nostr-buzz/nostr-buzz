import type { QueryClient } from '@tanstack/react-query';

import { keepEnd, type Subject } from '@/lib/ai/assistant';
import { cachedAuthor } from '@/lib/authorCache';
import { messagePreview } from '@/lib/dm/conversation';
import { type ChatMessage, type Conversation, DM_KIND } from '@/lib/dm/types';
import { displayName } from '@/lib/format';
import { readableMentions } from '@/lib/mentions';
import { searchableText } from '@/lib/search';

const MAX_MESSAGES = 150;
const MAX_MESSAGE = 1200;

/** The last messages of a chat as plain lines, for the assistant. Nothing that was sent to be seen once is in it. */
export function chatSubject(conversation: Conversation, me: string, client: QueryClient, only?: ChatMessage): Subject {
  const nameOf = (pubkey: string) => displayName(pubkey, cachedAuthor(client, pubkey)?.metadata).replace(/\s+/g, ' ');
  const words = (message: ChatMessage) => {
    const text = message.kind === DM_KIND.chat || message.kind === DM_KIND.legacy ? searchableText(message) : undefined;
    // Payment requests, invites and files: their one line says what they are, without the long codes.
    return readableMentions(text && text.length <= MAX_MESSAGE && !/^(?:lightning:|buzz-[a-z]+-v\d)/im.test(text) ? text : messagePreview(message).slice(0, MAX_MESSAGE), nameOf);
  };
  const title = conversation.isSelf ? 'Saved messages' : conversation.group?.name || conversation.participants.slice(0, 3).map(nameOf).join(', ');
  const lines = ['"Me" is the person you are helping.'];
  let day = '';
  for (const message of only ? [only] : conversation.messages.slice(-MAX_MESSAGES)) {
    const sent = new Date(message.created_at * 1000);
    const date = sent.toLocaleDateString('en', { weekday: 'short', month: 'short', day: 'numeric' });
    if (date !== day) lines.push(`[${date}]`);
    day = date;
    lines.push(`${message.pubkey === me ? 'Me' : nameOf(message.pubkey)}: ${words(message)}`);
  }
  return { kind: only ? 'message' : 'chat', title, text: keepEnd(lines.join('\n')), conversationId: conversation.id };
}
