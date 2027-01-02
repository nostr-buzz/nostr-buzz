import { ProfileLink } from '@/components/ProfileLink';
import { MessagesSkeleton } from '@/components/loading/ContentSkeletons';
import { mentionsPubkey } from '@/lib/mentions';
import { ArrowDown, AtSign, Lock, MessagesSquare } from 'lucide-react';
import { Fragment, useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState } from 'react';

import { RelativeTime } from '@/components/RelativeTime';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Bee3D } from '@/components/brand/Bee3D';
import { BuzzButton } from '@/components/chat/BuzzButton';
import { useIsBlocked } from '@/hooks/useBlockList';
import { PreviewText } from '@/components/chat/MentionSuggestions';
import { MessageBubble } from '@/components/chat/MessageBubble';
import { TopicIcon } from '@/components/chat/GroupTopics';
import { MessageThread, ReplyCount } from '@/components/chat/MessageThread';
import { AuthorName, ConversationAvatar, ConversationTitle, UserAvatar } from '@/components/chat/UserAvatar';
import { SelectableRow } from '@/components/chat/MessageSelection';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { ALBUM_MAX, albumOf } from '@/lib/dm/album';
import { AlbumContext } from '@/lib/dm/albumContext';
import { getReplyTarget, isBuzz, JUMP_TO_MESSAGE_EVENT, messagePreview } from '@/lib/dm/conversation';
import type { ChatMessage, Conversation } from '@/lib/dm/types';
import type { GroupTopic } from '@/lib/groups/topics';
import { dayKey } from '@/lib/format';
import { cn } from '@/lib/utils';

import { t, tf } from '@/lib/i18n';
const PAGE_SIZE = 120;
/** A chat opens on this many messages, a screen or two; the rest of the first page joins them right after. */
const FIRST_SCREEN = 40;
const GROUP_WINDOW = 5 * 60;
/** With more unread than this, the chat opens at the first unread message, not the newest. Any unread counts, as in Telegram. */
const UNREAD_JUMP = 0;
/**
 * Where the reader left each chat, for this visit to the app: how far above the newest message,
 * and how many messages were loaded. Coming back shows the same spot instead of the bottom.
 */
const leftAt = new Map<string, { fromBottom: number; limit: number }>();
/** Room kept above the unread divider for the sticky day label (px). */
const DAY_LABEL_ROOM = 48;
/** In a one to one chat a reply this close below already shows its quote on screen. */
const NEAR_REPLY = 6;

interface MessageListProps {
  /** What to list: a chat, or one topic of a group. */
  conversation: Conversation;
  /** The whole chat: a poll or a bill counts its answers from here. */
  whole: Conversation;
  topic?: GroupTopic;
  /** Names this list: each topic remembers its own place. */
  viewId: string;
  loading: boolean;
  onReply: (message: ChatMessage, quote?: string) => void;
  onEdit: (message: ChatMessage) => void;
  /** Open scrolled to this message (from a search result), once it is loaded. */
  jumpToId?: string;
  /** Whether the newest message is in view: only then do messages count as read. */
  onAtBottomChange?: (atBottom: boolean) => void;
}

/** One message, or photos of one album sent one after another (drawn as a grid). */
interface Row {
  album?: string;
  messages: ChatMessage[];
  /** Positions of its first and last message in the visible list. */
  first: number;
  last: number;
}

/** Photos per row of an album's grid: one wide on top of an odd few, then twos and threes. */
function albumRows(count: number): number[] {
  if (count <= 2) return [count];
  if (count === 3) return [1, 2];
  if (count === 4) return [2, 2];
  const threes = Array.from({ length: Math.floor(count / 3) - (count % 3 === 1 ? 1 : 0) }, () => 3);
  return [...(count % 3 === 1 ? [2, 2] : count % 3 === 2 ? [2] : []), ...threes];
}

/** Columns a photo takes in the six column grid, by how many share its row. */
const ALBUM_SPAN: Record<number, string> = { 1: 'col-span-6 aspect-[4/3]', 2: 'col-span-3 aspect-square', 3: 'col-span-2 aspect-square' };

/** Photos sent together, as one grid. Each keeps its own menu, reactions and state. */
function AlbumGroup({ messages, viewer, conversation, first, last, byId, onReply, onEdit, onJump }: {
  messages: ChatMessage[];
  viewer: string;
  conversation: Conversation;
  first: boolean;
  last: boolean;
  byId: ReadonlyMap<string, ChatMessage>;
  onReply: (message: ChatMessage, quote?: string) => void;
  onEdit: (message: ChatMessage) => void;
  onJump: (id: string) => void;
}) {
  const sender = messages[0].pubkey;
  const mine = sender === viewer;
  const showAvatar = conversation.isGroup && !mine;
  const spans = albumRows(messages.length).flatMap((size) => Array.from({ length: size }, () => ALBUM_SPAN[size]));
  const replyId = getReplyTarget(messages[0]);
  const replyTarget = replyId ? byId.get(replyId) : undefined;
  return (
    <div className={cn('flex items-end gap-2 px-2 md:px-4', mine ? 'justify-end' : 'justify-start', first ? 'mt-2' : 'mt-0.5')}>
      {showAvatar && (last ? (
        <ProfileLink pubkey={sender} className="shrink-0 rounded-full" aria-label={t('Open profile')}>
          <UserAvatar pubkey={sender} className="size-8" />
        </ProfileLink>
      ) : <span className="w-8 shrink-0" aria-hidden="true" />)}
      <div className={cn('flex w-[min(20rem,78vw)] min-w-0 flex-col gap-1', mine ? 'items-end' : 'items-start')}>
        {showAvatar && first && <AuthorName pubkey={sender} className="max-w-full truncate px-1 text-sm font-semibold text-amber-700 dark:text-amber-400" />}
        {replyTarget && (
          <button type="button" onClick={() => onJump(replyTarget.id)}
            className="flex max-w-full min-w-0 items-center gap-1.5 rounded-full bg-background/90 px-3 py-1 text-xs shadow-sm hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring">
            <span className="shrink-0 font-semibold text-amber-800 dark:text-amber-300">{t('Reply to')} <AuthorName pubkey={replyTarget.pubkey} /></span>
            <span className="min-w-0 truncate text-muted-foreground" dir="auto"><PreviewText text={messagePreview(replyTarget)} tags={conversation.isRequest ? undefined : replyTarget.tags} /></span>
          </button>
        )}
        <AlbumContext value={messages}>
          <div role="group" aria-label={tf('Album of {n} photos', { n: messages.length })}
            className={cn('grid w-full grid-cols-6 gap-0.5 overflow-hidden rounded-2xl shadow-sm', mine ? 'bg-bubble-out' : 'bg-bubble-in', last && (mine ? 'rounded-ee-md' : 'rounded-es-md'))}>
            {messages.map((message, index) => (
              <div key={message.id} className={cn('min-w-0', spans[index])}>
                <MessageBubble
                  tile
                  message={message}
                  viewer={viewer}
                  mine={mine}
                  conversation={conversation}
                  first={index === 0}
                  last={index === messages.length - 1}
                  reactions={conversation.reactions.get(message.id)}
                  edited={conversation.editedIds.has(message.id)}
                  onReply={onReply}
                  onEdit={onEdit}
                  onJump={onJump}
                />
              </div>
            ))}
          </div>
        </AlbumContext>
      </div>
    </div>
  );
}

interface UnreadMark {
  id: string;
  count: number;
}

/** The first message the reader has not seen yet, when there is something above it. */
function firstUnread(conversation: Conversation, me: string): UnreadMark | null {
  const { messages, unreadCount } = conversation;
  let left = unreadCount;
  if (left <= 0) return null;
  for (let i = messages.length - 1; i > 0; i--) {
    if (messages[i].pubkey === me) continue;
    if (--left === 0) return { id: messages[i].id, count: unreadCount };
  }
  return null;
}

function isNearBottom(element: HTMLElement): boolean {
  return element.scrollHeight - element.scrollTop - element.clientHeight < 96;
}

function groupsWith(a: ChatMessage | undefined, b: ChatMessage | undefined): boolean {
  if (!a || !b) return false;
  return (
    a.pubkey === b.pubkey &&
    dayKey(a.created_at) === dayKey(b.created_at) &&
    Math.abs(b.created_at - a.created_at) < GROUP_WINDOW &&
    !isBuzz(a) &&
    !isBuzz(b)
  );
}

export function MessageList({ conversation, whole, topic, viewId, loading, onReply, onEdit, jumpToId, onAtBottomChange }: MessageListProps) {
  const { user } = useCurrentUser();
  const me = user?.pubkey ?? '';
  const scrollRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  /** Until when a smooth scroll to the newest message is still moving (ms). */
  const glidingUntil = useRef(0);
  const atBottomRef = useRef(true);
  const lastIdRef = useRef<string | undefined>(undefined);
  const heightBeforeLoadRef = useRef<number | null>(null);
  const pendingJumpRef = useRef<{ id: string; focus: boolean } | null>(null);

  const messages = conversation.messages;
  const [limit, setLimit] = useState(() => leftAt.get(viewId)?.limit ?? FIRST_SCREEN);
  const [atBottom, setAtBottom] = useState(true);
  // Remember the spot on the way out. At the bottom there is nothing to remember.
  const chatId = viewId;
  const limitRef = useRef(limit);
  useEffect(() => { limitRef.current = limit; }, [limit]);
  useEffect(() => {
    const element = scrollRef.current;
    return () => {
      if (!element || isNearBottom(element)) leftAt.delete(chatId);
      else leftAt.set(chatId, { fromBottom: element.scrollHeight - element.scrollTop, limit: limitRef.current });
    };
  }, [chatId]);
  // Drawing a whole page of bubbles made opening a chat wait. The newest ones show first; once
  // they are on screen the page fills in above them, and the view stays where it is.
  useEffect(() => {
    const timer = setTimeout(() => {
      const element = scrollRef.current;
      if (!element || limitRef.current >= PAGE_SIZE) return;
      heightBeforeLoadRef.current ??= element.scrollHeight;
      setLimit((current) => Math.max(current, PAGE_SIZE));
    }, 60);
    return () => clearTimeout(timer);
  }, []);
  const [seenCount, setSeenCount] = useState(messages.length);
  const [thread, setThread] = useState<{ id: string; opener: HTMLButtonElement } | null>(null);

  // Where the unread messages start, read once when the chat opens (before they count as read).
  const [unreadFrom, setUnreadFrom] = useState<UnreadMark | null>();
  if (unreadFrom === undefined && messages.length > 0) {
    const mark = firstUnread(conversation, me);
    setUnreadFrom(mark);
    const index = mark ? messages.findIndex((message) => message.id === mark.id) : -1;
    if (index !== -1 && messages.length - index > limit) setLimit(messages.length - index + 10);
  }

  // Screen readers hear new incoming messages only: not the history shown on open or
  // loaded while the chat catches up, and not older pages.
  const [quietId, setQuietId] = useState<string>();
  const newestId = messages.at(-1)?.id;
  if (newestId && newestId !== quietId && (quietId === undefined || loading)) setQuietId(newestId);

  const visible = useMemo(() => messages.slice(-limit), [messages, limit]);
  const byId = useMemo(() => new Map(messages.map((message) => [message.id, message])), [messages]);
  const position = useMemo(() => new Map(messages.map((message, index) => [message.id, index])), [messages]);
  const repliesByParent = useMemo(() => {
    // The conversation supplies surviving messages oldest first, including unrendered pages.
    const replies = new Map<string, ChatMessage[]>();
    for (const message of messages) {
      const parentId = getReplyTarget(message);
      if (!parentId || !byId.has(parentId)) continue;
      const threadReplies = replies.get(parentId);
      if (threadReplies) threadReplies.push(message);
      else replies.set(parentId, [message]);
    }
    return replies;
  }, [messages, byId]);
  const threadParent = thread && byId.get(thread.id);
  if (thread && !threadParent) setThread(null);
  const hasMore = messages.length > visible.length;
  const lastMessage = messages.at(-1);
  const newCount = atBottom ? 0 : Math.max(0, messages.length - seenCount);
  // Unseen messages that name the reader, oldest first: the @ button walks through them, like Telegram.
  const [visitedMentions, setVisitedMentions] = useState<ReadonlySet<string>>(() => new Set());
  const mentions = useMemo(() => {
    if (atBottom || !me) return [];
    return messages
      .slice(Math.max(0, seenCount))
      .filter((message) => message.pubkey !== me && !visitedMentions.has(message.id) && mentionsPubkey(message.content, me));
  }, [atBottom, me, messages, seenCount, visitedMentions]);
  const announce = lastMessage && quietId !== undefined && lastMessage.id !== quietId && lastMessage.pubkey !== me ? lastMessage : undefined;

  /** Tell the chat whether the newest message is in view (it marks messages read then). */
  const notifyBottom = (bottom: boolean, always = false) => {
    if (always || bottom !== atBottomRef.current) onAtBottomChange?.(bottom);
    atBottomRef.current = bottom;
  };
  const reportBottom = useEffectEvent(notifyBottom);

  // Day by day, so each day's label can stick to the top while its messages scroll by. Photos
  // of one album that follow each other make one row, drawn as a grid.
  const days = useMemo(() => {
    const result: { key: number; rows: Row[] }[] = [];
    visible.forEach((message, index) => {
      const key = dayKey(message.created_at);
      let day = result.at(-1);
      if (!day || day.key !== key) {
        day = { key, rows: [] };
        result.push(day);
      }
      const album = albumOf(message);
      const row = day.rows.at(-1);
      if (album && row?.album === album && row.messages[0].pubkey === message.pubkey && row.messages.length < ALBUM_MAX) {
        row.messages.push(message);
        row.last = index;
      } else {
        day.rows.push({ album, messages: [message], first: index, last: index });
      }
    });
    return result;
  }, [visible]);

  // Keep the view pinned to the newest message (or to the reader's position when loading older ones).
  useLayoutEffect(() => {
    const element = scrollRef.current;
    if (!element) return;

    if (heightBeforeLoadRef.current !== null) {
      element.scrollTop += element.scrollHeight - heightBeforeLoadRef.current;
      heightBeforeLoadRef.current = null;
    }

    const lastId = lastMessage?.id;
    if (lastIdRef.current === undefined) {
      // Many unread: open at the first of them, just under the day label. Otherwise at the newest.
      const divider = unreadFrom && unreadFrom.count > UNREAD_JUMP ? element.querySelector<HTMLElement>('[data-unread-divider]') : null;
      const left = leftAt.get(chatId);
      if (divider) element.scrollTop += divider.getBoundingClientRect().top - element.getBoundingClientRect().top - DAY_LABEL_ROOM;
      else if (left) element.scrollTop = element.scrollHeight - left.fromBottom;
      else element.scrollTop = element.scrollHeight;
      if (lastId !== undefined) {
        const bottom = isNearBottom(element);
        reportBottom(bottom, true);
        setAtBottom(bottom);
        // The arrow down counts the unread messages below.
        setSeenCount(messages.length - (divider && unreadFrom ? unreadFrom.count : 0));
      }
    } else if (lastId !== lastIdRef.current && (atBottomRef.current || lastMessage?.pubkey === me)) {
      // Sending always brings the view down, and counts as being at the bottom from now on.
      reportBottom(true);
      glidingUntil.current = Date.now() + 600;
      element.scrollTo({ top: element.scrollHeight, behavior: scrollBehavior() });
    }
    lastIdRef.current = lastId;

    const jump = pendingJumpRef.current;
    if (jump) {
      pendingJumpRef.current = null;
      highlight(jump.id, jump.focus);
    }
  }, [lastMessage, me, limit, unreadFrom, messages.length, chatId]);

  // Stay on the newest message when the room for it changes: the chat area shrinks (keyboard
  // opens, composer grows) or the messages themselves grow after they appeared (a picture
  // or link preview finishes loading, a reaction or "Not delivered" row is added). Without
  // the second part the last message slid partly out of view under the composer.
  useEffect(() => {
    const element = scrollRef.current;
    const content = contentRef.current;
    if (!element || typeof ResizeObserver === 'undefined') return;
    let height = element.clientHeight;
    let contentHeight = content?.offsetHeight ?? 0;
    const observer = new ResizeObserver(() => {
      const resized = element.clientHeight !== height;
      const grew = !!content && content.offsetHeight > contentHeight;
      height = element.clientHeight;
      contentHeight = content?.offsetHeight ?? 0;
      if (!atBottomRef.current || (!resized && !grew)) return;
      // While a glide to a new message is under way, keep gliding to the new bottom.
      if (grew && !resized && Date.now() < glidingUntil.current) element.scrollTo({ top: element.scrollHeight, behavior: scrollBehavior() });
      else element.scrollTop = element.scrollHeight;
    });
    observer.observe(element);
    if (content) observer.observe(content);
    return () => observer.disconnect();
  }, []);

  const onScroll = () => {
    const element = scrollRef.current;
    if (!element) return;
    const bottom = isNearBottom(element);
    notifyBottom(bottom);
    setAtBottom(bottom);
    if (bottom) setSeenCount(messages.length);
    if (element.scrollTop < 240 && hasMore && heightBeforeLoadRef.current === null) {
      heightBeforeLoadRef.current = element.scrollHeight;
      setLimit((current) => current + PAGE_SIZE);
    }
  };

  const scrollToBottom = () => {
    const element = scrollRef.current;
    element?.scrollTo({ top: element.scrollHeight, behavior: scrollBehavior() });
  };

  const jumpTo = (id: string, focus = false) => {
    if (document.getElementById(`msg-${id}`)) {
      highlight(id, focus);
      return true;
    }
    const index = messages.findIndex((message) => message.id === id);
    if (index === -1) return false;
    // Growing the timeline for a jump must not pin it back to the newest message.
    notifyBottom(false);
    pendingJumpRef.current = { id, focus };
    setLimit(messages.length - index + 10);
    return true;
  };

  // Let other parts of the chat (e.g. the pinned bar) scroll to a message.
  const onJumpRequest = useEffectEvent((id: string) => jumpTo(id));
  useEffect(() => {
    const listener = (event: Event) => {
      const id = (event as CustomEvent<unknown>).detail;
      if (typeof id === 'string') onJumpRequest(id);
    };
    window.addEventListener(JUMP_TO_MESSAGE_EVENT, listener);
    return () => window.removeEventListener(JUMP_TO_MESSAGE_EVENT, listener);
  }, []);

  // Opened from a search result: go to that message as soon as it is in the list (once per id).
  const handledJumpRef = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!jumpToId || handledJumpRef.current === jumpToId || !byId.has(jumpToId)) return;
    handledJumpRef.current = jumpToId;
    onJumpRequest(jumpToId);
  }, [jumpToId, byId]);

  return (
    <div className="relative min-h-0 flex-1" data-keyboard-lift-next="">
      <ScrollArea asChild className="overlay-rail h-full">
        <div
          ref={scrollRef}
          onScroll={onScroll}
          className="overscroll-contain pb-3"
          role="log"
          tabIndex={-1}
          // New incoming messages are announced by the status line below instead.
          aria-live="off"
          aria-label={t('Messages')}
        >
          {/* At the newest message the list rides up with the iOS keyboard, like the composer. */}
          <div ref={contentRef} data-keyboard-lift={atBottom ? '' : undefined} className="mx-auto flex min-h-full max-w-4xl flex-col justify-end">
            {hasMore && (
              <div className="flex justify-center py-3">
                <button
                  type="button"
                  onClick={() => {
                    heightBeforeLoadRef.current = scrollRef.current?.scrollHeight ?? null;
                    setLimit((current) => current + PAGE_SIZE);
                  }}
                  className="rounded-full bg-background/80 px-3 py-1 text-xs font-medium text-muted-foreground backdrop-blur hover:bg-background pointer-coarse:min-h-11 pointer-coarse:px-4 pointer-coarse:text-sm"
                >
                  {t('Load earlier messages')}
                </button>
              </div>
            )}

            {loading && messages.length === 0 ? (
              <MessagesSkeleton />
            ) : messages.length === 0 ? (
              <EmptyConversation conversation={conversation} topic={topic} />
            ) : (
              days.map((day) => (
                <div key={day.key}>
                  <DaySeparator seconds={day.rows[0].messages[0].created_at} />
                  {day.rows.map((row) => {
                    const message = row.messages[0];
                    const previous = visible[row.first - 1];
                    const next = visible[row.last + 1];
                    const newDay = row.first === day.rows[0].first;
                    const replyId = getReplyTarget(message);
                    // One to one, a reply just below already quotes this message: no thread button.
                    const threadOf = (item: ChatMessage) => {
                      const replies = repliesByParent.get(item.id);
                      const at = position.get(item.id) ?? 0;
                      return !!replies?.length && (conversation.isGroup || replies.some((reply) => (position.get(reply.id) ?? 0) - at > NEAR_REPLY));
                    };
                    // In an album, the first photo with a thread shows the button under the grid.
                    const threadMessage = row.messages.find(threadOf);
                    const replyCount = threadMessage ? repliesByParent.get(threadMessage.id)?.length ?? 0 : 0;
                    return (
                      <Fragment key={message.id}>
                        {row.messages.some((item) => item.id === unreadFrom?.id) && (
                          <p data-unread-divider="" className="my-2 flex items-center gap-3 px-4 text-xs font-semibold text-amber-800 dark:text-amber-300">
                            <span aria-hidden="true" className="h-px flex-1 bg-amber-600/30 dark:bg-amber-400/30" />
                            <span className="rounded-full bg-background/90 px-3 py-1 shadow-sm backdrop-blur">{t('Unread messages')}</span>
                            <span aria-hidden="true" className="h-px flex-1 bg-amber-600/30 dark:bg-amber-400/30" />
                          </p>
                        )}
                        <SelectableRow messages={row.messages} mine={message.pubkey === me}>
                        {row.messages.length > 1 ? (
                          <AlbumGroup
                            messages={row.messages}
                            viewer={me}
                            conversation={whole}
                            first={!groupsWith(previous, message) || newDay}
                            last={!groupsWith(row.messages.at(-1), next)}
                            byId={byId}
                            onReply={onReply}
                            onEdit={onEdit}
                            onJump={jumpTo}
                          />
                        ) : (
                          <MessageBubble
                            message={message}
                            viewer={me}
                            mine={message.pubkey === me}
                            conversation={whole}
                            first={!groupsWith(previous, message) || newDay}
                            last={!groupsWith(message, next)}
                            replyTarget={replyId ? byId.get(replyId) : undefined}
                            reactions={conversation.reactions.get(message.id)}
                            edited={conversation.editedIds.has(message.id)}
                            onReply={onReply}
                            onEdit={onEdit}
                            onJump={jumpTo}
                          />
                        )}
                        </SelectableRow>
                        {threadMessage && (
                          <div className={cn('flex px-2 md:px-4', message.pubkey === me ? 'justify-end' : conversation.isGroup && 'ps-12 md:ps-14')}>
                            <button
                              type="button"
                              aria-haspopup="dialog"
                              aria-expanded={thread?.id === threadMessage.id}
                              onClick={(event) => setThread({ id: threadMessage.id, opener: event.currentTarget })}
                              className="my-0.5 inline-flex min-h-11 items-center gap-2 rounded-full bg-background/90 px-3 text-sm font-semibold text-foreground shadow-sm hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring md:pointer-fine:min-h-8"
                            >
                              <MessagesSquare aria-hidden="true" className="size-4" />
                              <ReplyCount count={replyCount} />
                            </button>
                          </div>
                        )}
                      </Fragment>
                    );
                  })}
                </div>
              ))
            )}
          </div>
        </div>
      </ScrollArea>

      <div className="sr-only" aria-live="polite" aria-atomic="true">
        {announce && (
          <span key={announce.id}>
            {conversation.isGroup && <><AuthorName pubkey={announce.pubkey} />: </>}
            <PreviewText text={messagePreview(announce)} tags={conversation.isRequest ? undefined : announce.tags} />
          </span>
        )}
      </div>

      {thread && threadParent && (
        <MessageThread
          parent={threadParent}
          replies={repliesByParent.get(thread.id) ?? []}
          viewer={me}
          onClose={() => setThread(null)}
          onReturnFocus={(replyId) => {
            if (!scrollRef.current || (replyId && jumpTo(replyId, true))) return;
            (thread.opener.isConnected ? thread.opener : scrollRef.current).focus({ preventScroll: true });
          }}
        />
      )}

      {mentions.length > 0 && (
        <button
          type="button"
          onClick={() => {
            const next = mentions[0];
            setVisitedMentions((visited) => new Set(visited).add(next.id));
            jumpTo(next.id);
          }}
          data-keyboard-lift=""
          aria-label={t('Jump to mention')}
          className="pop-in absolute end-4 bottom-17 flex size-11 items-center justify-center rounded-full border bg-background text-foreground transition-transform hover:scale-105 active:scale-90 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        >
          <AtSign className="size-5" />
          <span className="absolute -top-2 left-1/2 min-w-5 -translate-x-1/2 rounded-full bg-primary px-1.5 text-center text-xs leading-5 font-bold text-primary-foreground">
            {mentions.length}
          </span>
        </button>
      )}

      {!atBottom && messages.length > 0 && (
        <button
          type="button"
          onClick={scrollToBottom}
          data-keyboard-lift=""
          aria-label={newCount > 0 ? tf('{n} new messages, scroll to bottom', { n: newCount }) : t('Scroll to bottom')}
          className="pop-in absolute end-4 bottom-4 flex size-11 items-center justify-center rounded-full border bg-background text-foreground transition-transform hover:scale-105 active:scale-90 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        >
          <ArrowDown className="size-5" />
          {newCount > 0 && (
            <span key={newCount} className="pop-in absolute -top-2 left-1/2 min-w-5 -translate-x-1/2 rounded-full bg-primary px-1.5 text-center text-xs leading-5 font-bold text-primary-foreground">
              {newCount}
            </span>
          )}
        </button>
      )}
    </div>
  );
}

/** Glide to a message, or jump when the person asked for less motion. */
function scrollBehavior(): ScrollBehavior {
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth';
}

function highlight(id: string, focus = false) {
  const element = document.getElementById(`msg-${id}`);
  if (!element) return;
  if (focus) {
    element.tabIndex = -1;
    element.focus({ preventScroll: true });
  }
  element.scrollIntoView({ block: 'center', behavior: scrollBehavior() });
  element.classList.remove('highlight-flash');
  void element.offsetWidth;
  element.classList.add('highlight-flash');
}

/** Sticks to the top while its day's messages scroll under it. */
function DaySeparator({ seconds }: { seconds: number }) {
  return (
    <div className="pointer-events-none sticky top-1 z-10 flex justify-center py-2">
      <RelativeTime seconds={dayKey(seconds) / 1000} dateOnly dated className="rounded-full bg-background/85 px-3 py-1 text-xs font-semibold text-muted-foreground shadow-sm backdrop-blur [&>time]:inline-block [&>time]:first-letter:uppercase" />
    </div>
  );
}

function EmptyConversation({ conversation, topic }: { conversation: Conversation; topic?: GroupTopic }) {
  const other = !conversation.isGroup && !conversation.isSelf ? conversation.participants[0] : undefined;
  const blocked = useIsBlocked(other);
  return (
    <div className="flex flex-1 items-center justify-center px-4 py-10">
      <div className="w-full max-w-sm rounded-3xl border bg-background/90 p-6 text-center shadow-sm backdrop-blur">
        {conversation.isSelf ? (
          <Bee3D className="mx-auto size-32" />
        ) : topic ? (
          <TopicIcon topic={topic} className="mx-auto size-20 bg-muted text-4xl [&>svg]:size-9" />
        ) : (
          <ConversationAvatar conversation={conversation} className="mx-auto size-20" />
        )}
        <h2 className="mt-4 font-display text-xl font-bold">
          {topic ? <bdi>{topic.name}</bdi> : <ConversationTitle conversation={conversation} />}
        </h2>
        <p className="mt-2 text-sm text-muted-foreground">
          {conversation.isSelf
            ? t('Private notes only you can read.')
            : blocked
              ? t('Blocked. Unblock to see this chat again.')
              : t('Say hi 👋 or send a BUZZ!')}
        </p>
        {!conversation.isSelf && !blocked && <BuzzButton conversationId={conversation.id} variant="large" className="mt-5 w-full" />}
        <p className="mt-4 flex items-center justify-center gap-1.5 text-xs text-muted-foreground">
          <Lock className="size-3" /> {t('End-to-end encrypted')}
        </p>
      </div>
    </div>
  );
}
