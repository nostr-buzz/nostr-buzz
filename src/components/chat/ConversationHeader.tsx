import { markInAppBack } from '@/lib/backNavigation';
import {
  AlertTriangle,
  Archive,
  ArchiveRestore,
  ArrowLeft,
  Ban,
  Bell,
  BellOff,
  Copy,
  Download,
  Images,
  Info,
  Lock,
  Ellipsis,
  MoreVertical,
  Phone,
  Pin,
  Presentation,
  PinOff,
  Search,
  ShieldCheck,
  Timer,
  Trash2,
  Video,
  Zap,
} from 'lucide-react';
import { nip19 } from 'nostr-tools';
import { type ReactNode, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { useNavigate } from 'react-router-dom';

import { ZapDialog } from '@/components/social/ZapDialog';

import { BlockDialog } from '@/components/chat/BlockControls';
import { ChatEncryptionDialog, ChatEncryptionMenu } from '@/components/chat/ChatEncryptionMenu';
import { DisappearingDialog } from '@/components/chat/DisappearingDialog';
import { SharedGallery } from '@/components/chat/SharedGallery';
import { AuthorName, ConversationTitle } from '@/components/chat/UserAvatar';
import { ConversationStoryAvatar } from '@/components/social/StoryAvatar';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogBody,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { useAuthor } from '@/hooks/useAuthor';
import { useBlockActions, useIsBlocked } from '@/hooks/useBlockList';
import { useCalls } from '@/hooks/useCalls';
import { useChatExport } from '@/hooks/useChatExport';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useDM } from '@/hooks/useDM';
import { useDMRelayInfo } from '@/hooks/useDMRelays';
import { useToast } from '@/hooks/useToast';
import { watchRelativeTime } from '@/lib/relativeTime';
import { timerLabel } from '@/lib/dm/disappearing';
import { JUMP_TO_MESSAGE_EVENT } from '@/lib/dm/conversation';
import type { Conversation } from '@/lib/dm/types';
import { useOnline } from '@/lib/install';
import { createMeeting, meetingError, meetingPath } from '@/lib/meetings/api';
import { canZap } from '@/lib/zap';

import { t } from '@/lib/i18n';
interface ConversationHeaderProps {
  conversation: Conversation;
  onOpenInfo: () => void;
  /** Open the in-chat search bar. */
  onSearch: () => void;
}

/** How long after someone last wrote here "Active ..." still says something useful. */
const ACTIVE_WINDOW_MS = 24 * 60 * 60 * 1000;

/**
 * "Active now", "Active 5 minutes ago": kept current by the shared clock. Older than a day it
 * says little about the person (they may be busy in other chats), so `fallback` shows instead.
 */
function ActiveLabel({ seconds, fallback }: { seconds: number; fallback: ReactNode }) {
  const clock = useMemo(() => watchRelativeTime(seconds * 1000, false), [seconds]);
  const label = useSyncExternalStore(clock.subscribe, clock.getSnapshot, clock.getSnapshot);
  const isRecent = () => Date.now() - seconds * 1000 < ACTIVE_WINDOW_MS;
  const recent = useSyncExternalStore(clock.subscribe, isRecent, isRecent);
  return recent ? <>{t('Active')} {label}</> : <>{fallback}</>;
}

export function ConversationHeader({ conversation, onOpenInfo, onSearch }: ConversationHeaderProps) {
  const navigate = useNavigate();
  const { toast } = useToast();
  const { typingPeer, isMuted, toggleMute, isPinned, togglePin, deleteChat, isArchived, toggleArchive,
    usesBasicSecurity, canEncrypt, canSendBasic, sendText } = useDM();
  const { user } = useCurrentUser();
  const [zapOpen, setZapOpen] = useState(false);
  const [startingMeeting, setStartingMeeting] = useState(false);
  const archived = isArchived(conversation.id);
  const [timerOpen, setTimerOpen] = useState(false);
  const [galleryOpen, setGalleryOpen] = useState(false);
  const optionsButton = useRef<HTMLButtonElement>(null);
  const openingGallery = useRef(false);
  const [encryptionOpen, setEncryptionOpen] = useState(false);
  const basic = usesBasicSecurity(conversation.id);
  const canSetTimer = !basic && canEncrypt && !conversation.group?.removed && !conversation.group?.isMuted;
  const [confirmDelete, setConfirmDelete] = useState(false);
  // nostr.buzz groups are left from Group info instead.
  const canDeleteChat = !conversation.group && conversation.messages.length > 0;
  const other = !conversation.isGroup && !conversation.isSelf ? conversation.participants[0] : undefined;
  const author = useAuthor(other);
  const relayInfo = useDMRelayInfo(other);
  const calls = useCalls();
  const blocked = useIsBlocked(other);
  const { unblock } = useBlockActions();
  const [confirmBlock, setConfirmBlock] = useState(false);
  const { exportChat } = useChatExport();
  const canCall = !!other && !blocked && canEncrypt && calls.supported && calls.phase === 'idle';
  const canPost = !!user && !conversation.isSelf && !blocked && !conversation.group?.removed && !conversation.group?.isMuted &&
    (basic ? canSendBasic : canEncrypt);
  const canSendSats = !!other && !blocked && canZap(author.data?.metadata);

  // A new room with a link nobody can guess; the link goes into this chat, then the room opens.
  const startMeeting = async () => {
    if (!user || startingMeeting) return;
    setStartingMeeting(true);
    try {
      const slug = `chat-${crypto.randomUUID().replaceAll('-', '').slice(0, 12)}`;
      const info = await createMeeting(slug, t('Meeting'), '', user, AbortSignal.timeout(20_000));
      await sendText(conversation.id, window.location.origin + meetingPath(info.slug));
      void navigate(meetingPath(info.slug));
    } catch (reason) {
      toast({ title: t('Could not start the meeting'), description: meetingError(reason), variant: 'destructive' });
    } finally {
      setStartingMeeting(false);
    }
  };
  const muted = isMuted(conversation.id);
  const pinned = isPinned(conversation.id);

  const noInbox = !!other && relayInfo.isSuccess && relayInfo.data.inbox.length === 0 && !basic;

  const online = useOnline();
  const isTyping = online && !!other && typingPeer === other && !blocked;
  // Nostr has no presence, and announcing one would tell everyone when a person is around.
  // What is already known is when they last wrote here, so that is what is shown.
  const lastWrote = useMemo(
    () => (other && !blocked ? conversation.messages.findLast((message) => message.pubkey === other)?.created_at : undefined),
    [conversation.messages, other, blocked],
  );
  const subtitle = !online
    ? t('Waiting for network…')
    : conversation.isSelf
    ? t('Private notes')
    : conversation.group?.removed
      ? t('Not a member')
      : conversation.isGroup
      ? `${conversation.participants.length + 1} ${t('members')}`
      : basic
        ? t('Enhanced security off')
        : author.data?.metadata?.nip05 || t('End-to-end encrypted');

  const copyNpub = async () => {
    if (!other) return;
    try {
      await navigator.clipboard.writeText(nip19.npubEncode(other));
      toast({ title: t('npub copied') });
    } catch {
      toast({ title: t('Could not copy'), variant: 'destructive' });
    }
  };

  return (
    <>
      <header className="app-bar z-10 gap-1.5 border-b bg-background/85 px-2 backdrop-blur-md md:gap-2 md:px-4">
        <Button
          variant="ghost"
          size="icon"
          className="shrink-0 rounded-full md:hidden"
          aria-label={t('Back to chats')}
          onClick={() => {
            // Step back when the list is the previous page, so the system back button does
            // not reopen this chat afterwards. Opened directly (a notification): go to the list.
            if (window.history.state?.idx > 0) { markInAppBack(); navigate(-1); }
            else navigate('/', { replace: true });
          }}
        >
          <ArrowLeft className="size-5" />
        </Button>

        <div className="relative flex min-w-0 flex-1 items-center gap-3 rounded-xl p-1 transition-colors hover:bg-accent/60">
          <ConversationStoryAvatar conversation={conversation} className="size-10" />
          <button type="button" onClick={onOpenInfo}
            className="min-w-0 flex-1 text-start after:absolute after:inset-0 after:rounded-xl focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-ring">
            <ConversationTitle conversation={conversation} className="block truncate leading-tight font-semibold" />
            <span className="flex items-center gap-1 truncate text-xs text-muted-foreground">
              {isTyping ? <Ellipsis className="size-4 shrink-0 text-amber-600 motion-safe:animate-pulse" /> : <Lock className="size-3 shrink-0" />}
              <span aria-live="polite" className="truncate">{isTyping ? t('Typing…') : online && lastWrote !== undefined && !basic ? <ActiveLabel seconds={lastWrote} fallback={subtitle} /> : subtitle}</span>
              {!basic && conversation.disappearAfter > 0 && (
                <span className="flex shrink-0 items-center gap-0.5" aria-label={`${t('Messages disappear after')} ${t(timerLabel(conversation.disappearAfter))}`}>
                  <Timer className="size-3" /> {t(timerLabel(conversation.disappearAfter))}
                </span>
              )}
            </span>
          </button>
        </div>

        {canCall && (
          <>
            <Button variant="ghost" size="icon" className="shrink-0 rounded-full" aria-label={t('Voice call')} onClick={() => calls.startCall(other, false)}>
              <Phone className="size-5" />
            </Button>
            <Button
              variant="ghost"
              size="icon"
              className="hidden shrink-0 rounded-full sm:inline-flex"
              aria-label={t('Video call')}
              onClick={() => calls.startCall(other, true)}
            >
              <Video className="size-5" />
            </Button>
          </>
        )}

        <Button variant="ghost" size="icon" className="hidden shrink-0 rounded-full md:inline-flex" aria-label={t('Search this chat')} onClick={onSearch}>
          <Search className="size-5" />
        </Button>

        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button ref={optionsButton} variant="ghost" size="icon" className="shrink-0 rounded-full" aria-label={t('Chat options')}>
              <MoreVertical className="size-5" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            align="end"
            collisionPadding={8}
            className="w-64 max-w-(--radix-dropdown-menu-content-available-width) whitespace-nowrap"
            onCloseAutoFocus={event => {
              if (openingGallery.current) { event.preventDefault(); openingGallery.current = false; }
            }}
          >
            <DropdownMenuItem onSelect={onOpenInfo}>
              <Info /> {conversation.isGroup ? t('Group info') : t('View profile')}
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={onSearch}>
              <Search /> {t('Search')}
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => { openingGallery.current = true; setGalleryOpen(true); }}>
              <Images /> {t('Shared gallery')}
            </DropdownMenuItem>
            {other && !blocked && <ChatEncryptionMenu conversationId={conversation.id} openMobile={() => setEncryptionOpen(true)} />}
            {canCall && (
              <>
                <DropdownMenuItem onSelect={() => calls.startCall(other, false)}>
                  <Phone /> {t('Voice call')}
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => calls.startCall(other, true)}>
                  <Video /> {t('Video call')}
                </DropdownMenuItem>
              </>
            )}
            {canPost && (
              <DropdownMenuItem disabled={startingMeeting} onSelect={() => void startMeeting()}>
                <Presentation /> {t('Start a meeting')}
              </DropdownMenuItem>
            )}
            {canSendSats && (
              <DropdownMenuItem onSelect={() => setZapOpen(true)}>
                <Zap /> {t('Send sats')}
              </DropdownMenuItem>
            )}
            {other && (
              <DropdownMenuItem onSelect={() => void copyNpub()}>
                <Copy /> {t('Copy npub')}
              </DropdownMenuItem>
            )}
            {canSetTimer && (
              <DropdownMenuItem onSelect={() => setTimerOpen(true)}>
                <Timer /> {t('Disappearing messages')}
              </DropdownMenuItem>
            )}
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => togglePin(conversation.id)}>
              {pinned ? <PinOff /> : <Pin />} {pinned ? t('Unpin chat') : t('Pin chat')}
            </DropdownMenuItem>
            {!conversation.isSelf && (
              <DropdownMenuItem onSelect={() => toggleMute(conversation.id)}>
                {muted ? <Bell /> : <BellOff />} {muted ? t('Unmute') : t('Mute notifications')}
              </DropdownMenuItem>
            )}
            {(conversation.messages.length > 0 || conversation.group) && (
              <DropdownMenuItem onSelect={() => toggleArchive(conversation.id)}>
                {archived ? <ArchiveRestore /> : <Archive />} {archived ? t('Unarchive') : t('Archive chat')}
              </DropdownMenuItem>
            )}
            {conversation.messages.length > 0 && (
              <DropdownMenuItem onSelect={() => void exportChat(conversation)}>
                <Download /> {t('Export chat')}
              </DropdownMenuItem>
            )}
            {canDeleteChat && (
              <DropdownMenuItem variant="destructive" onSelect={() => setConfirmDelete(true)}>
                <Trash2 /> {t('Delete chat')}
              </DropdownMenuItem>
            )}
            {other && (
              <>
                <DropdownMenuSeparator />
                {blocked ? (
                  <DropdownMenuItem onSelect={() => unblock(other)}>
                    <ShieldCheck /> {t('Unblock')}
                  </DropdownMenuItem>
                ) : (
                  <DropdownMenuItem variant="destructive" onSelect={() => setConfirmBlock(true)}>
                    <Ban /> {t('Block')}
                  </DropdownMenuItem>
                )}
              </>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      </header>
      {galleryOpen && <SharedGallery conversation={conversation} blocked={blocked} onClose={() => setGalleryOpen(false)}
        onReturnFocus={id => {
          const opener = optionsButton.current;
          if (!opener) return;
          opener.focus({ preventScroll: true });
          if (!id) return;
          window.dispatchEvent(new CustomEvent(JUMP_TO_MESSAGE_EVENT, { detail: id }));
          // The timeline may need to mount an older page before its message can take focus.
          requestAnimationFrame(() => {
            const target = document.getElementById(`msg-${id}`);
            if (!target || document.activeElement !== opener) return;
            target.tabIndex = -1;
            target.focus({ preventScroll: true });
          });
        }} />}
      {other && <BlockDialog pubkey={other} open={confirmBlock} onOpenChange={setConfirmBlock} />}
      {other && !blocked && <ChatEncryptionDialog conversationId={conversation.id} open={encryptionOpen} onOpenChange={setEncryptionOpen} />}
      {other && zapOpen && <ZapDialog pubkey={other} open onOpenChange={setZapOpen} />}
      <DisappearingDialog conversation={conversation} open={timerOpen} onOpenChange={setTimerOpen} />
      <AlertDialog open={confirmDelete} onOpenChange={setConfirmDelete}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('Delete this chat?')}</AlertDialogTitle>
          </AlertDialogHeader>
          <AlertDialogBody>
            <AlertDialogDescription>{t('Removed from this device only. New messages will show up again.')}</AlertDialogDescription>
          </AlertDialogBody>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('Cancel')}</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-white hover:bg-destructive/90"
              onClick={() => {
                deleteChat(conversation.id);
                // Replace, so Back cannot return to the chat that was just deleted.
                navigate('/', { replace: true });
              }}
            >
              {t('Delete')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {noInbox && other && (
        <div
          role="note"
          className="flex items-start gap-2 border-b border-amber-300/60 bg-amber-50 px-4 py-2 text-xs text-amber-950 dark:border-amber-400/20 dark:bg-amber-400/10 dark:text-amber-100"
        >
          <AlertTriangle className="mt-0.5 size-4 shrink-0" />
          <p className="line-clamp-2">
            {t('{name} has no DM inbox. Messages may be delayed.').split('{name}')[0]}<AuthorName pubkey={other} className="font-semibold" />{t('{name} has no DM inbox. Messages may be delayed.').split('{name}')[1]}
          </p>
        </div>
      )}
    </>
  );
}
