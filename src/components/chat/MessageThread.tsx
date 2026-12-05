import { CornerDownRight } from 'lucide-react';
import { useRef } from 'react';

import { RelativeTime } from '@/components/RelativeTime';
import { PreviewText } from '@/components/chat/MentionSuggestions';
import { AuthorName } from '@/components/chat/UserAvatar';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { messagePreview } from '@/lib/dm/conversation';
import type { ChatMessage } from '@/lib/dm/types';
import { t, tf } from '@/lib/i18n';

export function ReplyCount({ count }: { count: number }) {
  return count === 1 ? t('1 reply') : tf('{n} replies', { n: count });
}

function ThreadMessage({ message, viewer, original = false }: { message: ChatMessage; viewer: string; original?: boolean }) {
  return (
    <span className="block min-w-0 flex-1">
      <span className="flex items-baseline justify-between gap-3 text-sm">
        <span className="min-w-0 truncate font-semibold">{message.pubkey === viewer ? t('You') : <AuthorName pubkey={message.pubkey} />}</span>
        <RelativeTime seconds={message.created_at} compact interactive={false} className="shrink-0 text-xs text-muted-foreground" />
      </span>
      <span dir="auto" className={original ? 'mt-1 line-clamp-2 wrap-anywhere' : 'mt-1 block wrap-anywhere'}>
        <PreviewText text={messagePreview(message)} tags={message.tags} />
      </span>
    </span>
  );
}

export function MessageThread({ parent, replies, viewer, onClose, onReturnFocus }: {
  parent: ChatMessage;
  replies: ChatMessage[];
  viewer: string;
  onClose: () => void;
  onReturnFocus: (selectedReply?: string) => void;
}) {
  const selected = useRef<string>(undefined);
  const title = useRef<HTMLHeadingElement>(null);

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent
        flush
        className="max-h-[85dvh] gap-0 sm:max-w-lg"
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          title.current?.focus();
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          onReturnFocus(selected.current);
        }}
      >
        <DialogHeader className="border-b px-6 pt-6 pb-4 text-start">
          <DialogTitle ref={title} tabIndex={-1} className="outline-none">{t('Replies')}</DialogTitle>
          <DialogDescription>{t('Select a reply to jump to it in chat.')}</DialogDescription>
        </DialogHeader>
        <DialogBody className="space-y-4 p-4">
          <div className="rounded-xl border-s-2 border-primary bg-muted px-4 py-3">
            <p className="mb-1 text-xs font-semibold text-muted-foreground">{t('Original message')}</p>
            <ThreadMessage message={parent} viewer={viewer} original />
          </div>
          <p role="status" aria-atomic="true" className="px-2 text-sm font-semibold text-muted-foreground">
            {replies.length ? <ReplyCount count={replies.length} /> : t('No replies yet.')}
          </p>
          {replies.length > 0 && (
            <ol className="divide-y">
              {replies.map(reply => (
                <li key={reply.id}>
                  <button
                    type="button"
                    className="flex min-h-11 w-full items-center gap-3 rounded-lg px-2 py-3 text-start hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring"
                    onClick={() => {
                      selected.current = reply.id;
                      onClose();
                    }}
                  >
                    <ThreadMessage message={reply} viewer={viewer} />
                    <CornerDownRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground rtl:-scale-x-100" />
                  </button>
                </li>
              ))}
            </ol>
          )}
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}
