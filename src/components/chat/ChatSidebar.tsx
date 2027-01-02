import { ChatListSkeleton } from '@/components/loading/ContentSkeletons';
import type { NostrMetadata } from '@nostrify/nostrify';
import { useQueryClient } from '@tanstack/react-query';
import { ArchiveRestore, ArrowLeft, FolderPlus, Loader2, Lock, MessageCircle, MessageSquarePlus, Pencil, ScanLine, Search, SquarePen, WifiOff, X } from 'lucide-react';
import { nip19 } from 'nostr-tools';
import { Tabs } from 'radix-ui';
import { useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';

import { HeaderSearchButton } from '@/components/HeaderSearchButton';
import { AccountMenu } from '@/components/auth/AccountMenu';
import { AndroidUpdateBanner } from '@/components/AndroidUpdate';
import { KeyBackupBanner } from '@/components/auth/KeyBackup';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Bee3D } from '@/components/brand/Bee3D';
import { AwayBar } from '@/components/chat/AwayBar';
import { LiveLocationBar } from '@/components/chat/LiveLocationBar';
import { CallsList } from '@/components/chat/CallsList';
import { DeleteChatDialog } from '@/components/chat/ChatActions';
import { ChatListItem } from '@/components/chat/ChatListItem';
import { ChatFoldersDialog, FolderDialog } from '@/components/chat/FolderDialog';
import { CallsReadyBanner } from '@/components/chat/CallsReadyBanner';
import { InboxSetupBanner } from '@/components/chat/InboxSetupBanner';
import { OpenLockedChatsDialog } from '@/components/chat/LockedChats';
import { MessageSearchResults } from '@/components/chat/MessageSearchResults';
import { MuteDialog } from '@/components/chat/MuteDialog';
import { NewChatDialog } from '@/components/chat/NewChatDialog';
import { NotificationsBanner } from '@/components/chat/NotificationsBanner';
import { QrScannerDialog } from '@/components/chat/QrScannerDialog';
import { AppSwitcher } from '@/components/social/AppSwitcher';
import { SpamFold } from '@/components/social/SpamFold';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useCallHistory } from '@/hooks/useCallHistory';
import { useChatBackup } from '@/hooks/useChatBackup';
import { useChatLock, useHoldChats } from '@/hooks/useChatLock';
import { useDM } from '@/hooks/useDM';
import { useLockChat } from '@/hooks/useLockChat';
import { useRequestNotifications } from '@/hooks/useRequestNotifications';
import { useTrustScores } from '@/hooks/useTrustScore';
import { useOutsiders } from '@/hooks/useWebOfTrust';
import { closeChats } from '@/lib/chatLock';
import { countWaiting } from '@/lib/dm/outbox';
import { MAX_FOLDERS } from '@/lib/dm/folders';
import type { Conversation } from '@/lib/dm/types';
import { nicknameOf } from '@/lib/nicknames';
import { useOnline } from '@/lib/install';
import { findMessageHits, foldText } from '@/lib/search';
import { cn } from '@/lib/utils';

import { direction, locale, t, tf } from '@/lib/i18n';
type Tab = 'chats' | 'calls' | 'requests' | 'archived';

/** Quick filters of the Chats tab: one of these, or the id of a folder the user made. */
type ChatFilter = string;
const FILTERS: readonly { value: ChatFilter; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'unread', label: 'Unread' },
  { value: 'groups', label: 'Groups' },
];
/** With fewer chats than this there is nothing worth filtering. */
const FILTERS_FROM = 8;
/** The chosen filter lasts as long as the tab does. */
const FILTER_KEY = 'nostr-buzz:chat-filter';

function loadFilter(): ChatFilter {
  try {
    const saved = sessionStorage.getItem(FILTER_KEY);
    return saved || 'all';
  } catch {
    return 'all';
  }
}

/** Rows drawn at first, and added each time the end of the list comes near. */
const PAGE = 60;

/** Offline: says how many of one's messages will go out once the network returns. */
function OfflineNotice({ conversations, owner }: { conversations: Conversation[]; owner: string }) {
  const waiting = countWaiting(conversations, owner);
  if (waiting === 0) return t('No connection. Waiting for network…');
  return waiting === 1 ? t('No connection. 1 message sends when online.') : tf('No connection. {n} messages send when online.', { n: waiting });
}

/** The filters above the chats and the folder buttons beside them: one height, larger under a finger. */
const FILTER_PILL = 'relative inline-flex h-8 shrink-0 items-center justify-center rounded-full text-sm font-medium transition-colors after:absolute after:-inset-1 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none motion-reduce:transition-none pointer-coarse:h-10 pointer-coarse:text-[15px]';
const FILTER_REST = 'bg-muted text-foreground hover:bg-accent hover:text-accent-foreground';

export function ChatSidebar({ owner, visible: sidebarVisible }: { owner: string; visible: boolean }) {
  const { conversations: everyChat, folders, status, isArchived, isMarkedUnread, activeConversationId, isChatLocked, lockedChats } = useDM();
  // Locked chats have a list of their own, behind the PIN.
  const { locked: lockedIds, open: lockOpen } = useChatLock(owner);
  const conversations = useMemo(() => everyChat.filter((c) => !lockedIds.has(c.id)), [everyChat, lockedIds]);
  const [wantsLocked, setWantsLocked] = useState(false);
  const [askingPin, setAskingPin] = useState(false);
  const inLocked = wantsLocked && lockOpen && lockedChats.count > 0;
  if (wantsLocked && !inLocked) setWantsLocked(false);
  useHoldChats(inLocked && sidebarVisible);
  const { lock, dialog: lockDialog } = useLockChat();
  const archivedCount = useMemo(() => conversations.filter((c) => isArchived(c.id)).length, [conversations, isArchived]);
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
  // Quick filters, for the Chats tab once it holds enough chats to need them.
  const [chosenFilter, setChosenFilter] = useState(loadFilter);
  const chatCount = useMemo(() => conversations.filter((c) => !c.isRequest && !isArchived(c.id)).length, [conversations, isArchived]);
  const canFilter = activeTab === 'chats' && (folders.length > 0 || chatCount >= FILTERS_FROM);
  const folder = canFilter ? folders.find((item) => item.id === chosenFilter) : undefined;
  const filter: ChatFilter = folder || (canFilter && FILTERS.some(({ value }) => value === chosenFilter)) ? chosenFilter : 'all';
  const chooseFilter = (next: ChatFilter) => {
    setChosenFilter(next);
    try {
      sessionStorage.setItem(FILTER_KEY, next);
    } catch {
      // Not remembered: the filter still works.
    }
  };
  const listed = useMemo(() => {
    if (inLocked) return everyChat.filter((c) => isChatLocked(c.id));
    if (filter === 'all') return tabList;
    if (folder) return tabList.filter((c) => folder.chats.includes(c.id));
    if (filter === 'groups') return tabList.filter((c) => c.isGroup);
    // The open chat stays, so it does not slip away the moment it is read.
    return tabList.filter((c) => c.unreadCount > 0 || c.unreadMentions > 0 || isMarkedUnread(c.id) || c.id === activeConversationId);
  }, [tabList, filter, folder, activeConversationId, isMarkedUnread, inLocked, everyChat, isChatLocked]);

  const strangerCount = useMemo(
    () => activeTab === 'requests' ? conversations.filter(c => !isArchived(c.id) && fromStranger(c)).length : 0,
    [conversations, activeTab, isArchived, fromStranger],
  );

  // Searching covers every chat (requests and archived too): names first, then single messages.
  const deferredQuery = useDeferredValue(query.trim());
  const visible = useMemo(() => {
    const needle = foldText(deferredQuery);
    if (!needle) return listed;
    const nameOf = (pubkey: string) => {
      const metadata = queryClient.getQueryData<{ metadata?: NostrMetadata }>(['nostr', 'author', pubkey])?.metadata;
      return foldText([nicknameOf(pubkey), metadata?.display_name, metadata?.name, metadata?.nip05, nip19.npubEncode(pubkey)].join(' '));
    };
    return everyChat.filter((c: Conversation) => {
      if (c.isSelf && (foldText(t('Saved messages')).includes(needle) || 'saved messages'.includes(needle))) return true;
      if (c.subject && foldText(c.subject).includes(needle)) return true;
      return c.participants.some((p) => nameOf(p).includes(needle));
    });
  }, [listed, everyChat, deferredQuery, queryClient]);
  const messageHits = useMemo(
    () => (deferredQuery ? findMessageHits(everyChat, deferredQuery) : []),
    [everyChat, deferredQuery],
  );

  const loading = status === 'loading' && everyChat.length === 0 && !lockedChats.count;

  // On phones an open chat hides the list (display: none), which forgets how far it was
  // scrolled. Keep the place and put it back when the list shows again.
  const listRef = useRef<HTMLElement>(null);
  const listTop = useRef(0);
  useLayoutEffect(() => {
    if (sidebarVisible && listRef.current) listRef.current.scrollTop = listTop.current;
  }, [sidebarVisible]);

  // A long list is drawn a part at a time: more rows come in as the end nears.
  const windowKey = `${inLocked ? 'locked' : activeTab}|${filter}|${deferredQuery}`;
  const [drawn, setDrawn] = useState({ key: windowKey, count: PAGE });
  const drawnCount = typeof IntersectionObserver === 'undefined' ? Infinity : drawn.key === windowKey ? drawn.count : PAGE;
  const hasMore = visible.length > drawnCount;
  const rows = hasMore ? visible.slice(0, drawnCount) : visible;
  const moreRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const sentinel = moreRef.current;
    if (!hasMore || !sentinel) return;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) setDrawn({ key: windowKey, count: drawnCount + PAGE });
    }, { root: listRef.current, rootMargin: '0px 0px 800px 0px' });
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [hasMore, windowKey, drawnCount]);

  // One mute dialog and one delete dialog for the whole list.
  const [editing, setEditing] = useState<{ folderId?: string }>();
  const [placing, setPlacing] = useState<string>();
  const [asked, setAsked] = useState<{ kind: 'mute' | 'delete'; id: string }>();
  const [askOpen, setAskOpen] = useState(false);
  const ask = (kind: 'mute' | 'delete') => (conversation: Conversation) => {
    setAsked({ kind, id: conversation.id });
    setAskOpen(true);
  };
  const askMute = ask('mute');
  const askDelete = ask('delete');

  return (
    <Tabs.Root value={activeTab} dir={direction()} onValueChange={value => {
      const next = tabs.find(folder => folder === value);
      if (next) setTab(next);
    }} className="relative flex h-full min-h-0 flex-col">
      <header className="app-bar gap-1 px-3 min-[400px]:gap-2">
        <AppSwitcher current="messenger" compactBelow="xl" className="me-auto hidden md:flex xl:px-0" />
        {/* Three round buttons on a phone. Scan is in New chat there. */}
        <h1 className="me-auto flex min-w-0 items-center gap-2 ps-1 font-display text-xl font-bold md:hidden">
          <MessageCircle aria-hidden="true" className="size-6 shrink-0 text-amber-700 dark:text-amber-400" />
          <span className="truncate">{t('Chats')}</span>
        </h1>
        <HeaderSearchButton assistant={false} />
        <Button variant="ghost" size="icon" className="size-11 rounded-full bg-muted md:hidden" title={t('Start a new chat')} aria-label={t('Start a new chat')} onClick={() => setNewChatOpen(true)}>
          <MessageSquarePlus className="size-5" />
        </Button>
        <Button variant="ghost" size="icon" className="hidden size-11 rounded-full bg-muted md:inline-flex" aria-label={t('Scan QR code')} onClick={() => setScannerOpen(true)}>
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

      {inLocked && !deferredQuery && (
        <div className="flex items-center gap-1 px-3 pb-2">
          <Button variant="ghost" size="icon" className="size-11 shrink-0 rounded-full" aria-label={t('Back to chats')} onClick={() => setWantsLocked(false)}>
            <ArrowLeft className="rtl:-scale-x-100" />
          </Button>
          <h2 className="min-w-0 flex-1 truncate font-display text-lg font-bold">{t('Locked chats')}</h2>
          <Button variant="ghost" className="h-11 rounded-full px-4" onClick={() => closeChats()}><Lock /> {t('Lock now')}</Button>
        </div>
      )}

      {tabs.length > 1 && !deferredQuery && !inLocked && (
        <Tabs.List aria-label={t('Chat folders')} className="page-tabs px-3 pb-2">
          {tabs.map((value) => (
            <Tabs.Trigger key={value} value={value}>
              {value === 'chats'
                ? t('All')
                : value === 'calls'
                  ? t('Calls')
                  : value === 'requests'
                    ? requestsLabel
                    : tf('Archived · {n}', { n: archivedCount })}
            </Tabs.Trigger>
          ))}
        </Tabs.List>
      )}

      {canFilter && !deferredQuery && !inLocked && (
        <ScrollArea axis="x" className="shrink-0">
        <div role="group" aria-label={t('Filter chats')} className="flex w-max items-center gap-2 px-3 pt-0.5 pb-2 pointer-coarse:pt-1.5">
          {[...FILTERS.map(({ value, label }) => ({ value, label: t(label) })), ...folders.map(({ id, name }) => ({ value: id, label: name }))].map(({ value, label }) => (
            <button
              key={value}
              type="button"
              aria-pressed={filter === value}
              onClick={() => chooseFilter(value)}
              className={cn(
                FILTER_PILL, 'px-3 pointer-coarse:px-4',
                filter === value ? 'bg-primary text-primary-foreground' : FILTER_REST,
              )}
            >
              <bdi>{label}</bdi>
            </button>
          ))}
          {folder && (
            <button type="button" className={cn(FILTER_PILL, FILTER_REST, 'aspect-square')} aria-label={t('Edit folder')} title={t('Edit folder')} onClick={() => setEditing({ folderId: folder.id })}>
              <Pencil aria-hidden="true" className="size-4 pointer-coarse:size-5" />
            </button>
          )}
          {folders.length < MAX_FOLDERS && (
            <button type="button" className={cn(FILTER_PILL, FILTER_REST, 'aspect-square')} aria-label={t('New folder')} title={t('New folder')} onClick={() => setEditing({})}>
              <FolderPlus aria-hidden="true" className="size-4 pointer-coarse:size-5" />
            </button>
          )}
        </div>
        </ScrollArea>
      )}

      {!online && (
        <p role="status" className="mx-3 mb-2 flex items-center gap-2 rounded-xl bg-muted px-3 py-2 text-sm text-muted-foreground">
          <WifiOff className="size-4 shrink-0" /> <OfflineNotice conversations={conversations} owner={owner} />
        </p>
      )}

      <LiveLocationBar className="mx-3 mb-2 rounded-2xl" />
      <AwayBar />

      {/* One prompt at a time: the next shows once the first is handled. */}
      <div className="[&>*:not(:first-child)]:hidden">
        <KeyBackupBanner />
        <AndroidUpdateBanner />
        <InboxSetupBanner />
        <CallsReadyBanner />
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
            {activeTab === 'chats' && !deferredQuery && !inLocked && lockedChats.count > 0 && (
              <button type="button" onClick={() => (lockOpen ? setWantsLocked(true) : setAskingPin(true))}
                className="flex min-h-12 w-full items-center gap-3 rounded-xl px-3 py-2 text-start transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset">
                <span aria-hidden="true" className="grid w-13 shrink-0 place-items-center text-muted-foreground"><Lock className="size-5" /></span>
                <span className="min-w-0 flex-1 truncate font-semibold">{t('Locked chats')}</span>
                {lockedChats.unread > 0 && (
                  <span className="grid h-5.5 min-w-5.5 place-items-center rounded-full bg-primary px-1.5 text-[0.8125rem] font-bold text-primary-foreground">
                    <span><span className="sr-only">{t('Unread')} </span>{lockedChats.unread.toLocaleString(locale())}</span>
                  </span>
                )}
              </button>
            )}
            {activeTab === 'requests' && !deferredQuery && !inLocked && (
              <Link className="block px-3 py-2 text-sm font-semibold text-primary" to="/social/people?list=followers">{t('Followers')}</Link>
            )}
            {activeTab === 'calls' && !deferredQuery && !inLocked ? (
              <CallsList entries={callHistory} />
            ) : loading ? (
              <ChatListSkeleton />
            ) : visible.length > 0 || messageHits.length > 0 ? (
              <>
                {visible.length > 0 && (
                  <ul>
                    {deferredQuery && messageHits.length > 0 && (
                      <li className="px-3 pt-1 pb-1 text-xs font-bold tracking-wide text-muted-foreground uppercase">{t('Chats')}</li>
                    )}
                    {activeTab === 'requests' && !deferredQuery && !inLocked && (
                      <li className="px-3 pt-1 pb-2 text-xs text-muted-foreground">
                        {t('People you don\'t follow. Reply to accept.')}
                      </li>
                    )}
                    {rows.map((conversation) => (
                      <li key={conversation.id} className="group/conversation">
                        <ChatListItem conversation={conversation} active={conversation.id === activeConversationId} onMute={askMute} onFolders={(c) => setPlacing(c.id)} onLock={(c) => lock(c.id)} onDelete={askDelete} />
                      </li>
                    ))}
                  </ul>
                )}
                {hasMore && <div ref={moreRef} aria-hidden="true" className="h-px" />}
                <MessageSearchResults hits={messageHits} query={deferredQuery} />
              </>
            ) : deferredQuery ? (
              <p className="px-4 py-10 text-center text-sm text-muted-foreground">{t('No results.')}</p>
            ) : activeTab === 'requests' ? (
              !strangerCount && <p className="px-4 py-10 text-center text-sm text-muted-foreground">{t('No message requests.')}</p>
            ) : filter !== 'all' ? (
              <p className="px-4 py-10 text-center text-sm text-muted-foreground">{folder ? t('This folder is empty.') : filter === 'unread' ? t('No unread chats.') : t('No groups.')}</p>
            ) : lockedChats.count > 0 ? null : (
              <EmptyChats onNewChat={() => setNewChatOpen(true)} />
            )}
            {activeTab === 'requests' && !deferredQuery && !inLocked && (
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

      {editing && <FolderDialog folderId={editing.folderId} onClose={() => setEditing(undefined)} />}
      {placing && <ChatFoldersDialog conversationId={placing} onClose={() => setPlacing(undefined)} />}
      {asked && (
        <>
          <MuteDialog conversationId={asked.id} open={askOpen && asked.kind === 'mute'} onOpenChange={setAskOpen} />
          <DeleteChatDialog conversationId={asked.id} open={askOpen && asked.kind === 'delete'} onOpenChange={setAskOpen}
            onDeleted={() => {
              // Replace, so Back cannot return to the chat that was just deleted.
              if (asked.id === activeConversationId) navigate('/', { replace: true });
            }} />
        </>
      )}
      {lockDialog}
      {askingPin && <OpenLockedChatsDialog onClose={() => setAskingPin(false)} onOpen={() => { setAskingPin(false); setWantsLocked(true); }} />}
      <NewChatDialog open={newChatOpen} onOpenChange={setNewChatOpen} onScan={() => setScannerOpen(true)} />
      <QrScannerDialog open={scannerOpen} onOpenChange={setScannerOpen} />
    </Tabs.Root>
  );
}

function EmptyChats({ onNewChat }: { onNewChat: () => void }) {
  const { busy, restore } = useChatBackup();
  const picker = useRef<HTMLInputElement>(null);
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
      <Button variant="ghost" className="mt-2 rounded-full" disabled={!!busy} onClick={() => picker.current?.click()}>
        {busy ? <Loader2 className="motion-safe:animate-spin" /> : <ArchiveRestore />} {t('Restore a backup')}
      </Button>
      <input ref={picker} type="file" hidden aria-label={t('Restore a backup')} onChange={(event) => {
        const file = event.target.files?.[0];
        event.target.value = '';
        if (file) void restore(file);
      }} />
    </div>
  );
}
