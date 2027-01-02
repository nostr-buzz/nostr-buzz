import { markInAppBack, stepsBackToChatList } from '@/lib/backNavigation';
import {
  AlertTriangle,
  ArrowLeft,
  Bell,
  BellOff,
  Info,
  Lock,
  MessagesSquare,
  MoreVertical,
  Phone,
  Search,
  ShieldCheck,
  Sparkles,
  Timer,
  Video,
} from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import { type ReactNode, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { useNavigate } from 'react-router-dom';

import { TypingDots } from '@/components/chat/ChatListItem';
import { GroupCallDialog } from '@/components/chat/GroupCallDialog';
import { MuteDialog } from '@/components/chat/MuteDialog';
import { AuthorName, ConversationTitle } from '@/components/chat/UserAvatar';
import { ConversationStoryAvatar } from '@/components/social/StoryAvatar';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { useAi } from '@/hooks/useAi';
import { useAuthor } from '@/hooks/useAuthor';
import { useContactNote } from '@/hooks/useContactNote';
import { useIsBlocked } from '@/hooks/useBlockList';
import { useCalls } from '@/hooks/useCalls';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useDM } from '@/hooks/useDM';
import { useDMRelayInfo } from '@/hooks/useDMRelays';
import { openAssistant, setOpenChat } from '@/lib/ai/assistant';
import { chatSubject } from '@/lib/ai/chatSubject';
import { usePageShown } from '@/lib/pageShown';
import { watchRelativeTime } from '@/lib/relativeTime';
import { timerLabel } from '@/lib/dm/disappearing';
import type { Conversation } from '@/lib/dm/types';
import { useGroupCall } from '@/hooks/useGroupCall';
import { useOnline } from '@/lib/install';

import { t, tf } from '@/lib/i18n';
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
  const { typingIn, isMuted, toggleMute, usesBasicSecurity, canEncrypt } = useDM();
  const basic = usesBasicSecurity(conversation.id);
  const other = !conversation.isGroup && !conversation.isSelf ? conversation.participants[0] : undefined;
  const author = useAuthor(other);
  const relayInfo = useDMRelayInfo(other);
  const checked = !!useContactNote(other)?.checked;
  const calls = useCalls();
  const blocked = useIsBlocked(other);
  const group = useGroupCall(conversation);
  const canCall = other ? !blocked && canEncrypt && calls.supported && calls.phase === 'idle' : group.able;
  const call = (video: boolean) => other ? calls.startCall(other, video) : setAsking({ video });
  const [asking, setAsking] = useState<{ video: boolean } | null>(null);
  const muted = isMuted(conversation.id);
  const [muteOpen, setMuteOpen] = useState(false);

  const me = useCurrentUser().user?.pubkey;
  const client = useQueryClient();
  const ai = useAi();
  const shown = usePageShown();
  // What "this chat" is for the assistant. Read only when it is opened.
  useEffect(() => (shown && ai.offered && me ? setOpenChat(() => chatSubject(conversation, me, client)) : undefined), [shown, ai.offered, me, conversation, client]);

  const noInbox = !!other && relayInfo.isSuccess && relayInfo.data.inbox.length === 0 && !basic;

  const online = useOnline();
  const typist = typingIn[conversation.id];
  const isTyping = online && !!typist && !blocked && !conversation.isSelf;
  // In a group the name says who; in a direct chat there is only one person it can be.
  const typingLabel = conversation.isGroup && typist
    ? <><AuthorName pubkey={typist} /> {t('is typing…')}</>
    : t('Typing…');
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
    : conversation.importedFrom
    ? tf('From {name}', { name: conversation.importedFrom })
    : conversation.group?.removed
      ? t('Not a member')
      : conversation.isGroup
      ? `${conversation.group?.channel !== undefined ? `${t('Channel')} · ` : ''}${conversation.participants.length + 1} ${t('members')}`
      : basic
        ? t('Enhanced security off')
        : author.data?.metadata?.nip05 || t('End-to-end encrypted');

  // Shown only when Back would not already land on the list.
  const [farFromList] = useState(() => window.history.state?.idx > 0 && stepsBackToChatList() !== -1);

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
        {/* After going from chat to chat, Back walks through each of them: this goes to the list in one tap. */}
        {farFromList && (
          <Button variant="ghost" size="icon" className="-ms-1.5 shrink-0 rounded-full md:hidden" aria-label={t('All chats')} title={t('All chats')}
            onClick={() => {
              const steps = stepsBackToChatList();
              markInAppBack();
              if (steps) navigate(steps);
              else navigate('/', { replace: true });
            }}>
            <MessagesSquare className="size-5" />
          </Button>
        )}

        <div className="relative flex min-w-0 flex-1 items-center gap-3 rounded-xl p-1 transition-colors hover:bg-accent/60">
          <ConversationStoryAvatar conversation={conversation} className="size-10" />
          <button type="button" onClick={onOpenInfo}
            className="min-w-0 flex-1 text-start after:absolute after:inset-0 after:rounded-xl focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-ring">
            <span className="flex items-center gap-1">
              <ConversationTitle conversation={conversation} className="block min-w-0 truncate leading-tight font-semibold" />
              {checked && <ShieldCheck role="img" aria-label={t('Checked contact')} className="size-4 shrink-0 text-emerald-700 dark:text-emerald-400" />}
            </span>
            <span className="flex items-center gap-1 truncate text-xs text-muted-foreground">
              {isTyping ? <TypingDots className="text-amber-600 dark:text-amber-400" /> : <Lock className="size-3 shrink-0" />}
              {/* Only "Typing…" is announced: the "Active N minutes ago" label changes every minute. */}
              <span aria-live="polite" className="sr-only">{isTyping ? t('Typing…') : ''}</span>
              <span className="truncate">{isTyping ? typingLabel : online && lastWrote !== undefined && !basic ? <ActiveLabel seconds={lastWrote} fallback={subtitle} /> : subtitle}</span>
              {!basic && conversation.disappearAfter > 0 && (
                <span className="flex shrink-0 items-center gap-0.5" aria-label={`${t('Messages disappear after')} ${t(timerLabel(conversation.disappearAfter))}`}>
                  <Timer className="size-3" /> {t(timerLabel(conversation.disappearAfter))}
                </span>
              )}
            </span>
          </button>
        </div>

        {ai.offered && me && (
          <Button variant="ghost" size="icon" className="shrink-0 rounded-full" aria-label={t('Assistant')} title={t('Assistant')} aria-haspopup="dialog"
            onClick={() => openAssistant({ subject: chatSubject(conversation, me, client) })}>
            <Sparkles className="size-5" />
          </Button>
        )}
        {canCall && (
          <>
            <Button variant="ghost" size="icon" className="shrink-0 rounded-full" aria-label={t('Voice call')} onClick={() => call(false)}>
              <Phone className="size-5" />
            </Button>
            <Button
              variant="ghost"
              size="icon"
              className="hidden shrink-0 rounded-full sm:inline-flex"
              aria-label={t('Video call')}
              onClick={() => call(true)}
            >
              <Video className="size-5" />
            </Button>
          </>
        )}

        <Button variant="ghost" size="icon" className="hidden shrink-0 rounded-full md:inline-flex" aria-label={t('Search this chat')} onClick={onSearch}>
          <Search className="size-5" />
        </Button>

        {/* The few things reached for often. Everything else about the chat is in its info sheet (the name above). */}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon" className="shrink-0 rounded-full" aria-label={t('Chat options')}>
              <MoreVertical className="size-5" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            align="end"
            collisionPadding={8}
            className="w-60 max-w-(--radix-dropdown-menu-content-available-width) whitespace-nowrap"
          >
            <DropdownMenuItem onSelect={onOpenInfo}>
              <Info /> {conversation.group?.channel !== undefined ? t('Channel info') : conversation.importedFrom ? t('Chat info') : conversation.isGroup ? t('Group info') : t('View profile')}
            </DropdownMenuItem>
            {/* Wider screens have these as buttons in the bar. */}
            <DropdownMenuItem className="md:hidden" onSelect={onSearch}>
              <Search /> {t('Search')}
            </DropdownMenuItem>
            {canCall && (
              <DropdownMenuItem className="sm:hidden" onSelect={() => call(true)}>
                <Video /> {t('Video call')}
              </DropdownMenuItem>
            )}
            {ai.offered && me && conversation.messages.length > 0 && (
              <DropdownMenuItem onSelect={() => openAssistant({ subject: chatSubject(conversation, me, client), ask: 'Summarize this chat' })}>
                <Sparkles /> {t('Summarize this chat')}
              </DropdownMenuItem>
            )}
            {!conversation.isSelf && !conversation.importedFrom && (
              <DropdownMenuItem onSelect={() => (muted ? toggleMute(conversation.id) : setMuteOpen(true))}>
                {muted ? <Bell /> : <BellOff />} {muted ? t('Unmute') : t('Mute notifications')}
              </DropdownMenuItem>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      </header>
      <GroupCallDialog asking={asking} people={group.people.length} busy={group.busy} onClose={() => setAsking(null)}
        onCall={(video) => void group.start(video).then((started) => { if (started) setAsking(null); })} />
      <MuteDialog conversationId={conversation.id} open={muteOpen} onOpenChange={setMuteOpen} />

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
