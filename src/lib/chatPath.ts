import { useSyncExternalStore } from 'react';

import { conversationRoute, participantsFromConversationId } from '@/lib/dm/conversation';
import { profilePath, watchAddresses } from '@/lib/profilePath';

/**
 * Where a chat opens: /chat/name or /chat/name@site.com for a person with a checked Nostr address,
 * the same words as their page. Groups, and everyone else, go by their codes.
 */
export function chatPath(conversationId: string): string {
  const people = participantsFromConversationId(conversationId);
  return people.length === 1 ? `/chat${profilePath(people[0])}` : conversationRoute(conversationId);
}

/** The same, kept current while it shows. */
export const useChatPath = (conversationId: string): string => useSyncExternalStore(watchAddresses, () => chatPath(conversationId));
