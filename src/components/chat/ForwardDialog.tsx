import type { NostrMetadata } from '@nostrify/nostrify';
import { useQueryClient } from '@tanstack/react-query';
import { Search } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';

import { ScrollArea } from '@/components/ui/scroll-area';
import { ConversationAvatar, ConversationTitle } from '@/components/chat/UserAvatar';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { useDM } from '@/hooks/useDM';
import { useToast } from '@/hooks/useToast';
import { DM_KIND, type ChatMessage } from '@/lib/dm/types';
import { displayName } from '@/lib/format';
import { foldText } from '@/lib/search';

import { t } from '@/lib/i18n';
/** Pick a chat to forward one message, or several in their order, to. */
export function ForwardDialog({ messages, onClose, onForwarded }: { messages: readonly ChatMessage[]; onClose: () => void; onForwarded?: () => void }) {
  const { conversations, forwardMessage, usesBasicSecurity, canSendBasic, canEncrypt } = useDM();
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [query, setQuery] = useState('');
  const title = useRef<HTMLHeadingElement>(null);
  const hasFile = messages.some(message => message.kind === DM_KIND.file);

  const targets = useMemo(() => {
    // Only chats the user can post in.
    const list = conversations.filter((c) => !c.isRequest && !c.group?.readOnly &&
      (usesBasicSecurity(c.id) ? canSendBasic && !hasFile : canEncrypt));
    const needle = foldText(query.trim());
    if (!needle) return list;
    const nameOf = (pubkey: string) =>
      foldText(displayName(pubkey, queryClient.getQueryData<{ metadata?: NostrMetadata }>(['nostr', 'author', pubkey])?.metadata));
    return list.filter(
      (c) =>
        (c.isSelf && 'saved messages'.includes(needle)) ||
        (c.subject && foldText(c.subject).includes(needle)) ||
        c.participants.some((pubkey) => nameOf(pubkey).includes(needle)),
    );
  }, [conversations, query, queryClient, usesBasicSecurity, canSendBasic, canEncrypt, hasFile]);

  const forward = (conversationId: string) => {
    onClose();
    onForwarded?.();
    // One after another, so they arrive in the order they were written.
    messages.reduce((sent, message) => sent.then(() => forwardMessage(message, conversationId)), Promise.resolve()).then(
      () => toast({ title: t('Forwarded') }),
      (error: unknown) =>
        toast({ title: t('Could not forward'), description: error instanceof Error ? error.message : undefined, variant: 'destructive' }),
    );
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
          <ul className="overscroll-contain p-2">
            {targets.length === 0 && <li className="px-4 py-10 text-center text-sm text-muted-foreground">{t('No chats found.')}</li>}
            {targets.map((conversation) => (
              <li key={conversation.id}>
                <button
                  type="button"
                  onClick={() => forward(conversation.id)}
                  className="flex w-full items-center gap-3 rounded-xl px-3 py-2 text-start transition-colors hover:bg-accent/70 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                >
                  <ConversationAvatar conversation={conversation} className="size-11 shrink-0" />
                  <ConversationTitle conversation={conversation} className="min-w-0 flex-1 truncate font-medium" />
                </button>
              </li>
            ))}
          </ul>
        </ScrollArea>
      </DialogContent>
    </Dialog>
  );
}
