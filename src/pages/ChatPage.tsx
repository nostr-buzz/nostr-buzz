import { MessageCircleX } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link, useLocation, useParams } from 'react-router-dom';

import { ConversationView } from '@/components/chat/ConversationView';
import { LockedChatGate } from '@/components/chat/LockedChats';
import { PageLoading } from '@/components/PageLoading';
import { RetryButton } from '@/components/social/FeedList';
import { Button } from '@/components/ui/button';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useConversation } from '@/hooks/useDM';
import { usePersonAddress } from '@/hooks/usePersonAddress';
import { conversationIdFromRoute, conversationRoute, MAX_GROUP_PARTICIPANTS } from '@/lib/dm/conversation';
import { addressOf } from '@/lib/profilePath';
import { pushSet } from '@/lib/push/store';

import { t, tf } from '@/lib/i18n';
export default function ChatPage() {
  const { id } = useParams<{ id: string }>();
  const { user } = useCurrentUser();
  if (!user) return null;

  const conversationId = conversationIdFromRoute(id, user.pubkey);
  const address = conversationId ? undefined : addressOf(id);
  // Only a chat with one person has a Nostr address; a group keeps its codes.
  if (address || (conversationId && !conversationId.includes(','))) {
    return <PersonChat me={user.pubkey} code={conversationId} address={address} />;
  }
  if (!conversationId) return <NoChat>{tf('Invalid link (max {n} people).', { n: MAX_GROUP_PARTICIPANTS })}</NoChat>;
  return <LockedChatGate conversationId={conversationId}><ConversationView key={`${user.pubkey}:${conversationId}`} conversationId={conversationId} /></LockedChatGate>;
}

/** A chat by the other person's key or Nostr address, like their page. */
function PersonChat({ me, code, address }: { me: string; code?: string; address?: string }) {
  const { pathname } = useLocation();
  // An open chat never turns into someone else's because an address changed hands.
  const [shown, setShown] = useState<{ address: string; pubkey: string }>();
  // A private group's code looks like a person's; nobody is asked about it.
  const group = !!useConversation(code)?.isGroup;
  const { pubkey, pending, retry } = usePersonAddress(group ? undefined : code, address, {
    base: '/chat', stay: shown && shown.address === address ? shown.pubkey : undefined,
  });
  if (address && pubkey && shown?.address !== address) setShown({ address, pubkey });

  // The worker knows chats by key: tell it which one this address is, so an open chat stays quiet.
  useEffect(() => {
    if (!pubkey || pathname === conversationRoute(pubkey)) return;
    void pushSet('openChat', { path: pathname, chat: pubkey });
    return () => void pushSet('openChat', undefined);
  }, [pubkey, pathname]);

  const conversationId = code ?? pubkey;
  if (conversationId) return <LockedChatGate conversationId={conversationId}><ConversationView key={`${me}:${conversationId}`} conversationId={conversationId} /></LockedChatGate>;
  return pending ? <PageLoading /> : <NoChat retry={retry}>{t('Could not resolve this Nostr address.')}</NoChat>;
}

function NoChat({ children, retry }: { children: string; retry?: () => Promise<unknown> }) {
  return (
    <div className="chat-wallpaper flex flex-1 items-center justify-center p-6">
      <div className="max-w-sm rounded-3xl border border-dashed bg-background/90 p-8 text-center">
        <MessageCircleX className="mx-auto size-10 text-muted-foreground" />
        <h1 className="mt-3 font-display text-xl font-bold">{t('Chat not found')}</h1>
        <p className="mt-2 text-sm text-muted-foreground">{children}</p>
        <div className="mt-1 flex flex-wrap items-center justify-center gap-2">
          {retry && <RetryButton onRetry={retry} />}
          <Button asChild className="mt-4 h-11 rounded-full">
            <Link to="/">{t('Back to chats')}</Link>
          </Button>
        </div>
      </div>
    </div>
  );
}
