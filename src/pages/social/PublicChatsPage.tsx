import type { NostrEvent } from '@nostrify/nostrify';
import { useSeoMeta } from '@unhead/react';
import { EyeOff, Link2, Loader2, MoreHorizontal, Pencil, Plus, Search, Star, StarOff, UserX } from 'lucide-react';
import { type FormEvent, useId, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';

import { HeaderAction } from '@/components/HeaderAction';
import { HeaderBack } from '@/components/HeaderBack';
import { LoginArea } from '@/components/auth/LoginArea';
import { AuthorName } from '@/components/chat/UserAvatar';
import { GroupChatSkeleton } from '@/components/loading/ContentSkeletons';
import { FeedEmpty } from '@/components/social/FeedList';
import { RoomComposer, RoomMessages, RoomPicture, RoomRows, RoomTabs, SectionTitle } from '@/components/social/Room';
import { SocialHeader } from '@/components/social/SocialLayout';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { Textarea } from '@/components/ui/textarea';
import { ToastAction } from '@/components/ui/toast';
import { useBlockedSet } from '@/hooks/useBlockList';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useFollowEnd } from '@/hooks/useFollowEnd';
import {
  useHideInPublicChats, useKeepPublicChat, useMyPublicChats, usePublicChat, usePublicChatDirectory, usePublicChatMessages,
  useSavePublicChat, useSendPublicChatMessage,
} from '@/hooks/usePublicChats';
import { useSocialRelays } from '@/hooks/useSocial';
import { useToast } from '@/hooks/useToast';
import { uniqueRelays } from '@/lib/dm/relays';
import { t, tf } from '@/lib/i18n';
import { parseChatParam, type PublicChat, publicChatRoute } from '@/lib/social/publicChats';

function ChatLine({ chat }: { chat: PublicChat }) {
  return (
    <li className="border-b">
      <Link to={publicChatRoute(chat.id, chat.relays)}
        className="group flex min-w-0 items-center gap-4 px-4 py-3 hover:bg-accent/40 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring sm:px-6">
        <RoomPicture group={chat} />
        <span className="min-w-0 flex-1">
          <span dir="auto" className="block truncate font-semibold group-hover:underline">{chat.name}</span>
          <span className="block truncate text-sm text-muted-foreground">
            {chat.about ? <bdi>{chat.about}</bdi> : <AuthorName pubkey={chat.owner} />}
          </span>
        </span>
      </Link>
    </li>
  );
}

/** Public chat rooms on ordinary relays (NIP-28): yours, and lively ones to find. */
export function PublicChatsPage() {
  const { user } = useCurrentUser();
  const navigate = useNavigate();
  const mine = useMyPublicChats();
  const directory = usePublicChatDirectory();
  const blocked = useBlockedSet();
  const [query, setQuery] = useState('');
  const [creating, setCreating] = useState(false);
  const searchId = useId();
  useSeoMeta({ title: tf('{name} · nostr.buzz', { name: t('Public chats') }) });

  const term = query.trim().toLowerCase();
  const matches = (chat: PublicChat) => !term || chat.name.toLowerCase().includes(term) || !!chat.about?.toLowerCase().includes(term);
  const kept = new Set(mine.ids);
  const yours = mine.chats.filter(matches);
  const found = (directory.data ?? []).filter((chat) => !kept.has(chat.id) && !blocked.has(chat.owner) && matches(chat)).slice(0, 80);

  return (
    <>
      <SocialHeader ownAction>
        <div className="flex h-14 items-center justify-between gap-3 px-4 sm:px-6">
          <h1 className="min-w-0 truncate font-display text-xl font-bold">{t('Public chats')}</h1>
          {user && <HeaderAction icon={Plus} label={t('New chat')} onClick={() => setCreating(true)} />}
        </div>
        <RoomTabs current="/social/chats" />
        <div className="px-4 py-3 sm:px-6">
          <label htmlFor={searchId} className="sr-only">{t('Search')}</label>
          <div className="relative">
            <Search aria-hidden="true" className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input id={searchId} type="search" value={query} onChange={(event) => setQuery(event.target.value)} dir="auto"
              placeholder={t('Search')} className="h-11 rounded-full ps-9" autoComplete="off" />
          </div>
        </div>
      </SocialHeader>

      {user && (mine.isLoading || yours.length > 0) && (
        <section aria-labelledby="chats-yours">
          <SectionTitle id="chats-yours">{t('Yours')}</SectionTitle>
          {mine.isLoading ? <RoomRows count={2} /> : <ul>{yours.map((chat) => <ChatLine key={chat.id} chat={chat} />)}</ul>}
        </section>
      )}
      <section aria-labelledby="chats-discover">
        <SectionTitle id="chats-discover">{t('Discover')}</SectionTitle>
        {directory.isLoading ? <RoomRows /> : found.length
          ? <ul>{found.map((chat) => <ChatLine key={chat.id} chat={chat} />)}</ul>
          : <FeedEmpty>{t('No chats found.')}</FeedEmpty>}
      </section>

      {creating && <ChatDialog onClose={() => setCreating(false)} onSaved={(chat) => navigate(publicChatRoute(chat.id, chat.relays))} />}
    </>
  );
}

/** Makes a room, or renames one (`chat`) for its maker. */
function ChatDialog({ chat, onClose, onSaved }: { chat?: PublicChat; onClose: () => void; onSaved?: (chat: PublicChat) => void }) {
  const save = useSavePublicChat();
  const { toast } = useToast();
  const [name, setName] = useState(chat?.name ?? '');
  const [about, setAbout] = useState(chat?.about ?? '');
  const nameId = useId();
  const aboutId = useId();
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!name.trim() || save.isPending) return;
    save.mutate({ chat, name: name.trim(), about: about.trim() }, {
      onSuccess: (saved) => {
        onClose();
        onSaved?.(saved);
      },
      onError: (error) => toast({ title: t('Could not save'), description: error.message, variant: 'destructive' }),
    });
  };
  return (
    <Dialog open onOpenChange={(open) => !open && !save.isPending && onClose()}>
      <DialogContent className="sm:max-w-md">
        <form onSubmit={submit} className="contents">
          <DialogHeader>
            <DialogTitle>{chat ? t('Edit') : t('New public chat')}</DialogTitle>
            <DialogDescription>{t('Anyone can read and write here.')}</DialogDescription>
          </DialogHeader>
          <DialogBody className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor={nameId}>{t('Name')}</Label>
              <Input id={nameId} value={name} onChange={(event) => setName(event.target.value)} maxLength={80} required dir="auto" />
            </div>
            <div className="space-y-2">
              <Label htmlFor={aboutId}>{t('About')}</Label>
              <Textarea id={aboutId} value={about} onChange={(event) => setAbout(event.target.value)} maxLength={600} rows={3} dir="auto" />
            </div>
          </DialogBody>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={save.isPending}>{t('Cancel')}</Button>
            <Button type="submit" disabled={!name.trim() || save.isPending}>
              {save.isPending && <Loader2 className="motion-safe:animate-spin" />}
              {chat ? t('Save') : t('Create')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** One room: its messages, live, and a box to write in. */
export function PublicChatPage() {
  const param = useParams().id;
  const ref = useMemo(() => parseChatParam(param), [param]);
  const { user } = useCurrentUser();
  const found = usePublicChat(ref?.id, ref?.relays ?? []);
  const chat = found.data ?? undefined;
  const social = useSocialRelays(true);
  // The room's own relays first: that is where others read it.
  const relays = useMemo(() => uniqueRelays([...(chat?.relays ?? []), ...(ref?.relays ?? []), ...social]).slice(0, 8), [chat?.relays, ref?.relays, social]);
  const { messages, isLoading } = usePublicChatMessages(ref?.id, relays);
  const send = useSendPublicChatMessage(chat, relays);
  const kept = useMyPublicChats().ids.includes(ref?.id ?? '');
  const keep = useKeepPublicChat();
  const hide = useHideInPublicChats();
  const { toast } = useToast();
  const blocked = useBlockedSet();
  const [replyTo, setReplyTo] = useState<NostrEvent>();
  const [editing, setEditing] = useState(false);
  const end = useFollowEnd(messages.length);
  useSeoMeta({ title: tf('{name} · nostr.buzz', { name: chat?.name ?? t('Public chats') }) });

  if (!ref || (!chat && !found.isLoading)) {
    return (
      <>
        <SocialHeader ownAction><div className="flex h-14 items-center px-2"><HeaderBack to="/social/chats" label={t('Back')} /></div></SocialHeader>
        <FeedEmpty>{t('Chat not found.')}</FeedEmpty>
      </>
    );
  }

  const failed = (title: string) => (error: Error) => toast({ title, description: error.message, variant: 'destructive' });
  const hideNow = (what: { message: string } | { person: string }) => hide.mutate(what, {
    onSuccess: (event) => toast({
      title: 'message' in what ? t('Message hidden') : t('Person muted'),
      action: <ToastAction altText={t('Undo')} onClick={() => hide.mutate({ undo: event }, { onError: failed(t('Could not save')) })}>{t('Undo')}</ToastAction>,
    }),
    onError: failed(t('Could not save')),
  });
  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(new URL(publicChatRoute(ref.id, relays), 'https://nostr.buzz').href);
      toast({ title: t('Link copied') });
    } catch {
      toast({ title: t("Couldn't copy"), variant: 'destructive' });
    }
  };
  const name = chat?.name ?? t('Public chats');

  return (
    <>
      <SocialHeader ownAction>
        <div className="flex h-16 items-center gap-2 px-2 sm:gap-3 sm:px-4">
          <HeaderBack to="/social/chats" label={t('Back')} />
          {chat ? <RoomPicture group={chat} className="size-10 rounded-xl" /> : <Skeleton className="size-10 rounded-xl" />}
          <div className="min-w-0 flex-1">
            {chat ? <h1 dir="auto" className="truncate font-display text-lg leading-tight font-bold">{chat.name}</h1> : <Skeleton className="h-5 w-32" />}
            {chat && <p className="truncate text-xs text-muted-foreground"><AuthorName pubkey={chat.owner} /></p>}
          </div>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon" className="shrink-0 rounded-full" aria-label={t('More')}><MoreHorizontal /></Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {user && (
                <DropdownMenuItem disabled={keep.isPending} onSelect={() => keep.mutate({ id: ref.id, keep: !kept }, { onError: failed(t('Could not save')) })}>
                  {kept ? <StarOff /> : <Star />} {kept ? t('Remove') : t('Save')}
                </DropdownMenuItem>
              )}
              <DropdownMenuItem onSelect={() => void copyLink()}><Link2 /> {t('Copy link')}</DropdownMenuItem>
              {user && chat?.owner === user.pubkey && <DropdownMenuItem onSelect={() => setEditing(true)}><Pencil /> {t('Edit')}</DropdownMenuItem>}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </SocialHeader>

      {chat?.about && <p dir="auto" className="border-b px-4 py-3 text-sm whitespace-pre-line wrap-anywhere text-muted-foreground sm:px-6">{chat.about}</p>}

      <div className="flex min-h-[calc(100dvh-8.5rem-var(--mobile-nav-offset))] flex-col justify-end py-2"
        role="log" aria-live="polite" aria-label={tf('Messages in {name}', { name })}>
        {isLoading && !messages.length ? <GroupChatSkeleton /> : !messages.some((message) => !blocked.has(message.pubkey)) ? (
          <FeedEmpty>{t('No messages yet. Say hi!')}</FeedEmpty>
        ) : (
          <RoomMessages messages={messages} onReply={user && chat ? setReplyTo : undefined} actions={(message) => user && message.pubkey !== user.pubkey && (
            <>
              <DropdownMenuItem onSelect={() => hideNow({ message: message.id })}><EyeOff /> {t('Hide')}</DropdownMenuItem>
              <DropdownMenuItem onSelect={() => hideNow({ person: message.pubkey })}><UserX /> {t('Mute')}</DropdownMenuItem>
            </>
          )} />
        )}
        {/* Room for the sticky composer, so the newest message is not under it. */}
        <div ref={end} className="scroll-mb-20" />
      </div>

      <div className="over-dock sticky bottom-0 z-10 border-t bg-card/95 px-3 py-2 backdrop-blur sm:px-4">
        {user ? (
          <RoomComposer replyTo={replyTo} onCancelReply={() => setReplyTo(undefined)} onSend={(content) => send.mutateAsync({ content, replyTo })} />
        ) : <div className="flex justify-center py-1"><LoginArea /></div>}
      </div>

      {editing && chat && <ChatDialog chat={chat} onClose={() => setEditing(false)} />}
    </>
  );
}
