import { chatPath } from '@/lib/chatPath';
import { parseChatPoll, pollPlainText } from '@/lib/dm/chatPoll';
import { isBuzz } from '@/lib/dm/conversation';
import { isTimerMessage } from '@/lib/dm/disappearing';
import { recoveryNote } from '@/lib/dm/recoveryNote';
import { isInviteAnswer } from '@/lib/dm/inviteAnswer';
import { listPlainText, parseSharedList } from '@/lib/dm/sharedList';
import { type ChatMessage, type Conversation, DM_KIND } from '@/lib/dm/types';
import { isGroupInvite, isGroupJoin } from '@/lib/groups/groups';

const MAX_HITS = 60;

/** Link to a chat that opens at the given message. */
export function messageRoute(conversationId: string, messageId: string): string {
  return `${chatPath(conversationId)}?m=${messageId}`;
}

export interface MessageHit {
  conversation: Conversation;
  message: ChatMessage;
}

/** Messages across all chats that contain `query`, newest first. */
export function findMessageHits(conversations: Conversation[], query: string): MessageHit[] {
  const hits: MessageHit[] = [];
  for (const conversation of conversations) {
    for (const message of searchMessages(conversation.messages, query)) hits.push({ conversation, message });
  }
  return hits.sort((a, b) => b.message.created_at - a.message.created_at).slice(0, MAX_HITS);
}

/**
 * Text search that matches the way people type: case, accents and Arabic diacritics are ignored,
 * zero-width joiners (ZWNJ, common in Persian) are skipped, and Arabic ي / ك match Persian ی / ک.
 */
function foldChar(char: string): string {
  return char
    .normalize('NFKD')
    .replace(/[̀-ًͯ-ٰٟ‌‍]/g, '')
    .replace(/ي|ى/g, 'ی')
    .replace(/ك/g, 'ک')
    .replace(/ة/g, 'ه')
    .toLowerCase();
}

export function foldText(text: string): string {
  let folded = '';
  for (const char of text) folded += foldChar(char);
  return folded;
}

/** Every place `needle` (already folded) occurs in `text`, as indexes into the original text. */
export function findMatches(text: string, needle: string, limit = 50): { start: number; end: number }[] {
  if (!needle) return [];
  let folded = '';
  // origin[i] = index in `text` where folded[i] came from.
  const origin: number[] = [];
  let index = 0;
  for (const char of text) {
    const piece = foldChar(char);
    for (let i = 0; i < piece.length; i++) origin.push(index);
    folded += piece;
    index += char.length;
  }
  const matches: { start: number; end: number }[] = [];
  for (let at = folded.indexOf(needle); at !== -1 && matches.length < limit; at = folded.indexOf(needle, at + needle.length)) {
    const last = origin[at + needle.length - 1];
    // End after the whole original character the last folded unit came from.
    matches.push({ start: origin[at], end: last + ((text.codePointAt(last) ?? 0) > 0xffff ? 2 : 1) });
  }
  return matches;
}

/** Where `needle` (already folded) first occurs in `text`, as indexes into the original text. */
export function findMatch(text: string, needle: string): { start: number; end: number } | undefined {
  return findMatches(text, needle, 1)[0];
}

/** The text a message can be found by (only real text messages, not calls, buzzes or invites). */
export function searchableText(message: ChatMessage): string | undefined {
  if (message.kind !== DM_KIND.chat && message.kind !== DM_KIND.legacy) return undefined;
  if (isBuzz(message) || isGroupInvite(message) || isGroupJoin(message) || isTimerMessage(message) || isInviteAnswer(message) || recoveryNote(message)) return undefined;
  // Without the last line of a shared list or a poll, which is for apps.
  const list = message.list ?? parseSharedList(message.content);
  if (list) return listPlainText(list);
  const poll = parseChatPoll(message.content);
  return poll ? pollPlainText(poll) : message.content;
}

/** A short piece of `text` around a match, for result lists. */
export function snippet(text: string, match: { start: number; end: number }, radius = 32) {
  const flat = (value: string) => value.replace(/\s+/g, ' ');
  const from = Math.max(0, match.start - radius);
  const to = Math.min(text.length, match.end + radius * 3);
  return {
    before: (from > 0 ? '…' : '') + flat(text.slice(from, match.start)).trimStart(),
    match: flat(text.slice(match.start, match.end)),
    after: flat(text.slice(match.end, to)).trimEnd() + (to < text.length ? '…' : ''),
  };
}

/** Messages in a conversation that contain `query`, newest first. */
export function searchMessages(messages: ChatMessage[], query: string): ChatMessage[] {
  const needle = foldText(query.trim());
  if (!needle) return [];
  const hits: ChatMessage[] = [];
  for (let i = messages.length - 1; i >= 0; i--) {
    const text = searchableText(messages[i]);
    if (text && foldText(text).includes(needle)) hits.push(messages[i]);
  }
  return hits;
}
