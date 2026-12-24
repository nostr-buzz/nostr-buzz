import type { NostrEvent, NostrMetadata } from '@nostrify/nostrify';
import { useQueryClient } from '@tanstack/react-query';
import { Bookmark, Check, Link2, Mail, MessageCircle, Search, Send, Share } from 'lucide-react';
import { useMemo, useState, type ReactNode } from 'react';

import { AuthorName, ConversationAvatar, ConversationTitle, UserAvatar } from '@/components/chat/UserAvatar';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { ScrollArea } from '@/components/ui/scroll-area';
import { useAuthor } from '@/hooks/useAuthor';
import { useBlockedSet } from '@/hooks/useBlockList';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useDM } from '@/hooks/useDM';
import { useFollows } from '@/hooks/useFollows';
import { useIsMobile } from '@/hooks/useIsMobile';
import { useBookmarkIds, useSetBookmark } from '@/hooks/useLists';
import { useSocialChatReference } from '@/hooks/useSocialChatReference';
import { useToast } from '@/hooks/useToast';
import type { Conversation } from '@/lib/dm/types';
import { displayName, prettyNip05, shortNpub } from '@/lib/format';
import { t, tf } from '@/lib/i18n';
import { foldText } from '@/lib/search';
import { NOTE } from '@/lib/social/notes';
import { POLL } from '@/lib/social/polls';
import { cn } from '@/lib/utils';

interface ShareSheetProps {
  /** The public link, for copying and for other apps. */
  url: string;
  title?: string;
  /** What a chat receives instead of the link: a `nostr:` reference shown as a card. */
  reference?: string;
  /** Keeps the post in the user's bookmarks, or takes it out. */
  bookmark?: { saved: boolean; toggle: () => void };
  onClose: () => void;
}

/** One place to send to: a chat the user has, or someone they follow and never wrote to. */
interface Target { id: string; conversation?: Conversation }

const MAX_ROWS = 60;

/** Share a post like the big social apps do: send it to people here, or hand the link to another app. */
export function ShareSheet({ url, title, reference, bookmark, onClose }: ShareSheetProps) {
  const { user } = useCurrentUser();
  const { conversations, getConversation, sendText, usesBasicSecurity, canSendBasic, canEncrypt } = useDM();
  const follows = useFollows(user?.pubkey).data;
  const blocked = useBlockedSet();
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const isMobile = useIsMobile();
  const [query, setQuery] = useState('');
  const [picked, setPicked] = useState<string[]>([]);
  const [comment, setComment] = useState('');

  const targets = useMemo<Target[]>(() => {
    if (!user) return [];
    const others = conversations.filter(c => !c.isSelf && !c.isRequest && !c.group?.readOnly &&
      (usesBasicSecurity(c.id) ? canSendBasic : canEncrypt));
    // Saved messages comes first and is always there, even before its first note.
    const chats = canEncrypt ? [getConversation(user.pubkey), ...others] : others;
    const needle = foldText(query.trim());
    if (!needle) return chats.slice(0, MAX_ROWS).map(conversation => ({ id: conversation.id, conversation }));

    const nameOf = (pubkey: string) => {
      const metadata = queryClient.getQueryData<{ metadata?: NostrMetadata }>(['nostr', 'author', pubkey])?.metadata;
      return foldText(`${displayName(pubkey, metadata)} ${metadata?.name ?? ''} ${metadata?.nip05 ?? ''}`);
    };
    const found: Target[] = chats.filter(c =>
      (c.isSelf && foldText(t('Saved messages')).includes(needle)) ||
      (c.subject && foldText(c.subject).includes(needle)) ||
      c.participants.some(pubkey => nameOf(pubkey).includes(needle)))
      .map(conversation => ({ id: conversation.id, conversation }));
    // People the user follows can get it too, in a chat that starts with this message.
    if (canEncrypt) {
      const known = new Set(conversations.map(c => c.id));
      for (const pubkey of follows ?? []) {
        if (found.length >= MAX_ROWS) break;
        if (pubkey !== user.pubkey && !known.has(pubkey) && !blocked.has(pubkey) && nameOf(pubkey).includes(needle)) found.push({ id: pubkey });
      }
    }
    return found.slice(0, MAX_ROWS);
  }, [user, conversations, getConversation, query, queryClient, follows, blocked, usesBasicSecurity, canSendBasic, canEncrypt]);

  const toggle = (id: string) => setPicked(list => list.includes(id) ? list.filter(other => other !== id) : [...list, id]);

  const send = () => {
    const note = comment.trim();
    const jobs = picked.map(async id => {
      await sendText(id, reference ?? url);
      if (note) await sendText(id, note);
    });
    onClose();
    void Promise.allSettled(jobs).then(results => {
      const failed = results.find(result => result.status === 'rejected');
      if (!failed) toast({ title: t('Sent') });
      else toast({ title: t('Could not send'), description: failed.reason instanceof Error ? failed.reason.message : undefined, variant: 'destructive' });
    });
  };

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      toast({ title: t('Link copied') });
      onClose();
    } catch {
      toast({ title: t('Could not copy the link'), variant: 'destructive' });
    }
  };

  const shareVia = async () => {
    try {
      await navigator.share({ title, url });
      onClose();
    } catch (error) {
      if (!(error instanceof Error && error.name === 'AbortError')) toast({ title: t('Could not share'), variant: 'destructive' });
    }
  };

  const link = encodeURIComponent(url);
  const text = encodeURIComponent(title ?? '');
  const touch = typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches;

  return (
    <Dialog open onOpenChange={open => !open && onClose()}>
      <DialogContent flush showCloseButton={!isMobile} className="max-h-[85dvh] gap-0 sm:max-w-md">
        <DialogTitle className={cn('px-6 pt-5', isMobile && 'sr-only')}>{t('Share')}</DialogTitle>
        <DialogDescription className="sr-only">{t('Send this to people here or to another app.')}</DialogDescription>

        {user && <>
          {/* Like X: a bare field with "Search" in the middle, which steps aside once typing starts. */}
          <div className="relative shrink-0 border-b px-4 pt-6 pb-2 sm:pt-2">
            <input
              value={query}
              onChange={event => setQuery(event.target.value)}
              aria-label={t('Search people')}
              dir="auto"
              enterKeyHint="search"
              className="peer h-11 w-full bg-transparent px-2 text-base outline-none"
            />
            {!query && <span aria-hidden="true" className="pointer-events-none absolute inset-x-0 bottom-2 flex h-11 items-center justify-center gap-2 font-semibold text-muted-foreground transition-opacity peer-focus:opacity-60 motion-reduce:transition-none">
              <Search className="size-4" strokeWidth={2.5} />{t('Search')}
            </span>}
          </div>
          <ScrollArea asChild className="h-[min(22rem,46dvh)] min-h-20 shrink">
            <ul aria-label={t('Send to')} className="overscroll-contain p-2">
              {targets.length === 0 && <li className="px-4 py-10 text-center text-sm text-muted-foreground">{t('No one found.')}</li>}
              {targets.map(target => {
                const on = picked.includes(target.id);
                return (
                  <li key={target.id}>
                    <button
                      type="button"
                      role="checkbox"
                      aria-checked={on}
                      onClick={() => toggle(target.id)}
                      className="flex w-full items-center gap-3 rounded-2xl px-3 py-2 text-start transition-colors hover:bg-accent/70 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none active:bg-accent"
                    >
                      {target.conversation
                        ? <ConversationAvatar conversation={target.conversation} className="size-12 shrink-0" />
                        : <UserAvatar pubkey={target.id} className="size-12 shrink-0" />}
                      <span className="flex min-w-0 flex-1 flex-col">
                        {target.conversation
                          ? <ConversationTitle conversation={target.conversation} className="truncate font-semibold" />
                          : <AuthorName pubkey={target.id} className="truncate font-semibold" />}
                        <Subline target={target} />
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
        </>}

        {picked.length > 0 ? (
          <form className="flex shrink-0 items-center gap-2 border-t px-4 py-3" onSubmit={event => { event.preventDefault(); send(); }}>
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
        ) : (
          // One row that always fits the width: every action gets an equal share, none is cut off.
          <div className={cn('flex shrink-0 justify-center px-2 pb-4', user ? 'border-t pt-4' : 'pt-8 sm:pt-4')}>
              <Action label={t('Copy link')} onClick={() => void copy()}><Link2 className="size-5" /></Action>
              {typeof navigator.share === 'function' && <Action label={t('Share via…')} onClick={() => void shareVia()}><Share className="size-5" /></Action>}
              {bookmark && <Action label={bookmark.saved ? t('Remove bookmark') : t('Bookmark')} onClick={() => { onClose(); bookmark.toggle(); }}>
                <Bookmark className={cn('size-5', bookmark.saved && 'fill-current')} />
              </Action>}
              {touch && <Action label={t('Messages')} href={`sms:?&body=${link}`} tone="bg-[#34c759] text-white" onClick={onClose}>
                <MessageCircle className="size-[22px] fill-current" />
              </Action>}
              <Action label="WhatsApp" href={`https://wa.me/?text=${link}`} tone="bg-[#25d366] text-white" onClick={onClose}>
                <Glyph className="size-[26px]" d="M12.04 2C6.58 2 2.13 6.45 2.13 11.91c0 1.75.46 3.45 1.32 4.95L2.05 22l5.25-1.38c1.45.79 3.08 1.21 4.74 1.21 5.46 0 9.91-4.45 9.91-9.91 0-2.65-1.03-5.14-2.9-7.01A9.82 9.82 0 0 0 12.04 2m.01 1.67c2.2 0 4.26.86 5.82 2.42a8.23 8.23 0 0 1 2.41 5.83c0 4.54-3.7 8.23-8.24 8.23-1.48 0-2.93-.39-4.19-1.15l-.3-.17-3.12.82.83-3.04-.2-.32a8.2 8.2 0 0 1-1.26-4.38c.01-4.54 3.7-8.24 8.25-8.24M8.53 7.33c-.16 0-.43.06-.66.31-.22.25-.87.86-.87 2.07 0 1.22.89 2.39 1 2.56.14.17 1.76 2.67 4.25 3.73.59.27 1.05.42 1.41.53.59.19 1.13.16 1.56.1.48-.07 1.46-.6 1.67-1.18.21-.58.21-1.07.15-1.18-.07-.1-.23-.16-.48-.27-.25-.14-1.47-.74-1.69-.82-.23-.08-.37-.12-.56.12-.16.25-.64.81-.78.97-.15.17-.29.19-.53.07-.26-.13-1.06-.39-2-1.23-.74-.66-1.23-1.47-1.38-1.72-.12-.24-.01-.39.11-.5.11-.11.27-.29.37-.44.13-.14.17-.25.25-.41.08-.17.04-.31-.02-.43-.06-.11-.56-1.35-.77-1.84-.2-.48-.4-.42-.56-.43-.14 0-.3-.01-.47-.01Z" />
              </Action>
              <Action label="Telegram" href={`https://t.me/share/url?url=${link}${text && `&text=${text}`}`} tone="bg-[#2aabee] text-white" onClick={onClose}>
                <Glyph className="size-[26px] -translate-x-px" d="M9.78 18.65l.28-4.23 7.68-6.92c.34-.31-.07-.46-.52-.19L7.74 13.3 3.64 12c-.88-.25-.89-.86.2-1.3l15.97-6.16c.73-.33 1.43.18 1.15 1.3l-2.72 12.81c-.19.91-.74 1.13-1.5.71L12.6 16.3l-1.99 1.93c-.23.23-.42.42-.83.42Z" />
              </Action>
              {!touch && <Action label="X" href={`https://x.com/intent/post?url=${link}${text && `&text=${text}`}`} tone="bg-black text-white dark:bg-white dark:text-black" onClick={onClose}>
                <Glyph className="size-[18px]" d="M18.901 1.153h3.68l-8.04 9.19L24 22.846h-7.406l-5.8-7.584-6.638 7.584H.474l8.6-9.83L0 1.154h7.594l5.243 6.932ZM17.61 20.644h2.039L6.486 3.24H4.298Z" />
              </Action>}
              {typeof navigator.share !== 'function' && <Action label={t('Email')} href={`mailto:?subject=${text}&body=${link}`} onClick={onClose}><Mail className="size-5" /></Action>}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

/** The share sheet for a post or an article: chats get it as a card when it can be one. */
export function PostShareSheet({ event, path, url, title, onClose }: {
  event: NostrEvent; path: string | undefined; url: string; title?: string; onClose: () => void;
}) {
  const { user } = useCurrentUser();
  const { toast } = useToast();
  const reference = useSocialChatReference(event, path);
  const saved = useBookmarkIds().has(event.id);
  const save = useSetBookmark();
  // Said at once, like the tap itself; only a failure speaks up later.
  const bookmark = user && (event.kind === NOTE || event.kind === POLL) ? {
    saved,
    toggle: () => {
      toast({ title: saved ? t('Bookmark removed') : t('Bookmarked') });
      save.mutate({ id: event.id, save: !saved }, {
        onError: () => toast({ title: saved ? t('Could not remove the bookmark') : t('Could not bookmark'), variant: 'destructive' }),
      });
    },
  } : undefined;
  return <ShareSheet url={url} title={title} reference={reference} bookmark={bookmark} onClose={onClose} />;
}

/** The quiet second line of a row: who this is, in the shortest form that tells them apart. */
function Subline({ target }: { target: Target }) {
  const chat = target.conversation;
  const style = 'truncate text-sm text-muted-foreground';
  if (chat?.isSelf) return null;
  if (chat?.isGroup) return <span className={style}>{tf('{n} members', { n: chat.participants.length + 1 })}</span>;
  return <Handle pubkey={chat ? chat.participants[0] : target.id} className={style} />;
}

function Handle({ pubkey, className }: { pubkey: string; className?: string }) {
  const metadata = useAuthor(pubkey).data?.metadata;
  // Without a name the first line is the short npub already: saying it twice helps nobody.
  if (!metadata?.nip05 && !metadata?.name && !metadata?.display_name) return null;
  return <span className={className} dir="ltr">{metadata?.nip05 ? prettyNip05(metadata.nip05) : shortNpub(pubkey)}</span>;
}

function Glyph({ d, className }: { d: string; className?: string }) {
  return <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className={className}><path d={d} /></svg>;
}

/** A round button with its name under it. With `href` it opens another app. */
function Action({ label, href, tone = 'bg-muted text-foreground', onClick, children }: {
  label: string; href?: string; tone?: string; onClick: () => void; children: ReactNode;
}) {
  const style = 'group flex max-w-20 min-w-0 flex-1 flex-col items-center gap-1.5 rounded-2xl py-1 text-[11px] leading-tight font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring';
  const body = <>
    <span className={cn('flex size-11 items-center justify-center rounded-full transition-transform group-hover:brightness-95 group-active:scale-90 motion-reduce:transition-none', tone)}>{children}</span>
    <span className="line-clamp-2 w-full px-0.5 text-center text-balance">{label}</span>
  </>;
  return href
    ? <a href={href} target="_blank" rel="noopener noreferrer" className={style} onClick={onClick}>{body}</a>
    : <button type="button" className={style} onClick={onClick}>{body}</button>;
}
