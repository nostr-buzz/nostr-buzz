import type { NostrEvent } from '@nostrify/nostrify';
import { Reply, Send } from 'lucide-react';
import { useNavigate } from 'react-router-dom';

import { DropdownMenuItem } from '@/components/ui/dropdown-menu';
import { useIsBlocked } from '@/hooks/useBlockList';
import { setSocialReplyDraft } from '@/lib/drafts';
import { conversationRoute } from '@/lib/dm/conversation';
import { t } from '@/lib/i18n';
import { ARTICLE_KIND } from '@/lib/social/articles';
import { chatReference } from '@/lib/social/chatReference';
import { NOTE } from '@/lib/social/notes';

export function SocialChatMenuItems({ event, path, viewer, onSend }: {
  event: NostrEvent; path: string; viewer: string; onSend: (reference: string) => void;
}) {
  const navigate = useNavigate();
  const blocked = useIsBlocked(event.pubkey);
  const reference = path.startsWith('/') && chatReference('nostr:' + path.slice(1));
  if (blocked || !reference || reference.author !== event.pubkey) return null;
  if (reference.type === 'post' && (event.kind !== NOTE || reference.id !== event.id)) return null;
  if (reference.type === 'article' && (event.kind !== ARTICLE_KIND || reference.identifier !== event.tags.find(([key]) => key === 'd')?.[1])) return null;

  const reply = () => {
    setSocialReplyDraft(viewer, event.pubkey, reference.uri);
    navigate(conversationRoute(event.pubkey));
  };
  return <>
    {viewer !== event.pubkey && <DropdownMenuItem onSelect={reply}><Reply />{t('Reply privately to author')}</DropdownMenuItem>}
    <DropdownMenuItem onSelect={() => onSend(reference.uri)}><Send />{t('Send to chat')}</DropdownMenuItem>
  </>;
}
