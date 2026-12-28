import type { NostrEvent } from '@nostrify/nostrify';
import { Copy, Loader2, MessagesSquare, MoreHorizontal, Reply, SendHorizontal, X } from 'lucide-react';
import { type FormEvent, type KeyboardEvent, type ReactNode, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';

import { RelativeTime } from '@/components/RelativeTime';
import { MessageText } from '@/components/chat/MessageText';
import { AuthorName, UserAvatar } from '@/components/chat/UserAvatar';
import { BlobImage } from '@/components/media/BlobMedia';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Skeleton } from '@/components/ui/skeleton';
import { Textarea } from '@/components/ui/textarea';
import { useBlockedSet } from '@/hooks/useBlockList';
import { useToast } from '@/hooks/useToast';
import { t } from '@/lib/i18n';
import { continuesMessage, repliedId, roomText } from '@/lib/social/roomMessages';
import { cn } from '@/lib/utils';

/* What relay groups (NIP-29) and public chats (NIP-28) share: their lists, messages and composer. */

function Glyph({ className }: { className?: string }) {
  return (
    <span aria-hidden="true" className={cn('grid shrink-0 place-items-center rounded-2xl bg-primary/15 text-amber-800 dark:text-amber-300', className)}>
      <MessagesSquare className="size-1/2 max-h-8 max-w-8" />
    </span>
  );
}

export function RoomPicture({ group, className }: { group?: { picture?: string }; className?: string }) {
  return group?.picture ? (
    <BlobImage src={group.picture} variant="avatar" className={cn('size-12 shrink-0 rounded-2xl bg-muted', className)} imgClassName="size-full object-cover"
      fallback={<Glyph className="size-full" />} />
  ) : <Glyph className={cn('size-12', className)} />;
}

export function RoomRows({ count = 3 }: { count?: number }) {
  return (
    <div role="group" aria-busy="true" aria-label={t('Loading groups')} className="motion-reduce:[&_*]:animate-none">
      {Array.from({ length: count }, (_, index) => (
        <div key={index} aria-hidden="true" className="flex items-center gap-4 border-b px-4 py-4 sm:px-6">
          <Skeleton className="size-12 rounded-2xl" />
          <div className="flex-1 space-y-2"><Skeleton className="h-4 w-1/3" /><Skeleton className="h-3 w-2/3" /></div>
        </div>
      ))}
    </div>
  );
}

export function SectionTitle({ id, children }: { id: string; children: string }) {
  return <h2 id={id} className="px-4 pt-5 pb-2 text-sm font-semibold text-muted-foreground sm:px-6">{children}</h2>;
}

const TABS = [
  { to: '/social/groups', label: 'Groups' },
  { to: '/social/chats', label: 'Public chats' },
] as const;

/** Groups and public chats, side by side at the top of both pages. */
export function RoomTabs({ current }: { current: typeof TABS[number]['to'] }) {
  return (
    <nav aria-label={t('Groups')} className="flex gap-1 px-4 sm:px-6">
      {TABS.map(({ to, label }) => (
        <Link key={to} to={to} aria-current={to === current ? 'page' : undefined}
          className={cn('flex min-h-11 flex-1 items-center justify-center border-b-2 px-3 text-sm font-semibold focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring',
            to === current ? 'border-foreground' : 'border-transparent text-muted-foreground hover:text-foreground')}>
          {t(label)}
        </Link>
      ))}
    </nav>
  );
}

interface RoomMessagesProps {
  messages: NostrEvent[];
  /** Offered when the reader can write here. */
  onReply?: (message: NostrEvent) => void;
  /** More choices in a message's menu. */
  actions?: (message: NostrEvent) => ReactNode;
}

export function RoomMessages({ messages, onReply, actions }: RoomMessagesProps) {
  const blocked = useBlockedSet();
  const shown = messages.filter((message) => !blocked.has(message.pubkey));
  const byId = new Map(shown.map((message) => [message.id, message]));
  return (
    <ol>
      {shown.map((message, index) => {
        const replied = repliedId(message);
        return (
          <RoomMessage key={message.id} message={message} grouped={!replied && continuesMessage(shown[index - 1], message)}
            parent={replied ? byId.get(replied) ?? null : undefined} onReply={onReply} actions={actions} />
        );
      })}
    </ol>
  );
}

/** `parent`: the message it answers, null when that one is not here. */
function RoomMessage({ message, grouped, parent, onReply, actions }: { message: NostrEvent; grouped: boolean; parent?: NostrEvent | null } & Omit<RoomMessagesProps, 'messages'>) {
  const { toast } = useToast();
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(roomText(message));
      toast({ title: t('Text copied') });
    } catch {
      toast({ title: t('Could not copy'), variant: 'destructive' });
    }
  };
  return (
    <li className={cn('group/message relative flex gap-3 px-4 hover:bg-accent/30 sm:px-6', grouped ? 'pt-0.5' : 'mt-2 pt-1')}>
      {grouped ? <span className="w-9 shrink-0" /> : <UserAvatar pubkey={message.pubkey} className="size-9 shrink-0" />}
      <div className="min-w-0 flex-1">
        {!grouped && (
          <p className="flex items-baseline gap-2 text-sm">
            <AuthorName pubkey={message.pubkey} className="truncate font-semibold" />
            <RelativeTime seconds={message.created_at} short className="shrink-0 text-xs text-muted-foreground" />
          </p>
        )}
        {parent !== undefined && (
          <p className="mt-0.5 mb-1 truncate border-s-2 border-primary ps-2 text-sm text-muted-foreground" dir="auto">
            {parent ? <><AuthorName pubkey={parent.pubkey} className="font-medium" />: {roomText(parent)}</> : t('Original unavailable')}
          </p>
        )}
        <MessageText content={roomText(message)} emojiTags={message.tags} className="text-[0.95rem] wrap-anywhere" />
      </div>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon-sm" aria-label={t('Message options')}
            className="shrink-0 self-start rounded-full text-muted-foreground group-hover/message:opacity-100 focus-visible:opacity-100 data-[state=open]:opacity-100 pointer-fine:opacity-0">
            <MoreHorizontal />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-52">
          {onReply && <DropdownMenuItem onSelect={() => onReply(message)}><Reply /> {t('Reply')}</DropdownMenuItem>}
          <DropdownMenuItem onSelect={() => void copy()}><Copy /> {t('Copy text')}</DropdownMenuItem>
          {actions?.(message)}
        </DropdownMenuContent>
      </DropdownMenu>
    </li>
  );
}

interface RoomComposerProps {
  replyTo?: NostrEvent;
  onCancelReply: () => void;
  onSend: (content: string) => Promise<unknown>;
}

export function RoomComposer({ replyTo, onCancelReply, onSend }: RoomComposerProps) {
  const { toast } = useToast();
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const box = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (replyTo) box.current?.focus();
  }, [replyTo]);

  const submit = async (event?: FormEvent) => {
    event?.preventDefault();
    const content = text.trim();
    if (!content || sending) return;
    setSending(true);
    try {
      await onSend(content);
      setText('');
      onCancelReply();
      box.current?.focus();
    } catch (error) {
      toast({ title: t("Couldn't send"), description: error instanceof Error ? error.message : undefined, variant: 'destructive' });
    } finally {
      setSending(false);
    }
  };
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing && window.matchMedia('(pointer: fine)').matches) {
      event.preventDefault();
      void submit();
    }
  };

  return (
    <form onSubmit={(event) => void submit(event)}>
      {replyTo && (
        <div className="mb-2 flex items-center gap-2 text-sm text-muted-foreground">
          <Reply aria-hidden="true" className="size-4 shrink-0" />
          <p className="min-w-0 flex-1 truncate" dir="auto"><AuthorName pubkey={replyTo.pubkey} className="font-medium" />: {roomText(replyTo)}</p>
          <Button type="button" variant="ghost" size="icon-sm" className="shrink-0 rounded-full" aria-label={t('Cancel reply')} onClick={onCancelReply}><X /></Button>
        </div>
      )}
      <div className="flex items-end gap-2">
        <Textarea ref={box} value={text} onChange={(event) => setText(event.target.value)} onKeyDown={onKeyDown} rows={1} dir="auto"
          placeholder={t('Message')} aria-label={t('Message')} maxLength={8000}
          className="max-h-40 min-h-11 resize-none rounded-3xl py-2.5 field-sizing-content" />
        <Button type="submit" size="icon" className="size-11 shrink-0 rounded-full" disabled={!text.trim() || sending} aria-label={t('Send')}>
          {sending ? <Loader2 className="motion-safe:animate-spin" /> : <SendHorizontal />}
        </Button>
      </div>
    </form>
  );
}
