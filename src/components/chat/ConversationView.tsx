import { ImageUp, Pin, X } from 'lucide-react';
import { type DragEvent, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';

import { LiveLocationBar } from '@/components/chat/LiveLocationBar';
import { BlockedNotice, RequestNotice } from '@/components/chat/BlockControls';
import { ComposerSkeleton } from '@/components/loading/ContentSkeletons';
import { ChatNoticeAnchor } from '@/components/NoticeStack';
import { ChatSearchBar } from '@/components/chat/ChatSearchBar';
import { ConversationHeader } from '@/components/chat/ConversationHeader';
import { PreviewText } from '@/components/chat/MentionSuggestions';
import { MessageList } from '@/components/chat/MessageList';
import { SelectionBar } from '@/components/chat/MessageSelection';
import { type MessageSelection, MessageSelectionContext } from '@/components/chat/selectionContext';
import type { ComposerHandle } from '@/components/chat/Composer';
import { ProfileSheet } from '@/components/chat/ProfileSheet';
import { TopicBar } from '@/components/chat/GroupTopics';
import { AuthorName } from '@/components/chat/UserAvatar';
import { Button } from '@/components/ui/button';
import { useIsBlocked } from '@/hooks/useBlockList';
import { useConversation, useDM } from '@/hooks/useDM';
import { useChatSettings } from '@/hooks/useChatSettings';
import { useToast } from '@/hooks/useToast';
import { chatPath } from '@/lib/chatPath';
import { JUMP_TO_MESSAGE_EVENT, messagePreview } from '@/lib/dm/conversation';
import type { ChatMessage, Conversation } from '@/lib/dm/types';
import { GENERAL, topicRoom, topicSearch } from '@/lib/groups/topics';
import { cn } from '@/lib/utils';

import { t, tf } from '@/lib/i18n';
import { lazy } from '@/lib/lazy';
const Composer = lazy(() => import('@/components/chat/Composer').then(module => ({ default: module.Composer })));

export function ConversationView({ conversationId }: { conversationId: string }) {
  const conversation = useConversation(conversationId);
  const wallpaper = useChatSettings().settings.chatWallpaper;
  const { setActiveConversationId, markRead, status, synced, canEncrypt, usesBasicSecurity, conversations, isArchived } = useDM();
  const navigate = useNavigate();
  // Opened from a notification before the relays answered: the chat is not empty, only not
  // loaded yet. Show the loading rows for a few seconds instead of "Say hi".
  const [patient, setPatient] = useState(true);
  useEffect(() => {
    if (synced) return;
    const timer = window.setTimeout(() => setPatient(false), 8000);
    return () => window.clearTimeout(timer);
  }, [synced]);
  const [searchParams] = useSearchParams();
  // In a group with topics one of them is open: the one in the address, or the one of the message it points at.
  const topics = conversation?.group?.topics;
  const topicParam = searchParams.get('topic') ?? conversation?.topicOf?.get(searchParams.get('m') ?? '') ?? GENERAL;
  const topic = topics?.length ? (topics.some(({ id }) => id === topicParam) ? topicParam : GENERAL) : undefined;
  const viewId = topic === undefined ? conversationId : topicRoom(conversationId, topic);
  const [replyTo, setReplyTo] = useState<ChatMessage | null>(null);
  /** The part of that message the reply quotes, picked with the mouse. */
  const [replyQuote, setReplyQuote] = useState<string>();
  const composer = useRef<ComposerHandle>(null);
  const [editing, setEditing] = useState<ChatMessage | null>(null);
  /** Text of an edit that failed to send, put back in the editor. */
  const [editText, setEditText] = useState<string>();
  // The composer is a new one once an edit ends: give it the focus the old one had.
  const refocus = useRef(false);
  useEffect(() => {
    if (editing || !refocus.current) return;
    refocus.current = false;
    composer.current?.focus();
  }, [editing]);
  // Messages count as read only while the newest one is in view.
  const [reading, setReading] = useState(false);
  const [infoOpen, setInfoOpen] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [searching, setSearching] = useState(false);
  const other = conversation && !conversation.isGroup && !conversation.isSelf ? conversation.participants[0] : undefined;
  const blocked = useIsBlocked(other);

  useEffect(() => {
    setActiveConversationId(conversationId, topic);
    return () => setActiveConversationId(undefined);
  }, [conversationId, topic, setActiveConversationId]);

  // A reply or an edit stays behind in its topic, and nothing there is read before it shows.
  const [seenView, setSeenView] = useState(viewId);
  if (seenView !== viewId) {
    setSeenView(viewId);
    setReplyTo(null);
    setEditing(null);
    setEditText(undefined);
    setReading(false);
  }

  // A search result, a pin or a picture from the info sheet may be in another topic: open it there.
  const topicOf = conversation?.topicOf;
  useEffect(() => {
    if (topic === undefined) return;
    const onJump = (event: Event) => {
      const id = (event as CustomEvent<unknown>).detail;
      const target = typeof id === 'string' ? topicOf?.get(id) : undefined;
      if (target !== undefined && target !== topic) navigate(`?m=${String(id)}`, { replace: true });
    };
    window.addEventListener(JUMP_TO_MESSAGE_EVENT, onJump);
    return () => window.removeEventListener(JUMP_TO_MESSAGE_EVENT, onJump);
  }, [topic, topicOf, navigate]);

  // Until a group's info is here, its messages may turn out to belong to topics nobody opened.
  const unsorted = !!conversation?.group && !conversation.group.loaded && !topics?.length && !synced;
  useEffect(() => {
    if (!reading || unsorted) return;
    const mark = () => {
      if (document.visibilityState === 'visible' && document.hasFocus()) markRead(conversationId, topic);
    };
    mark();
    document.addEventListener('visibilitychange', mark);
    window.addEventListener('focus', mark);
    return () => {
      document.removeEventListener('visibilitychange', mark);
      window.removeEventListener('focus', mark);
    };
  }, [conversationId, topic, markRead, reading, unsorted]);

  // Messages picked in this chat. Another chat starts with none.
  const [picked, setPicked] = useState<{ chat: string; ids: ReadonlySet<string> }>({ chat: '', ids: new Set() });
  const pickedIds = picked.chat === viewId ? picked.ids : undefined;
  const clearPicked = useCallback(() => setPicked({ chat: '', ids: new Set() }), []);
  // Telegram's keys: Escape leaves the chat, Ctrl/Cmd+F searches it, Alt+Up/Down steps through the list.
  const busy = !!replyTo || !!editing || searching || infoOpen || !!pickedIds?.size;
  useEffect(() => {
    // What Escape belongs to is read before anything handles the key: by the time it bubbles
    // here the composer has already dropped its reply or edit.
    let wasBusy = false;
    const before = (event: KeyboardEvent) => {
      if (event.key === 'Escape') wasBusy = busy || !!document.querySelector('[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]');
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing) return;
      const mod = event.metaKey || event.ctrlKey;
      if (event.key === 'Escape' && !mod && !event.altKey) {
        if (!wasBusy) navigate('/');
      } else if (mod && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'f') {
        event.preventDefault();
        setSearching(true);
      } else if (event.altKey && !mod && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
        const list = conversations.filter(chat => !chat.isRequest && !isArchived(chat.id));
        const next = list[list.findIndex(chat => chat.id === conversationId) + (event.key === 'ArrowDown' ? 1 : -1)];
        if (!next) return;
        event.preventDefault();
        navigate(chatPath(next.id));
      }
    };
    window.addEventListener('keydown', before, true);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', before, true);
      window.removeEventListener('keydown', onKey);
    };
  }, [busy, conversations, isArchived, conversationId, navigate]);

  const selection = useMemo((): MessageSelection => ({
    active: !!pickedIds?.size,
    has: id => !!pickedIds?.has(id),
    toggle: messages => setPicked(current => {
      const ids = new Set(current.chat === viewId ? current.ids : []);
      const all = messages.every(message => ids.has(message.id));
      for (const message of messages) {
        if (all) ids.delete(message.id);
        else ids.add(message.id);
      }
      return { chat: viewId, ids };
    }),
  }), [pickedIds, viewId]);

  if (!conversation) return null;

  const subjectParam = searchParams.get('subject')?.trim().slice(0, 80);
  const pendingSubject = !conversation.subject && conversation.isGroup && subjectParam ? subjectParam : undefined;
  const displayed = pendingSubject ? { ...conversation, subject: pendingSubject } : conversation;
  // The open topic, as a conversation of its own.
  const shown = topic === undefined ? displayed : {
    ...displayed,
    messages: displayed.messages.filter(message => topicOf?.get(message.id) === topic),
    unreadCount: displayed.topicUnread?.get(topic)?.count ?? 0,
    unreadMentions: displayed.topicUnread?.get(topic)?.mentions ?? 0,
  };
  const basic = usesBasicSecurity(conversationId);
  const canAttach = canEncrypt && !conversation.importedFrom && !basic && !blocked && !conversation.group?.readOnly;
  if (basic && editing) setEditing(null);
  // A picked message that was deleted meanwhile is simply no longer there.
  const pickedMessages = pickedIds?.size ? conversation.messages.filter(message => pickedIds.has(message.id)) : [];
  const edit = (message: ChatMessage) => {
    setReplyTo(null);
    setEditText(undefined);
    setEditing(message);
  };

  const onDrop = (event: DragEvent) => {
    event.preventDefault();
    setDragging(false);
    // The composer shows the files and asks before sending them.
    if (canAttach) composer.current?.offerFiles([...event.dataTransfer.files]);
  };

  return (
    <div
      className="chat-wallpaper relative flex h-full min-h-0 flex-1 flex-col"
      data-wallpaper={wallpaper}
      onDragOver={(event) => {
        if (event.dataTransfer.types.includes('Files')) {
          event.preventDefault();
          setDragging(canAttach);
        }
      }}
      onDragLeave={(event) => {
        if (event.currentTarget === event.target) setDragging(false);
      }}
      onDrop={onDrop}
    >
      {searching ? (
        <ChatSearchBar conversation={displayed} onClose={() => setSearching(false)} />
      ) : (
        <ConversationHeader conversation={displayed} onOpenInfo={() => setInfoOpen(true)} onSearch={() => setSearching(true)} />
      )}
      {conversation.group && topic !== undefined && (
        <TopicBar group={conversation.group} unread={conversation.topicUnread} topic={topic}
          onChoose={id => navigate({ search: topicSearch(id) }, { replace: true })} />
      )}
      <PinnedBar conversation={shown} />
      <LiveLocationBar chat={conversation.id} className="z-[5] border-b" />
      <MessageSelectionContext value={selection}>
      <MessageList
        key={viewId}
        viewId={viewId}
        conversation={shown}
        whole={displayed}
        topic={topics?.find(({ id }) => id === topic)}
        loading={status === 'loading' || (!synced && patient)}
        jumpToId={searchParams.get('m') ?? undefined}
        onAtBottomChange={setReading}
        onReply={(message, quote) => {
          setEditing(null);
          setEditText(undefined);
          setReplyTo(message);
          setReplyQuote(quote);
          // Focus during the release itself, including another swipe on the same reply.
          composer.current?.focus();
        }}
        onEdit={edit}
      />
      </MessageSelectionContext>
      <ChatNoticeAnchor />
      {pickedMessages.length > 0 ? (
        <SelectionBar conversation={displayed} messages={pickedMessages} onClear={clearPicked} />
      ) : conversation.importedFrom ? (
        <p role="note" className="border-t bg-background/85 px-4 py-4 pb-[max(1rem,env(safe-area-inset-bottom))] text-center text-sm text-muted-foreground">
          {tf('From {app}. Only on this device.', { app: conversation.importedFrom })}
        </p>
      ) : other && blocked ? (
        <BlockedNotice pubkey={other} />
      ) : (
        <>
          {other && conversation.isRequest && <RequestNotice pubkey={other} />}
          <Suspense fallback={<ComposerSkeleton />}>
            <Composer
              ref={composer}
              key={`${viewId}:${basic}:${editing?.id ?? ''}`}
              conversation={shown}
              topic={topic}
              replyTo={replyTo}
              replyQuote={basic ? undefined : replyQuote}
              editing={editing}
              editText={editText}
              onCancelReply={() => setReplyTo(null)}
              onCancelEdit={(keepFocus) => {
                refocus.current = !!keepFocus;
                setEditing(null);
                setEditText(undefined);
              }}
              onEditFailed={(message, text) => {
                setReplyTo(null);
                setEditText(text);
                setEditing(message);
              }}
              onEdit={edit}
              subject={pendingSubject}
            />
          </Suspense>
        </>
      )}
      <ProfileSheet conversation={displayed} open={infoOpen} onOpenChange={setInfoOpen} />

      {dragging && canAttach && (
        <div className="pointer-events-none absolute inset-3 z-20 flex flex-col items-center justify-center gap-2 rounded-3xl border-2 border-dashed border-primary bg-background/85 backdrop-blur-sm">
          <ImageUp className="size-10 text-amber-600 dark:text-amber-400" />
          <p className="font-display text-lg font-bold">{t('Drop to send')}</p>
          <p className="text-sm text-muted-foreground">{t('Encrypted before upload')}</p>
        </div>
      )}
    </div>
  );
}

/** Telegram-style bar with the chat's pinned messages. Tap to jump; it cycles through pins. */
function PinnedBar({ conversation }: { conversation: Conversation }) {
  const { setGroupPinned, pinnedMessageAt, toggleMessagePin } = useDM();
  const { toast } = useToast();
  const [index, setIndex] = useState(0);
  const group = conversation.group;
  // A group's pins come from the group, newest first; a direct chat's are one's own.
  const pinned = group
    ? group.pinned
      .map((id) => conversation.messages.find((message) => message.id === id))
      .filter((message): message is ChatMessage => message !== undefined)
    : conversation.isGroup ? [] : conversation.messages
      .filter((message) => pinnedMessageAt(message.id) !== undefined)
      .sort((a, b) => (pinnedMessageAt(b.id) ?? 0) - (pinnedMessageAt(a.id) ?? 0));
  if (pinned.length === 0) return null;

  const current = index % pinned.length;
  const message = pinned[current];

  const jump = () => {
    window.dispatchEvent(new CustomEvent(JUMP_TO_MESSAGE_EVENT, { detail: message.id }));
    setIndex(current + 1);
  };

  const unpin = () => {
    if (!group) {
      toggleMessagePin(message);
      return;
    }
    setGroupPinned(group.id, message.id, false).catch((error: unknown) =>
      toast({ title: t('Could not unpin'), description: error instanceof Error ? error.message : undefined, variant: 'destructive' }),
    );
  };

  return (
    <div className="z-[5] flex items-center gap-2 border-b bg-background/85 px-3 py-1.5 backdrop-blur-md md:px-4">
      <button type="button" onClick={jump} className="flex min-w-0 flex-1 items-center gap-3 rounded-lg py-1 text-start">
        <span className="flex h-9 flex-col gap-0.5" aria-hidden="true">
          {pinned.slice(0, 4).map((item, i) => (
            <span key={item.id} className={cn('w-0.5 flex-1 rounded-full', i === current % 4 ? 'bg-primary' : 'bg-muted-foreground/30')} />
          ))}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-xs font-semibold text-amber-700 dark:text-amber-400">
            {t('Pinned')}{pinned.length > 1 ? ` ${current + 1}/${pinned.length}` : ''}
          </span>
          <span className="block truncate text-sm" dir="auto">
            <AuthorName pubkey={message.pubkey} className="font-medium" />: <PreviewText text={messagePreview(message)} tags={message.tags} />
          </span>
        </span>
      </button>
      {!group || group.can.pin ? (
        <Button variant="ghost" size="icon-sm" className="shrink-0 rounded-full text-muted-foreground pointer-coarse:size-11" aria-label={t('Unpin')} onClick={unpin}>
          <X />
        </Button>
      ) : (
        <Pin className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
      )}
    </div>
  );
}
