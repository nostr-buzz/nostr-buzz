import { AlertCircle, Archive, ArchiveRestore, Bell, BellOff, Check, CheckCheck, Clock, Folder, Lock, LockOpen, type LucideIcon,MessageCircleDashed, Pin, PinOff, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useId, useRef } from 'react';
import { Link } from 'react-router-dom';

import { EffectMark } from '@/components/buzz/EffectMark';
import { PreviewText } from '@/components/chat/MentionSuggestions';
import { AuthorName, ConversationTitle } from '@/components/chat/UserAvatar';
import { ConversationStoryAvatar } from '@/components/social/StoryAvatar';
import { TrustBadge } from '@/components/social/TrustBadge';
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuTrigger,
} from '@/components/ui/context-menu';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useDM } from '@/hooks/useDM';
import { useToast } from '@/hooks/useToast';
import { ToastAction } from '@/components/ui/toast';
import { claimOpenRow, closeOtherRows, releaseOpenRow, useSwipe } from '@/hooks/useSwipe';
import { unlockChat } from '@/lib/appLock';
import { useChatPath } from '@/lib/chatPath';
import { chatEffect, type EffectName, effectMark, isBuzz, messagePreview } from '@/lib/dm/conversation';
import type { Conversation, DeliveryStatus } from '@/lib/dm/types';
import { useDraft } from '@/lib/drafts';
import { stripFormatting } from '@/lib/messageParts';
import { RelativeTime } from '@/components/RelativeTime';
import { hapticTick } from '@/lib/haptics';
import { cn } from '@/lib/utils';

import { t, tf } from '@/lib/i18n';
/** Three dots that take turns hopping, while someone is typing. */
export function TypingDots({ className }: { className?: string }) {
  return <span className={cn('typing-dots shrink-0', className)} aria-hidden="true"><span /><span /><span /></span>;
}

/** A clock: on its way (or waiting for the network). One tick: sent. Two blue ticks: read. */
export function DeliveryIcon({ status, read, waiting, className }: { status?: DeliveryStatus; read?: boolean; waiting?: boolean; className?: string }) {
  if (status === 'sending') return <Clock className={cn('size-3.5', className)} aria-label={t('Sending')} />;
  if (waiting) return <Clock className={cn('size-3.5', className)} aria-label={t('Sends when online')} />;
  if (status === 'failed') return <AlertCircle className={cn('size-3.5 text-destructive', className)} aria-label={t('Not delivered')} />;
  if (read) return <CheckCheck className={cn('size-3.5', className, 'text-sky-500 opacity-100 dark:text-sky-400')} aria-label={t('Read')} />;
  return <Check className={cn('size-3.5', className)} aria-label={t('Sent')} />;
}

/** Width of one swipe action button. */
const ACTION_WIDTH = 76;
/** How far the action color reaches under the row, so its rounded corners never show a gap. */
const UNDERLAP = 16;
/** The preview line's color when the last message is an effect. */
const EFFECT_TEXT: Record<EffectName, string> = {
  bomb: 'text-orange-700 dark:text-orange-400',
  fireworks: 'text-violet-700 dark:text-violet-300',
  hearts: 'text-rose-700 dark:text-rose-400',
  rain: 'text-sky-700 dark:text-sky-400',
};

/** Dragging the row this far (share of its width) runs the outer action on release. */
const FULL_SWIPE = 0.6;
const EASING = '320ms cubic-bezier(0.2, 0.8, 0.2, 1)';

/** Seconds from now to that unix time. */
const secondsUntil = (time: number) => time - Date.now() / 1000;

interface SwipeAction {
  label: string;
  icon: LucideIcon;
  className: string;
  run: () => void;
  /** Said after a full swipe runs it, with Undo: a long swipe is easy to make by mistake. */
  done?: string;
  /** What Undo does, when running the action again would not put things back. */
  undo?: () => void;
}

export function ChatListItem({ conversation, active, onMute, onFolders, onLock, onDelete }: {
  conversation: Conversation;
  active: boolean;
  /** Ask for how long to mute this chat. */
  onMute: (conversation: Conversation) => void;
  /** Choose the folders this chat is in. */
  onFolders: (conversation: Conversation) => void;
  /** Move this chat behind the PIN. */
  onLock: (conversation: Conversation) => void;
  /** Ask before deleting this chat. */
  onDelete: (conversation: Conversation) => void;
}) {
  const { user } = useCurrentUser();
  const { isMuted, mutedUntil, muteChat, isPinned, toggleMute, togglePin, markRead, markUnread, isMarkedUnread, isArchived, toggleArchive, isChatLocked, typingIn } = useDM();
  const typist = conversation.isRequest ? undefined : typingIn[conversation.id];
  const { toast } = useToast();
  const archived = isArchived(conversation.id);
  const locked = isChatLocked(conversation.id);
  const path = useChatPath(conversation.id);
  const last = conversation.lastMessage;
  const mine = !!last && last.pubkey === user?.pubkey;
  const muted = isMuted(conversation.id);
  const pinned = isPinned(conversation.id);
  const unread = conversation.unreadCount;
  // Marked as unread by hand: a dot without a number, like Telegram.
  const marked = unread === 0 && isMarkedUnread(conversation.id);
  const buzz = last ? isBuzz(last) : false;
  const effect = last ? chatEffect(last) : undefined;
  const draft = useDraft(conversation.id, user?.pubkey);
  const lastTopicId = conversation.lastMessage && conversation.topicOf?.get(conversation.lastMessage.id);
  const lastTopic = conversation.group?.topics.find(({ id }) => id === lastTopicId);
  let preview = last ? messagePreview(last) : '';
  // The bomb and the fireworks have a drawn picture in the chat: show the same one here, not the emoji.
  const drawn = effect && (effect.name === 'bomb' || effect.name === 'fireworks') && preview.startsWith(`${effectMark(effect)} `) ? effect : undefined;
  if (drawn) preview = preview.slice(effectMark(drawn).length + 1);
  const previewId = useId();
  const unreadId = useId();

  const frameRef = useRef<HTMLDivElement>(null);
  const rowRef = useRef<HTMLDivElement>(null);
  const leadingRef = useRef<HTMLDivElement>(null);
  const trailingRef = useRef<HTMLDivElement>(null);
  /**
   * Current position, where the drag started from, and whether a full swipe is armed. The
   * offset is along the reading direction: positive uncovers the start side (pin).
   * `dir` is -1 in right-to-left languages, where the start side is on the right.
   */
  const gesture = useRef({ offset: 0, base: 0, armed: false, dir: 1 });

  // Swipe from the start side: pin. From the end side: read, archive and mute (the outer one runs on a full swipe).
  // Delete is in the long-press menu only: a fourth button would leave no row to see on a small phone.
  const leading: SwipeAction[] = [
    {
      label: pinned ? t('Unpin') : t('Pin'),
      icon: pinned ? PinOff : Pin,
      className: 'bg-amber-500 text-stone-950',
      run: () => togglePin(conversation.id),
      done: pinned ? t('Unpinned') : t('Pinned'),
    },
  ];
  const trailing: SwipeAction[] = [];
  if (unread > 0 || marked) {
    trailing.push({ label: t('Read'), icon: CheckCheck, className: 'bg-sky-700 text-white', run: () => markRead(conversation.id) });
  } else if (!conversation.isSelf) {
    trailing.push({ label: t('Unread'), icon: MessageCircleDashed, className: 'bg-sky-700 text-white', run: () => markUnread(conversation.id) });
  }
  trailing.push({
    label: archived ? t('Unarchive') : t('Archive'),
    icon: archived ? ArchiveRestore : Archive,
    className: 'bg-emerald-700 text-white',
    run: () => toggleArchive(conversation.id),
    done: archived ? t('Unarchived') : t('Archived'),
  });
  if (!conversation.isSelf) {
    // Muting asks for how long; unmuting is one tap, and Undo gives a timed mute its time back.
    const until = mutedUntil(conversation.id);
    trailing.push(muted ? {
      label: t('Unmute'),
      icon: Bell,
      className: 'bg-stone-600 text-white',
      run: () => toggleMute(conversation.id),
      done: t('Unmuted'),
      undo: () => muteChat(conversation.id, until === undefined ? undefined : secondsUntil(until)),
    } : {
      label: t('Mute'),
      icon: BellOff,
      className: 'bg-stone-600 text-white',
      run: () => onMute(conversation),
    });
  }
  const leadingWidth = leading.length * ACTION_WIDTH;
  const trailingWidth = trailing.length * ACTION_WIDTH;

  /** Move the row (and stretch the buttons it uncovers) without re-rendering. */
  const place = useCallback((offset: number, animate: boolean) => {
    const row = rowRef.current;
    if (!row) return;
    gesture.current.offset = offset;
    row.style.transition = animate ? `transform ${EASING}` : 'none';
    row.style.transform = offset === 0 ? '' : `translate3d(${offset * gesture.current.dir}px, 0, 0)`;
    const sides = [
      [leadingRef.current, Math.max(0, offset)],
      [trailingRef.current, Math.max(0, -offset)],
    ] as const;
    for (const [element, width] of sides) {
      if (!element) continue;
      element.style.transition = animate ? `width ${EASING}, visibility ${EASING}` : 'none';
      element.style.width = `${width > 0 ? width + UNDERLAP : 0}px`;
      element.style.visibility = width > 0 ? 'visible' : 'hidden';
    }
    frameRef.current?.toggleAttribute('data-swipe-open', offset !== 0);
  }, []);

  const close = useCallback(() => {
    place(0, true);
    releaseOpenRow(gesture);
  }, [place]);

  const open = (offset: number) => {
    claimOpenRow(gesture, () => place(0, true));
    place(offset, true);
  };

  const runAction = (action: SwipeAction) => {
    close();
    action.run();
  };

  useSwipe(rowRef, {
    onStart: () => {
      closeOtherRows(gesture);
      gesture.current.base = gesture.current.offset;
      gesture.current.armed = false;
      gesture.current.dir = document.documentElement.dir === 'rtl' ? -1 : 1;
    },
    onMove: (dx) => {
      const state = gesture.current;
      let offset = state.base + dx * state.dir;
      // Nothing to reveal on that side: resist instead of sliding freely.
      if ((offset > 0 && leadingWidth === 0) || (offset < 0 && trailingWidth === 0)) offset *= 0.15;
      const width = rowRef.current?.offsetWidth ?? 320;
      const hasActions = offset > 0 ? leadingWidth > 0 : trailingWidth > 0;
      const armed = hasActions && Math.abs(offset) > width * FULL_SWIPE;
      if (armed !== state.armed) {
        state.armed = armed;
        hapticTick();
      }
      place(offset, false);
    },
    onCancel: close,
    onEnd: (dx, rawVelocity) => {
      const state = gesture.current;
      const offset = state.base + dx * state.dir;
      const velocity = rawVelocity * state.dir;
      if (state.armed) {
        const action = offset > 0 ? leading[0] : trailing.at(-1);
        if (!action) close();
        else {
          runAction(action);
          if (action.done) toast({
            title: action.done,
            action: <ToastAction altText={t('Undo')} onClick={action.undo ?? action.run}>{t('Undo')}</ToastAction>,
          });
        }
        return;
      }
      if (leadingWidth > 0 && (offset > leadingWidth / 2 || (velocity > 0.4 && offset > 0))) open(leadingWidth);
      else if (trailingWidth > 0 && (offset < -trailingWidth / 2 || (velocity < -0.4 && offset < 0))) open(-trailingWidth);
      else close();
    },
  });

  // A row that goes away must not stay registered as the open one.
  useEffect(() => () => releaseOpenRow(gesture), []);

  const actionButtons = (actions: SwipeAction[]) =>
    actions.map((action) => (
      <button
        key={action.label}
        type="button"
        tabIndex={-1}
        onClick={() => runAction(action)}
        className={cn('flex min-w-0 flex-1 flex-col items-center justify-center gap-1 overflow-hidden text-xs font-semibold', action.className)}
      >
        <action.icon className="size-5 shrink-0" />
        <span className="max-w-full truncate px-1">{action.label}</span>
      </button>
    ));

  return (
    <div ref={frameRef} className="relative overflow-hidden rounded-xl">
      {/* Swipe actions (touch only). The same actions are in the long-press menu. */}
      <div ref={leadingRef} aria-hidden="true" className="invisible absolute inset-y-0 start-0 flex w-0 overflow-hidden bg-amber-500 pe-4">
        {actionButtons(leading)}
      </div>
      <div ref={trailingRef} aria-hidden="true" className={cn('invisible absolute inset-y-0 end-0 flex w-0 overflow-hidden ps-4', unread > 0 || marked ? 'bg-sky-700' : 'bg-stone-600')}>
        {actionButtons(trailing)}
      </div>

      <div ref={rowRef} className="relative touch-pan-y rounded-xl bg-sidebar will-change-transform motion-reduce:!transition-none">
        <ContextMenu>
          <ContextMenuTrigger asChild>
            <div
              onClickCapture={(event) => {
                if (gesture.current.offset !== 0) {
                  event.preventDefault();
                  event.stopPropagation();
                  close();
                }
              }}
              className={cn(
                'group relative flex min-h-19 items-center gap-3 rounded-xl px-3 transition-colors outline-none select-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset md:min-h-18',
                // The open chat has a soft tint of the accent colour: a full fill was too loud.
                active ? 'bg-primary/15' : 'hover:bg-accent/70 active:bg-accent',
              )}
            >
              <ConversationStoryAvatar conversation={conversation} className="size-13" />
              <div className={cn(
                'flex min-w-0 flex-1 flex-col justify-center self-stretch py-2.5',
                !active && 'group-not-last/conversation:shadow-[inset_0_-1px_var(--border)]',
              )}>
                <div className="flex items-center gap-1.5">
                  <Link to={path} aria-current={active ? 'page' : undefined} draggable={false}
                    aria-describedby={unread > 0 || marked ? `${previewId} ${unreadId}` : previewId}
                    className="min-w-0 flex-1 after:absolute after:inset-0 after:rounded-xl focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-ring focus-visible:after:ring-inset">
                    {/* Right-to-left names read correctly but stay lined up with every other row. */}
                    <ConversationTitle conversation={conversation} className="block truncate text-start text-[1.0625rem] leading-6 font-semibold" />
                  </Link>
                  {conversation.isRequest && !conversation.isGroup && <TrustBadge pubkey={conversation.participants[0]} className="relative z-10" />}
                  {muted && <BellOff className="size-3.5 shrink-0 opacity-60" aria-label={t('Muted')} />}
                  {mine && last && !buzz && (
                    <DeliveryIcon status={last.status} read={last.created_at <= conversation.peerReadUntil} className="text-amber-600 dark:text-amber-400" />
                  )}
                  {last && (
                    <RelativeTime seconds={last.created_at} compact interactive={false} className={cn('shrink-0 text-[0.8125rem]', unread > 0 && !muted ? 'font-semibold text-amber-700 dark:text-amber-400' : 'text-muted-foreground')} />
                  )}
                </div>
                <div className="flex items-start gap-2">
                  {/* Two lines of the message on a phone, one beside a chat on a wide screen, like Telegram. */}
                  <p
                    id={previewId}
                    dir="auto"
                    className={cn(
                      'min-w-0 flex-1 text-start text-[0.9375rem] leading-5 break-words text-muted-foreground max-md:line-clamp-2 md:truncate',
                      buzz && !(draft && !active) && cn('font-semibold', effect ? EFFECT_TEXT[effect.name] : 'text-amber-700 dark:text-amber-400'),
                    )}
                  >
                    {typist ? (
                      <span className="inline-flex items-center gap-1.5 font-medium text-amber-700 dark:text-amber-400">
                        <TypingDots />
                        {conversation.isGroup ? <><AuthorName pubkey={typist} /> {t('is typing…')}</> : t('Typing…')}
                      </span>
                    ) : draft && !active ? (
                      <>
                        <span className="font-medium text-red-600 dark:text-red-400">{t('Draft:')}{' '}</span>
                        {stripFormatting(draft).replace(/\s+/g, ' ').trim()}
                      </>
                    ) : (
                      <>
                        {/* Who wrote it matters in a group only: in a direct chat the ticks already say it was you. On a phone the name has the first line to itself. */}
                        {last && conversation.isGroup && conversation.group?.channel === undefined && (
                          <span className="text-foreground max-md:block max-md:truncate">
                            {mine ? t('You') : <AuthorName pubkey={last.pubkey} />}{lastTopic && <span className="text-muted-foreground"> · <bdi>{lastTopic.name}</bdi></span>}<span className="max-md:hidden">:{' '}</span>
                          </span>
                        )}
                        {/* Sized on the element itself: a picture without a size grows to fill the row. */}
                        {drawn && <><span className="inline-block align-middle" style={{ width: '0.9em', height: '0.9em' }}><EffectMark effect={drawn} className="block size-full" /></span>{' '}</>}
                        {last ? <PreviewText text={preview} tags={conversation.isRequest ? undefined : last.tags} /> : t('No messages yet')}
                      </>
                    )}
                  </p>
                  {conversation.unreadMentions > 0 && (
                    <span
                      className="mt-0.5 flex size-5.5 shrink-0 items-center justify-center rounded-full bg-primary text-xs font-bold text-primary-foreground"
                      aria-label={t('You were mentioned')}
                    >
                      @
                    </span>
                  )}
                  {unread > 0 ? (
                    <span
                      // A new count pops, so a fresh message catches the eye.
                      key={unread}
                      className={cn(
                        'pop-in mt-0.5 min-w-5.5 shrink-0 rounded-full px-1.5 text-center text-[0.8125rem] leading-5.5 font-bold',
                        muted ? 'bg-muted-foreground/30 text-foreground' : 'bg-primary text-primary-foreground',
                      )}
                    >
                      <span aria-hidden="true">{unread > 99 ? '99+' : unread}</span>
                      <span id={unreadId} className="sr-only">{tf('{n} unread', { n: unread })}</span>
                    </span>
                  ) : marked ? (
                    <span className={cn('mt-1.5 size-3 shrink-0 rounded-full', muted ? 'bg-muted-foreground/50' : 'bg-primary')}>
                      <span id={unreadId} className="sr-only">{t('Unread')}</span>
                    </span>
                  ) : (
                    pinned && <Pin className="mt-1 size-3.5 shrink-0 rotate-45 opacity-60" aria-label={t('Pinned')} />
                  )}
                </div>
              </div>
            </div>
          </ContextMenuTrigger>
          <ContextMenuContent className="w-48">
            <ContextMenuItem onSelect={() => togglePin(conversation.id)}>
              {pinned ? <PinOff /> : <Pin />}
              {pinned ? t('Unpin') : t('Pin to top')}
            </ContextMenuItem>
            {!conversation.isSelf && (
              <ContextMenuItem onSelect={() => (muted ? toggleMute(conversation.id) : onMute(conversation))}>
                {muted ? <Bell /> : <BellOff />}
                {muted ? t('Unmute') : t('Mute')}
              </ContextMenuItem>
            )}
            {unread > 0 || marked ? (
              <ContextMenuItem onSelect={() => markRead(conversation.id)}>
                <CheckCheck />
                {t('Mark as read')}
              </ContextMenuItem>
            ) : !conversation.isSelf && (
              <ContextMenuItem onSelect={() => markUnread(conversation.id)}>
                <MessageCircleDashed />
                {t('Mark as unread')}
              </ContextMenuItem>
            )}
            {!conversation.isRequest && (
              <ContextMenuItem onSelect={() => onFolders(conversation)}>
                <Folder />
                {t('Folders')}
              </ContextMenuItem>
            )}
            <ContextMenuItem onSelect={() => toggleArchive(conversation.id)}>
              {archived ? <ArchiveRestore /> : <Archive />}
              {archived ? t('Unarchive') : t('Archive')}
            </ContextMenuItem>
            <ContextMenuItem onSelect={() => (locked && user ? unlockChat(user.pubkey, conversation.id) : onLock(conversation))}>
              {locked ? <LockOpen /> : <Lock />}
              {locked ? t('Unlock chat') : t('Lock chat')}
            </ContextMenuItem>
            {/* As in the info sheet: nostr.buzz groups are left instead. */}
            {!conversation.group && conversation.messages.length > 0 && (
              <ContextMenuItem variant="destructive" onSelect={() => onDelete(conversation)}>
                <Trash2 />
                {t('Delete chat')}
              </ContextMenuItem>
            )}
          </ContextMenuContent>
        </ContextMenu>
      </div>
    </div>
  );
}
