import type { QueryClient } from '@tanstack/react-query';

import { keepEnd, keepStart, type Subject } from '@/lib/ai/assistant';
import { cachedAuthor } from '@/lib/authorCache';
import { messagePreview } from '@/lib/dm/conversation';
import { type ChatMessage, type Conversation, DM_KIND } from '@/lib/dm/types';
import { displayName } from '@/lib/format';
import { readableMentions } from '@/lib/mentions';
import { t } from '@/lib/i18n';
import { searchableText } from '@/lib/search';

const MAX_MESSAGES = 150;
const MAX_MESSAGE = 1200;

/** A message in plain words, on one line for its sender. */
function wordsOf(message: ChatMessage, nameOf: (pubkey: string) => string): string {
  const text = message.kind === DM_KIND.chat || message.kind === DM_KIND.legacy ? searchableText(message) : undefined;
  // Payment requests, invites and files: their one line says what they are, without the long codes.
  return readableMentions(text && text.length <= MAX_MESSAGE && !/^(?:lightning:|buzz-[a-z]+-v\d)/im.test(text) ? text : messagePreview(message).slice(0, MAX_MESSAGE), nameOf);
}
const namesFrom = (client: QueryClient) => (pubkey: string) => displayName(pubkey, cachedAuthor(client, pubkey)?.metadata).replace(/\s+/g, ' ');
const titleOf = (conversation: Conversation, nameOf: (pubkey: string) => string) =>
  conversation.isSelf ? 'Saved messages' : conversation.group?.name || conversation.participants.slice(0, 3).map(nameOf).join(', ');

/** What came in and is not read yet, chat by chat. Nothing where all is read. */
export function unreadSubject(conversations: readonly Conversation[], me: string, client: QueryClient): Subject | undefined {
  const nameOf = namesFrom(client);
  const chats = conversations.filter((chat) => chat.unreadCount > 0).slice(0, 12);
  if (!chats.length) return undefined;
  const text = chats.map((chat) => {
    const news = chat.messages.filter((message) => message.pubkey !== me).slice(-Math.min(chat.unreadCount, 15));
    return [`${chat.isGroup ? 'Group' : 'Chat with'} ${titleOf(chat, nameOf)} (${chat.unreadCount} new):`,
      ...news.map((message) => `${nameOf(message.pubkey)}: ${wordsOf(message, nameOf).replace(/\s+/g, ' ').slice(0, 400)}`)].join('\n');
  }).join('\n\n');
  return { kind: 'unread', title: t('Unread messages'), text: keepStart(text) };
}

/** The last messages of a chat as plain lines, for the assistant. Nothing that was sent to be seen once is in it. */
export function chatSubject(conversation: Conversation, me: string, client: QueryClient, only?: ChatMessage): Subject {
  const nameOf = namesFrom(client);
  const title = titleOf(conversation, nameOf);
  const lines = ['"Me" is the person you are helping.'];
  let day = '';
  for (const message of only ? [only] : conversation.messages.slice(-MAX_MESSAGES)) {
    const sent = new Date(message.created_at * 1000);
    const date = sent.toLocaleDateString('en', { weekday: 'short', month: 'short', day: 'numeric' });
    if (date !== day) lines.push(`[${date}]`);
    day = date;
    lines.push(`${message.pubkey === me ? 'Me' : nameOf(message.pubkey)}: ${wordsOf(message, nameOf)}`);
  }
  return { kind: only ? 'message' : 'chat', title, text: keepEnd(lines.join('\n')), conversationId: conversation.id };
}
