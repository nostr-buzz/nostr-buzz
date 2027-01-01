/**
 * Away message: while it is on, whoever writes in a direct chat gets one answer by itself. It is an
 * ordinary message tagged `["t", "buzz-away"]` inside the encryption, so the other app can say what
 * it is, and two people who are both away don't answer each other's answers.
 */
import type { ChatSettings } from '@/contexts/AppContext';
import { isTimerMessage } from '@/lib/dm/disappearing';
import { type ChatMessage, type Conversation, DM_KIND } from '@/lib/dm/types';

export const AWAY_TAG = 'buzz-away';
export const MAX_AWAY_TEXT = 500;
/** An older message is not answered: its writer no longer waits by the phone. */
const FRESH_SECONDS = 30 * 60;
const ANSWERED_KINDS: ReadonlySet<number> = new Set([DM_KIND.chat, DM_KIND.file, DM_KIND.legacy]);

type AwaySettings = Pick<ChatSettings, 'awaySince' | 'awayUntil'>;

export const isAway = ({ awaySince, awayUntil }: AwaySettings, now: number): boolean => awaySince > 0 && (awayUntil === 0 || now < awayUntil);

export const isAwayMessage = (message: Pick<ChatMessage, 'tags'>): boolean => message.tags.some(([name, value]) => name === 't' && value === AWAY_TAG);

/** Someone known wrote here since the user left, just now, and the user has not written back from any device. */
export function awaitsAnswer(conversation: Conversation, me: string, since: number, now: number): boolean {
  if (conversation.isGroup || conversation.isSelf || conversation.isRequest || conversation.group) return false;
  let waits = false;
  for (let index = conversation.messages.length - 1; index >= 0; index--) {
    const message = conversation.messages[index];
    if (message.created_at < since) break;
    if (message.pubkey === me) return false;
    waits ||= ANSWERED_KINDS.has(message.kind) && now - message.created_at <= FRESH_SECONDS && !isAwayMessage(message) && !isTimerMessage(message);
  }
  return waits;
}

const key = (owner: string) => `nostr-buzz:away:${owner}`;

/** The chats answered since the user left. Shared by this device's tabs. */
export function answeredChats(owner: string, since: number): string[] {
  try {
    const saved = JSON.parse(localStorage.getItem(key(owner)) ?? 'null') as { since?: unknown; chats?: unknown } | null;
    if (saved?.since === since && Array.isArray(saved.chats)) return saved.chats.filter((id): id is string => typeof id === 'string');
  } catch {
    // Unreadable: the messages in the chat still tell.
  }
  return [];
}

export function markAnswered(owner: string, since: number, chat: string): void {
  try {
    localStorage.setItem(key(owner), JSON.stringify({ since, chats: [...answeredChats(owner, since), chat] }));
  } catch {
    // Storage full: the messages in the chat still tell.
  }
}
