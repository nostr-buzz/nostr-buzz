import { ArrowDown, Lock, MessagesSquare } from 'lucide-react';
import { Fragment, useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState } from 'react';

import { RelativeTime } from '@/components/RelativeTime';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Bee3D } from '@/components/brand/Bee3D';
import { BuzzButton } from '@/components/chat/BuzzButton';
import { useIsBlocked } from '@/hooks/useBlockList';
import { MessageBubble } from '@/components/chat/MessageBubble';
import { MessageThread, ReplyCount } from '@/components/chat/MessageThread';
import { ConversationAvatar, ConversationTitle } from '@/components/chat/UserAvatar';
import { Skeleton } from '@/components/ui/skeleton';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { getReplyTarget, isBuzz, JUMP_TO_MESSAGE_EVENT } from '@/lib/dm/conversation';
import type { ChatMessage, Conversation } from '@/lib/dm/types';
import { dayKey } from '@/lib/format';
import { cn } from '@/lib/utils';

import { t, tf } from '@/lib/i18n';
const PAGE_SIZE = 120;
const GROUP_WINDOW = 5 * 60;

interface MessageListProps {
  conversation: Conversation;
  loading: boolean;
  onReply: (message: ChatMessage) => void;
  onEdit: (message: ChatMessage) => void;
  /** Open scrolled to this message (from a search result), once it is loaded. */
  jumpToId?: string;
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

export function MessageList({ conversation, loading, onReply, onEdit, jumpToId }: MessageListProps) {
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
  const [limit, setLimit] = useState(PAGE_SIZE);
  const [atBottom, setAtBottom] = useState(true);
  const [seenCount, setSeenCount] = useState(messages.length);
  const [thread, setThread] = useState<{ id: string; opener: HTMLButtonElement } | null>(null);

  const visible = useMemo(() => messages.slice(-limit), [messages, limit]);
  const byId = useMemo(() => new Map(messages.map((message) => [message.id, message])), [messages]);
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
      element.scrollTop = element.scrollHeight;
    } else if (lastId !== lastIdRef.current && (atBottomRef.current || lastMessage?.pubkey === me)) {
      // Sending always brings the view down, and counts as being at the bottom from now on.
      atBottomRef.current = true;
      glidingUntil.current = Date.now() + 600;
      element.scrollTo({ top: element.scrollHeight, behavior: scrollBehavior() });
    }
    lastIdRef.current = lastId;

    const jump = pendingJumpRef.current;
    if (jump) {
      pendingJumpRef.current = null;
      highlight(jump.id, jump.focus);
    }
  }, [lastMessage, me, limit]);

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
    const bottom = element.scrollHeight - element.scrollTop - element.clientHeight < 96;
    atBottomRef.current = bottom;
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
    atBottomRef.current = false;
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
    <div className="relative min-h-0 flex-1">
      <ScrollArea asChild className="h-full">
        <div
          ref={scrollRef}
          onScroll={onScroll}
          className="overscroll-contain pb-3"
          role="log"
          tabIndex={-1}
          aria-live="polite"
          aria-relevant="additions"
          aria-label={t('Messages')}
        >
          <div ref={contentRef} className="mx-auto flex min-h-full max-w-4xl flex-col justify-end">
            {hasMore && (
              <div className="flex justify-center py-3">
                <button
                  type="button"
                  onClick={() => {
                    heightBeforeLoadRef.current = scrollRef.current?.scrollHeight ?? null;
                    setLimit((current) => current + PAGE_SIZE);
                  }}
                  className="rounded-full bg-background/80 px-3 py-1 text-xs font-medium text-muted-foreground backdrop-blur hover:bg-background"
                >
                  {t('Load earlier messages')}
                </button>
              </div>
            )}

            {loading && messages.length === 0 ? (
              <MessagesSkeleton />
            ) : messages.length === 0 ? (
              <EmptyConversation conversation={conversation} />
            ) : (
              visible.map((message, index) => {
                const previous = visible[index - 1];
                const next = visible[index + 1];
                const newDay = !previous || dayKey(previous.created_at) !== dayKey(message.created_at);
                const replyId = getReplyTarget(message);
                const replyCount = repliesByParent.get(message.id)?.length ?? 0;
                return (
                  <Fragment key={message.id}>
                    {newDay && <DaySeparator seconds={message.created_at} />}
                    <MessageBubble
                      message={message}
                      viewer={me}
                      mine={message.pubkey === me}
                      conversation={conversation}
                      first={!groupsWith(previous, message) || newDay}
                      last={!groupsWith(message, next)}
                      replyTarget={replyId ? byId.get(replyId) : undefined}
                      reactions={conversation.reactions.get(message.id)}
                      edited={conversation.editedIds.has(message.id)}
                      onReply={onReply}
                      onEdit={onEdit}
                      onJump={jumpTo}
                    />
                    {replyCount > 0 && (
                      <div className={cn('flex px-2 md:px-4', message.pubkey === me ? 'justify-end' : conversation.isGroup && 'ps-12 md:ps-14')}>
                        <button
                          type="button"
                          aria-haspopup="dialog"
                          aria-expanded={thread?.id === message.id}
                          onClick={(event) => setThread({ id: message.id, opener: event.currentTarget })}
                          className="my-0.5 inline-flex min-h-11 items-center gap-2 rounded-full bg-background/90 px-3 text-sm font-semibold text-foreground shadow-sm hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring md:min-h-8"
                        >
                          <MessagesSquare aria-hidden="true" className="size-4" />
                          <ReplyCount count={replyCount} />
                        </button>
                      </div>
                    )}
                  </Fragment>
                );
              })
            )}
          </div>
        </div>
      </ScrollArea>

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

      {!atBottom && messages.length > 0 && (
        <button
          type="button"
          onClick={scrollToBottom}
          aria-label={newCount > 0 ? tf('{n} new messages, scroll to bottom', { n: newCount }) : t('Scroll to bottom')}
          className="absolute end-4 bottom-4 flex size-11 items-center justify-center rounded-full border bg-background text-foreground transition-transform hover:scale-105 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        >
          <ArrowDown className="size-5" />
          {newCount > 0 && (
            <span className="absolute -top-2 left-1/2 min-w-5 -translate-x-1/2 rounded-full bg-primary px-1.5 text-center text-xs leading-5 font-bold text-primary-foreground">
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

function DaySeparator({ seconds }: { seconds: number }) {
  return (
    <div className="flex justify-center py-2">
      <RelativeTime seconds={dayKey(seconds) / 1000} dateOnly className="rounded-full bg-background/85 px-3 py-1 text-xs font-semibold text-muted-foreground shadow-sm backdrop-blur [&>time]:inline-block [&>time]:first-letter:uppercase" />
    </div>
  );
}

function MessagesSkeleton() {
  const rows = [
    { mine: false, width: 'w-48' },
    { mine: false, width: 'w-64' },
    { mine: true, width: 'w-40' },
    { mine: false, width: 'w-56' },
    { mine: true, width: 'w-72' },
    { mine: true, width: 'w-32' },
  ];
  return (
    <div className="space-y-2 px-4 py-4" aria-busy="true" aria-label={t('Loading messages')}>
      {rows.map((row, index) => (
        <div key={index} className={cn('flex', row.mine ? 'justify-end' : 'justify-start')}>
          <Skeleton className={cn('h-10 rounded-2xl bg-background/70', row.width)} />
        </div>
      ))}
    </div>
  );
}

function EmptyConversation({ conversation }: { conversation: Conversation }) {
  const other = !conversation.isGroup && !conversation.isSelf ? conversation.participants[0] : undefined;
  const blocked = useIsBlocked(other);
  return (
    <div className="flex flex-1 items-center justify-center px-4 py-10">
      <div className="w-full max-w-sm rounded-3xl border bg-background/90 p-6 text-center shadow-sm backdrop-blur">
        {conversation.isSelf ? (
          <Bee3D className="mx-auto size-32" />
        ) : (
          <ConversationAvatar conversation={conversation} className="mx-auto size-20" />
        )}
        <h2 className="mt-4 font-display text-xl font-bold">
          <ConversationTitle conversation={conversation} />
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
