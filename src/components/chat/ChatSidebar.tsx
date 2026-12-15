import type { NostrMetadata } from '@nostrify/nostrify';
import { useQueryClient } from '@tanstack/react-query';
import { MessageSquarePlus, ScanLine, Search, SquarePen, WifiOff, X } from 'lucide-react';
import { nip19 } from 'nostr-tools';
import { Tabs } from 'radix-ui';
import { useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';

import { HeaderSearchButton } from '@/components/HeaderSearchButton';
import { AccountMenu } from '@/components/auth/AccountMenu';
import { KeyBackupBanner } from '@/components/auth/KeyBackup';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Bee3D } from '@/components/brand/Bee3D';
import { CallsList } from '@/components/chat/CallsList';
import { ChatListItem } from '@/components/chat/ChatListItem';
import { InboxSetupBanner } from '@/components/chat/InboxSetupBanner';
import { MessageSearchResults } from '@/components/chat/MessageSearchResults';
import { NewChatDialog } from '@/components/chat/NewChatDialog';
import { NotificationsBanner } from '@/components/chat/NotificationsBanner';
import { QrScannerDialog } from '@/components/chat/QrScannerDialog';
import { AppSwitcher } from '@/components/social/AppSwitcher';
import { SpamFold } from '@/components/social/SpamFold';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { useCallHistory } from '@/hooks/useCallHistory';
import { useDM } from '@/hooks/useDM';
import { useRequestNotifications } from '@/hooks/useRequestNotifications';
import { useTrustScores } from '@/hooks/useTrustScore';
import { useOutsiders } from '@/hooks/useWebOfTrust';
import { countWaiting } from '@/lib/dm/outbox';
import type { Conversation } from '@/lib/dm/types';
import { useOnline } from '@/lib/install';
import { findMessageHits, foldText } from '@/lib/search';

import { direction, t, tf } from '@/lib/i18n';
type Tab = 'chats' | 'calls' | 'requests' | 'archived';

/** Offline: says how many of one's messages will go out once the network returns. */
function OfflineNotice({ conversations, owner }: { conversations: Conversation[]; owner: string }) {
  const waiting = countWaiting(conversations, owner);
  if (waiting === 0) return t('No connection. Waiting for network…');
  return waiting === 1 ? t('No connection. 1 message sends when online.') : tf('No connection. {n} messages send when online.', { n: waiting });
}

export function ChatSidebar({ owner, visible: sidebarVisible }: { owner: string; visible: boolean }) {
  const { conversations, status, archivedCount, isArchived, activeConversationId } = useDM();
  const queryClient = useQueryClient();
  const [query, setQuery] = useState('');
  const searchField = useRef<HTMLInputElement>(null);
  const [tab, setTab] = useState<Tab>('chats');
  // App icon shortcuts open straight into "New chat" (/?new) or the scanner (/?scan).
  const [newChatOpen, setNewChatOpen] = useState(() => new URLSearchParams(window.location.search).has('new'));
  const [scannerOpen, setScannerOpen] = useState(() => new URLSearchParams(window.location.search).has('scan'));
  const navigate = useNavigate();
  const online = useOnline();
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.has('new') || params.has('scan')) navigate('/', { replace: true });
  }, [navigate]);
  const callHistory = useCallHistory(conversations);
  // Requests must also be reachable when the only alert is a new follower.
  const tabs: Tab[] = [
    'chats',
    ...(callHistory.length > 0 ? (['calls'] as const) : []),
    'requests',
    ...(archivedCount > 0 ? (['archived'] as const) : []),
  ];
  const activeTab: Tab = tabs.includes(tab) ? tab : 'chats';
  // The spam filter folds away requests from people outside your network: they don't count
  // on the Requests tab, and wait below the others until opened.
  const requesters = useMemo(() => [...new Set(conversations.flatMap(c => c.isRequest ? c.participants : []))], [conversations]);
  const strangers = useOutsiders(requesters);
  // Requests from the most trusted people come first (NIP-85 ranks; newest first among equals).
  const requesterScores = useTrustScores(requesters);
  const [showStrangers, setShowStrangers] = useState(false);
  const fromStranger = useMemo(() => {
    const { outside } = strangers;
    return (c: Conversation) => c.isRequest && c.participants.length > 0 && c.participants.every(p => outside.has(p));
  }, [strangers]);
  const requestPreviews = useMemo(() => conversations.flatMap(c =>
    c.isRequest && !fromStranger(c) && !isArchived(c.id) && c.unreadCount > 0 && c.lastMessage ? [c.lastMessage] : [],
  ), [conversations, isArchived, fromStranger]);
  const requestCount = useRequestNotifications(owner, sidebarVisible && activeTab === 'requests' && !query.trim(), requestPreviews);
  const requestsLabel = requestCount ? tf('Requests · {n}', { n: requestCount }) : t('Requests');

  const tabList = useMemo(() => {
    const list = conversations.filter((c) =>
      activeTab === 'archived' ? isArchived(c.id)
        : !isArchived(c.id) && (activeTab === 'requests' ? c.isRequest && (showStrangers || !fromStranger(c)) : !c.isRequest),
    );
    if (activeTab !== 'requests' || !requesterScores.size) return list;
    const rank = (c: Conversation) => Math.max(-1, ...c.participants.map((p) => requesterScores.get(p)?.rank ?? -1));
    return [...list].sort((a, b) => rank(b) - rank(a));
  }, [conversations, activeTab, isArchived, showStrangers, fromStranger, requesterScores]);
  const strangerCount = useMemo(
    () => activeTab === 'requests' ? conversations.filter(c => !isArchived(c.id) && fromStranger(c)).length : 0,
    [conversations, activeTab, isArchived, fromStranger],
  );

  // Searching covers every chat (requests and archived too): names first, then single messages.
  const deferredQuery = useDeferredValue(query.trim());
  const visible = useMemo(() => {
    const needle = foldText(deferredQuery);
    if (!needle) return tabList;
    const nameOf = (pubkey: string) => {
      const metadata = queryClient.getQueryData<{ metadata?: NostrMetadata }>(['nostr', 'author', pubkey])?.metadata;
      return foldText([metadata?.display_name, metadata?.name, metadata?.nip05, nip19.npubEncode(pubkey)].join(' '));
    };
    return conversations.filter((c: Conversation) => {
      if (c.isSelf && (foldText(t('Saved messages')).includes(needle) || 'saved messages'.includes(needle))) return true;
      if (c.subject && foldText(c.subject).includes(needle)) return true;
      return c.participants.some((p) => nameOf(p).includes(needle));
    });
  }, [tabList, conversations, deferredQuery, queryClient]);
  const messageHits = useMemo(
    () => (deferredQuery ? findMessageHits(conversations, deferredQuery) : []),
    [conversations, deferredQuery],
  );

  const loading = status === 'loading' && conversations.length === 0;

  // On phones an open chat hides the list (display: none), which forgets how far it was
  // scrolled. Keep the place and put it back when the list shows again.
  const listRef = useRef<HTMLElement>(null);
  const listTop = useRef(0);
  useLayoutEffect(() => {
    if (sidebarVisible && listRef.current) listRef.current.scrollTop = listTop.current;
  }, [sidebarVisible]);

  return (
    <Tabs.Root value={activeTab} dir={direction()} onValueChange={value => {
      const next = tabs.find(folder => folder === value);
      if (next) setTab(next);
    }} className="relative flex h-full min-h-0 flex-col">
      <header className="app-bar gap-2 px-3">
        <AppSwitcher current="messenger" compactBelow="xl" className="me-auto hidden md:flex xl:px-0" />
        <h1 className="me-auto ps-1 font-display text-xl font-bold md:hidden">{t('Messenger')}</h1>
        <HeaderSearchButton />
        <Button variant="ghost" size="icon" className="size-11 rounded-full bg-muted md:hidden" title={t('Start a new chat')} aria-label={t('Start a new chat')} onClick={() => setNewChatOpen(true)}>
          <MessageSquarePlus className="size-5" />
        </Button>
        <Button variant="ghost" size="icon" className="size-11 rounded-full bg-muted" aria-label={t('Scan QR code')} onClick={() => setScannerOpen(true)}>
          <ScanLine className="size-5" />
        </Button>
        <AccountMenu />
      </header>

      <div className="px-3 pb-2">
        <div className="relative">
          <Search className="pointer-events-none absolute top-1/2 start-3 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            ref={searchField}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={t('Search chats and messages')}
            aria-label={t('Search chats and messages')}
            dir="auto"
            className="h-10 rounded-full border-transparent bg-muted pe-9 ps-9 shadow-none focus-visible:bg-background"
          />
          {query && (
            <button
              type="button"
              onClick={() => {
                searchField.current?.focus({ preventScroll: true });
                setQuery('');
              }}
              aria-label={t('Clear search')}
              className="absolute top-1/2 end-2 flex size-6 -translate-y-1/2 items-center justify-center rounded-full text-muted-foreground hover:bg-accent pointer-coarse:after:absolute pointer-coarse:after:-inset-2.5"
            >
              <X className="size-4" />
            </button>
          )}
        </div>
      </div>

      {tabs.length > 1 && !deferredQuery && (
        <Tabs.List aria-label={t('Chat folders')} className="page-tabs px-3 pb-2">
          {tabs.map((value) => (
            <Tabs.Trigger key={value} value={value}>
              {value === 'chats'
                ? t('Chats')
                : value === 'calls'
                  ? t('Calls')
                  : value === 'requests'
                    ? requestsLabel
                    : tf('Archived · {n}', { n: archivedCount })}
            </Tabs.Trigger>
          ))}
        </Tabs.List>
      )}

      {!online && (
        <p role="status" className="mx-3 mb-2 flex items-center gap-2 rounded-xl bg-muted px-3 py-2 text-sm text-muted-foreground">
          <WifiOff className="size-4 shrink-0" /> <OfflineNotice conversations={conversations} owner={owner} />
        </p>
      )}

      {/* One prompt at a time: the next shows once the first is handled. */}
      <div className="[&>*:not(:first-child)]:hidden">
        <KeyBackupBanner />
        <InboxSetupBanner />
        <NotificationsBanner />
      </div>

      <Tabs.Content value={activeTab} asChild forceMount
        {...(deferredQuery ? { role: 'region', 'aria-labelledby': undefined, 'aria-label': t('Search results') } : {})}>
        <ScrollArea asChild className="overlay-rail flex-1">
          <nav
            ref={listRef}
            data-messenger-inbox=""
            onScroll={(event) => {
              // A hidden list reports 0: that is not a place to come back to.
              if (event.currentTarget.clientHeight > 0) listTop.current = event.currentTarget.scrollTop;
            }}
            aria-label={t('Conversations')}
            className="px-2 pb-3 md:pb-[calc(var(--safe-bottom)+6rem)]"
          >
            {activeTab === 'requests' && !deferredQuery && (
              <Link className="block px-3 py-2 text-sm font-semibold text-primary" to="/social/people?list=followers">{t('Followers')}</Link>
            )}
            {activeTab === 'calls' && !deferredQuery ? (
              <CallsList entries={callHistory} />
            ) : loading ? (
              <ChatListSkeleton />
            ) : visible.length > 0 || messageHits.length > 0 ? (
              <>
                {visible.length > 0 && (
                  <ul className="space-y-0.5">
                    {deferredQuery && messageHits.length > 0 && (
                      <li className="px-3 pt-1 pb-1 text-xs font-bold tracking-wide text-muted-foreground uppercase">{t('Chats')}</li>
                    )}
                    {activeTab === 'requests' && !deferredQuery && (
                      <li className="px-3 pt-1 pb-2 text-xs text-muted-foreground">
                        {t('People you don\'t follow. Reply to accept.')}
                      </li>
                    )}
                    {visible.map((conversation) => (
                      <li key={conversation.id}>
                        <ChatListItem conversation={conversation} active={conversation.id === activeConversationId} />
                      </li>
                    ))}
                  </ul>
                )}
                <MessageSearchResults hits={messageHits} query={deferredQuery} />
              </>
            ) : deferredQuery ? (
              <p className="px-4 py-10 text-center text-sm text-muted-foreground">{t('No results.')}</p>
            ) : activeTab === 'requests' ? (
              !strangerCount && <p className="px-4 py-10 text-center text-sm text-muted-foreground">{t('No message requests.')}</p>
            ) : (
              <EmptyChats onNewChat={() => setNewChatOpen(true)} />
            )}
            {activeTab === 'requests' && !deferredQuery && (
              <SpamFold count={strangerCount} open={showStrangers} checking={strangers.checking}
                onToggle={() => setShowStrangers(open => !open)} className="mt-1 rounded-xl border-b-0 px-3 sm:px-3" />
            )}
          </nav>
        </ScrollArea>
      </Tabs.Content>

      <button
        type="button"
        onClick={() => setNewChatOpen(true)}
        aria-label={t('Start a new chat')}
        className="absolute end-5 bottom-[calc(var(--safe-bottom)+1.25rem)] hidden size-14 md:flex items-center justify-center rounded-[50%] bg-primary text-primary-foreground transition-transform hover:scale-105 active:scale-95 focus-visible:ring-4 focus-visible:ring-ring/40 focus-visible:outline-none motion-reduce:transition-none"
      >
        <MessageSquarePlus className="size-6" />
      </button>

      <NewChatDialog open={newChatOpen} onOpenChange={setNewChatOpen} onScan={() => setScannerOpen(true)} />
      <QrScannerDialog open={scannerOpen} onOpenChange={setScannerOpen} />
    </Tabs.Root>
  );
}

function ChatListSkeleton() {
  return (
    <div role="group" className="space-y-1 px-1" aria-busy="true" aria-label={t('Loading chats')}>
      {Array.from({ length: 7 }, (_, index) => (
        <div key={index} className="flex items-center gap-3 px-2 py-2.5">
          <Skeleton className="size-13 rounded-full" />
          <div className="flex-1 space-y-2">
            <Skeleton className="h-4 w-2/5" />
            <Skeleton className="h-3 w-4/5" />
          </div>
        </div>
      ))}
    </div>
  );
}

function EmptyChats({ onNewChat }: { onNewChat: () => void }) {
  return (
    <div className="mx-2 mt-6 rounded-2xl border border-dashed px-6 py-10 text-center">
      <Bee3D className="mx-auto size-36 md:hidden" />
      <p className="mt-1 font-display text-lg font-bold">{t('No chats yet')}</p>
      <p className="mx-auto mt-1 max-w-xs text-sm text-muted-foreground">
        {t('Start a chat and send a BUZZ.')}
      </p>
      <Button className="mt-5 rounded-full" onClick={onNewChat}>
        <SquarePen /> {t('New chat')}
      </Button>
    </div>
  );
}
