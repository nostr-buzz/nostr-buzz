import type { NostrEvent } from '@nostrify/nostrify';

import { useIsBlocked } from '@/hooks/useBlockList';
import { ARTICLE_KIND } from '@/lib/social/articles';
import { chatReference } from '@/lib/social/chatReference';
import { NOTE } from '@/lib/social/notes';

/** The `nostr:` link that shows this post or article as a card in a chat, when it can be one. */
export function useSocialChatReference(event: NostrEvent, path: string | undefined): string | undefined {
  const blocked = useIsBlocked(event.pubkey);
  const reference = path?.startsWith('/') ? chatReference('nostr:' + path.slice(1)) : undefined;
  if (blocked || !reference || reference.author !== event.pubkey) return;
  if (reference.type === 'post' && (event.kind !== NOTE || reference.id !== event.id)) return;
  if (reference.type === 'article' && (event.kind !== ARTICLE_KIND || reference.identifier !== event.tags.find(([key]) => key === 'd')?.[1])) return;
  return reference.uri;
}
