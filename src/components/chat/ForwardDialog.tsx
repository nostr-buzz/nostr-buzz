import type { NostrMetadata } from '@nostrify/nostrify';
import { useQueryClient } from '@tanstack/react-query';
import { Check, Search, Send } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';

import { ScrollArea } from '@/components/ui/scroll-area';
import { ConversationAvatar, ConversationTitle } from '@/components/chat/UserAvatar';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { useAuthor } from '@/hooks/useAuthor';
import { useDM } from '@/hooks/useDM';
import { useToast } from '@/hooks/useToast';
import { DM_KIND, type ChatMessage, type Conversation } from '@/lib/dm/types';
import { searchName, prettyNip05, shortNpub } from '@/lib/format';
import { t, tf } from '@/lib/i18n';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { foldText } from '@/lib/search';
import { cn } from '@/lib/utils';

/** Pick the chats to forward one message, or several in their order, to. */
export function ForwardDialog({ messages, onClose, onForwarded }: { messages: readonly ChatMessage[]; onClose: () => void; onForwarded?: () => void }) {
  const { conversations, getConversation, forwardMessage, sendText, usesBasicSecurity, canSendBasic, canEncrypt } = useDM();
  const me = useCurrentUser().user?.pubkey;
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [query, setQuery] = useState('');
  const [picked, setPicked] = useState<string[]>([]);
  const [comment, setComment] = useState('');
  const title = useRef<HTMLHeadingElement>(null);
  const hasFile = messages.some(message => message.kind === DM_KIND.file);

  const targets = useMemo(() => {
    // Only chats the user can post in.
    const chats = conversations.filter((c) => !c.isSelf && !c.importedFrom && !c.isRequest && !c.group?.readOnly &&
      (usesBasicSecurity(c.id) ? canSendBasic && !hasFile : canEncrypt));
    // Saved messages comes first and is always there, like Telegram, even before its first note.
    const list = me && canEncrypt ? [getConversation(me), ...chats] : chats;
    const needle = foldText(query.trim());
    if (!needle) return list;
    const nameOf = (pubkey: string) =>
      foldText(searchName(pubkey, queryClient.getQueryData<{ metadata?: NostrMetadata }>(['nostr', 'author', pubkey])?.metadata));
    return list.filter(
      (c) =>
        (c.isSelf && ('saved messages'.includes(needle) || foldText(t('Saved messages')).includes(needle))) ||
        (c.subject && foldText(c.subject).includes(needle)) ||
        c.participants.some((pubkey) => nameOf(pubkey).includes(needle)),
    );
  }, [conversations, getConversation, me, query, queryClient, usesBasicSecurity, canSendBasic, canEncrypt, hasFile]);

  const toggle = (id: string) => setPicked(list => list.includes(id) ? list.filter(other => other !== id) : [...list, id]);

  const send = () => {
    const note = comment.trim();
    const jobs = picked.map(async (conversationId) => {
      // One after another, so they arrive in the order they were written.
      for (const message of messages) await forwardMessage(message, conversationId);
      if (note) await sendText(conversationId, note);
    });
    onClose();
    onForwarded?.();
    void Promise.allSettled(jobs).then((results) => {
      const failed = results.find(result => result.status === 'rejected');
      if (!failed) toast({ title: t('Forwarded') });
      else toast({ title: t('Could not forward'), description: failed.reason instanceof Error ? failed.reason.message : undefined, variant: 'destructive' });
    });
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      {/* A fixed height: the sheet does not grow or shrink as the list filters or loads. */}
      <DialogContent
        flush
        className="h-[min(36rem,85dvh)] gap-0 overflow-hidden sm:max-w-md"
        onOpenAutoFocus={(event) => {
          // On a phone, focusing the search box would raise the keyboard while the sheet slides in,
          // and the sheet would jump with it. The keyboard comes up when they tap the box.
          if (window.matchMedia('(pointer: coarse)').matches) {
            event.preventDefault();
            title.current?.focus({ preventScroll: true });
          }
        }}
      >
        <DialogHeader className="border-b px-6 pt-6 pb-4">
          <DialogTitle ref={title} tabIndex={-1} className="outline-none">{t('Forward to')}</DialogTitle>
          <DialogDescription className="sr-only">{t('Pick a chat to send a copy of this message to.')}</DialogDescription>
          <div className="relative mt-2">
            <Search className="pointer-events-none absolute top-1/2 start-3 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={t('Search')}
              aria-label={t('Search chats')}
              dir="auto"
              className="h-10 rounded-full border-transparent bg-muted ps-9 shadow-none focus-visible:bg-background"
            />
          </div>
        </DialogHeader>
        <ScrollArea asChild className="flex-1">
          <ul aria-label={t('Send to')} className="overscroll-contain p-2">
            {targets.length === 0 && <li className="px-4 py-10 text-center text-sm text-muted-foreground">{t('No chats found.')}</li>}
            {targets.map((conversation) => {
              const on = picked.includes(conversation.id);
              return (
                <li key={conversation.id}>
                  <button
                    type="button"
                    role="checkbox"
                    aria-checked={on}
                    onClick={() => toggle(conversation.id)}
                    className="flex w-full items-center gap-3 rounded-2xl px-3 py-2 text-start transition-colors hover:bg-accent/70 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none active:bg-accent"
                  >
                    <ConversationAvatar conversation={conversation} className="size-12 shrink-0" />
                    <span className="flex min-w-0 flex-1 flex-col">
                      <ConversationTitle conversation={conversation} className="truncate font-semibold" />
                      <Subline conversation={conversation} />
                    </span>
                    {/* Nothing to see until a row is picked: the list stays as calm as a contact list. */}
                    <span aria-hidden="true" className={cn(
                      'flex size-6 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground transition-all motion-reduce:transition-none',
                      on ? 'scale-100 opacity-100' : 'scale-50 opacity-0',
                    )}>
                      <Check className="size-3.5" strokeWidth={3} />
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </ScrollArea>
        {picked.length > 0 && (
          <form className="flex shrink-0 items-center gap-2 border-t px-4 py-3" onSubmit={(event) => { event.preventDefault(); send(); }}>
            <input
              value={comment}
              onChange={event => setComment(event.target.value)}
              placeholder={t('Add a comment')}
              aria-label={t('Add a comment')}
              dir="auto"
              maxLength={2000}
              enterKeyHint="send"
              className="h-11 min-w-0 flex-1 rounded-full bg-muted px-4 text-base outline-none placeholder:text-muted-foreground focus-visible:bg-accent"
            />
            <button type="submit" aria-label={tf('Send to {n}', { n: picked.length })}
              className="flex h-11 shrink-0 items-center gap-2 rounded-full bg-primary px-5 font-semibold text-primary-foreground transition-transform hover:bg-primary/90 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:outline-none active:scale-95 motion-reduce:transition-none">
              <Send className="size-4 rtl:-scale-x-100" />
              {t('Send')}
              {picked.length > 1 && <span className="tabular-nums">{picked.length}</span>}
            </button>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}

/** The quiet second line of a row: who this is, in the shortest form that tells them apart. */
function Subline({ conversation }: { conversation: Conversation }) {
  const style = 'truncate text-sm text-muted-foreground';
  if (conversation.isSelf) return null;
  if (conversation.isGroup) return <span className={style}>{tf('{n} members', { n: conversation.participants.length + 1 })}</span>;
  return <Handle pubkey={conversation.participants[0]} className={style} />;
}

function Handle({ pubkey, className }: { pubkey: string; className?: string }) {
  const metadata = useAuthor(pubkey).data?.metadata;
  // Without a name the first line is the short npub already: saying it twice helps nobody.
  if (!metadata?.nip05 && !metadata?.name && !metadata?.display_name) return null;
  return <span className={className} dir="ltr">{metadata?.nip05 ? prettyNip05(metadata.nip05) : shortNpub(pubkey)}</span>;
}
