import { GroupChatSkeleton as ChatSkeleton } from '@/components/loading/ContentSkeletons';
import type { NostrEvent } from '@nostrify/nostrify';
import { useSeoMeta } from '@unhead/react';
import { ArrowLeft, Link2, Loader2, Lock, LogOut, MessagesSquare, MoreHorizontal, Plus, Search, SendHorizontal } from 'lucide-react';
import { type FormEvent, type KeyboardEvent, useEffect, useId, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';

import { pageViewport } from '@/lib/keptPages';
import { RelativeTime } from '@/components/RelativeTime';
import { LoginArea } from '@/components/auth/LoginArea';
import { MessageText } from '@/components/chat/MessageText';
import { AuthorName, UserAvatar } from '@/components/chat/UserAvatar';
import { BlobImage } from '@/components/media/BlobMedia';
import { FeedEmpty } from '@/components/social/FeedList';
import { SocialHeader } from '@/components/social/SocialLayout';
import { HeaderAction } from '@/components/HeaderAction';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { useBlockedSet } from '@/hooks/useBlockList';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import {
  useCreateRelayGroup, useJoinRelayGroup, useMyRelayGroups, useRelayGroup, useRelayGroupChat, useRelayGroupDirectory,
  useSendGroupMessage,
} from '@/hooks/useRelayGroups';
import { useToast } from '@/hooks/useToast';
import { locale, t, tf } from '@/lib/i18n';
import {
  GROUP_RELAYS, type GroupRef, groupKey, groupRelay, groupRoute, isGroupId, type RelayGroup, relayHost,
} from '@/lib/social/relayGroups';
import { cn } from '@/lib/utils';

const number = () => new Intl.NumberFormat(locale());

function GroupGlyph({ className }: { className?: string }) {
  return (
    <span aria-hidden="true" className={cn('grid shrink-0 place-items-center rounded-2xl bg-primary/15 text-amber-800 dark:text-amber-300', className)}>
      <MessagesSquare className="size-1/2 max-h-8 max-w-8" />
    </span>
  );
}

function GroupPicture({ group, className }: { group?: Pick<RelayGroup, 'picture'>; className?: string }) {
  return group?.picture ? (
    <BlobImage src={group.picture} variant="avatar" className={cn('size-12 shrink-0 rounded-2xl bg-muted', className)} imgClassName="size-full object-cover"
      fallback={<GroupGlyph className="size-full" />} />
  ) : <GroupGlyph className={cn('size-12', className)} />;
}

function GroupLine({ group, known }: { group: GroupRef; known?: RelayGroup }) {
  const details = useRelayGroup(known ? undefined : group);
  const shown = known ?? details.data?.group;
  return (
    <li className="border-b">
      <Link to={groupRoute(group)}
        className="group flex min-w-0 items-center gap-4 px-4 py-3 hover:bg-accent/40 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring sm:px-6">
        <GroupPicture group={shown} />
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-1.5">
            <span dir="auto" className="truncate font-semibold group-hover:underline">{shown?.name ?? group.name ?? group.id}</span>
            {(shown?.isPrivate || shown?.closed) && <Lock aria-label={t('Members only')} className="size-3.5 shrink-0 text-muted-foreground" />}
          </span>
          <span className="block truncate text-sm text-muted-foreground">
            {shown?.about ? <bdi>{shown.about}</bdi> : relayHost(group.relay)}
          </span>
        </span>
      </Link>
    </li>
  );
}

function Rows({ count = 3 }: { count?: number }) {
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

function SectionTitle({ id, children }: { id: string; children: string }) {
  return <h2 id={id} className="px-4 pt-5 pb-2 text-sm font-semibold text-muted-foreground sm:px-6">{children}</h2>;
}

/** Group chats hosted on relays (NIP-29): yours, and others to find on a relay. */
export function GroupsPage() {
  const { user } = useCurrentUser();
  const navigate = useNavigate();
  const mine = useMyRelayGroups();
  const [relay, setRelay] = useState(GROUP_RELAYS[0]);
  const [other, setOther] = useState('');
  const directory = useRelayGroupDirectory(relay);
  const [creating, setCreating] = useState(false);
  const [query, setQuery] = useState('');
  const searchId = useId();
  const otherId = useId();
  useSeoMeta({ title: t('Groups · nostr.buzz'), description: t('Group chats hosted on relays.') });

  const term = query.trim().toLowerCase();
  const matches = (name: string, about?: string) => !term || name.toLowerCase().includes(term) || !!about?.toLowerCase().includes(term);
  const kept = new Set(mine.groups.map(groupKey));
  const yours = mine.groups.filter((group) => matches(group.name ?? group.id));
  const found = (directory.data ?? []).filter((group) => !kept.has(groupKey(group)) && matches(group.name, group.about)).slice(0, 80);
  const relays = GROUP_RELAYS.includes(relay) ? GROUP_RELAYS : [...GROUP_RELAYS, relay];

  const openOther = (event: FormEvent) => {
    event.preventDefault();
    const next = groupRelay(other.trim());
    if (next) {
      setRelay(next);
      setOther('');
    }
  };

  return (
    <>
      <SocialHeader ownAction>
        <div className="flex h-14 items-center justify-between gap-3 px-4 sm:px-6">
          <h1 className="min-w-0 truncate font-display text-xl font-bold">{t('Groups')}</h1>
          {user && <HeaderAction icon={Plus} label={t('New group')} onClick={() => setCreating(true)} />}
        </div>
        <div className="px-4 pb-3 sm:px-6">
          <label htmlFor={searchId} className="sr-only">{t('Search groups')}</label>
          <div className="relative">
            <Search aria-hidden="true" className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input id={searchId} type="search" value={query} onChange={(event) => setQuery(event.target.value)} dir="auto"
              placeholder={t('Search groups')} className="h-11 rounded-full ps-9" autoComplete="off" />
          </div>
        </div>
      </SocialHeader>

      {user && (mine.isLoading || yours.length > 0) && (
        <section aria-labelledby="groups-yours">
          <SectionTitle id="groups-yours">{t('Yours')}</SectionTitle>
          {mine.isLoading ? <Rows count={2} /> : <ul>{yours.map((group) => <GroupLine key={groupKey(group)} group={group} />)}</ul>}
        </section>
      )}

      <section aria-labelledby="groups-discover">
        <SectionTitle id="groups-discover">{t('Discover')}</SectionTitle>
        <div className="flex flex-wrap items-center gap-2 px-4 pb-3 sm:px-6">
          {relays.map((item) => (
            <Button key={item} size="sm" variant={item === relay ? 'default' : 'outline'} aria-pressed={item === relay}
              className="rounded-full" onClick={() => setRelay(item)}>
              {relayHost(item)}
            </Button>
          ))}
          <form onSubmit={openOther} className="flex min-w-48 flex-1 items-center gap-2">
            <label htmlFor={otherId} className="sr-only">{t('Another relay')}</label>
            <Input id={otherId} value={other} onChange={(event) => setOther(event.target.value)} placeholder={t('Another relay')}
              className="h-9 rounded-full" dir="ltr" autoCapitalize="off" autoComplete="off" spellCheck={false} />
            <Button type="submit" size="sm" variant="outline" className="rounded-full" disabled={!groupRelay(other.trim())}>{t('Open')}</Button>
          </form>
        </div>
        {directory.isLoading ? <Rows /> : directory.isError ? (
          <FeedEmpty>{t("Couldn't reach the relay.")}</FeedEmpty>
        ) : found.length ? (
          <ul>{found.map((group) => <GroupLine key={groupKey(group)} group={group} known={group} />)}</ul>
        ) : (
          <FeedEmpty>{term ? t('No groups match.') : t('No open groups on this relay.')}</FeedEmpty>
        )}
      </section>
      {!user && <FeedEmpty><p className="mb-4">{t('Join to chat in groups.')}</p><LoginArea /></FeedEmpty>}

      {creating && <NewGroupDialog onClose={() => setCreating(false)} onCreated={(group) => navigate(groupRoute(group))} />}
    </>
  );
}

function NewGroupDialog({ onClose, onCreated }: { onClose: () => void; onCreated: (group: GroupRef) => void }) {
  const create = useCreateRelayGroup();
  const { toast } = useToast();
  const [name, setName] = useState('');
  const [about, setAbout] = useState('');
  const [relay, setRelay] = useState(GROUP_RELAYS[0]);
  const [open, setOpen] = useState(true);
  const nameId = useId();
  const aboutId = useId();
  const openId = useId();

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!name.trim() || create.isPending) return;
    create.mutate({ relay, name: name.trim(), about: about.trim(), open }, {
      onSuccess: (group) => {
        onClose();
        onCreated(group);
      },
      onError: (error) => toast({ title: t("Couldn't make the group"), description: error.message, variant: 'destructive' }),
    });
  };

  return (
    <Dialog open onOpenChange={(next) => !next && !create.isPending && onClose()}>
      <DialogContent className="sm:max-w-md">
        <form onSubmit={submit} className="contents">
          <DialogHeader>
            <DialogTitle>{t('New group')}</DialogTitle>
            <DialogDescription>{t('A group chat on a relay. Works in other Nostr apps too.')}</DialogDescription>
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
            <div className="space-y-2">
              <Label>{t('Relay')}</Label>
              <Select value={relay} onValueChange={setRelay}>
                <SelectTrigger className="w-full" aria-label={t('Relay')}><SelectValue /></SelectTrigger>
                <SelectContent>
                  {GROUP_RELAYS.map((item) => <SelectItem key={item} value={item}>{relayHost(item)}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div className="flex items-center justify-between gap-4">
              <Label htmlFor={openId} className="flex-1">
                <span className="block">{t('Anyone can join')}</span>
                <span className="block text-sm font-normal text-muted-foreground">{t('Off: only with an invite')}</span>
              </Label>
              <Switch id={openId} checked={open} onCheckedChange={setOpen} />
            </div>
          </DialogBody>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={create.isPending}>{t('Cancel')}</Button>
            <Button type="submit" disabled={!name.trim() || create.isPending}>
              {create.isPending && <Loader2 className="motion-safe:animate-spin" />}
              {t('Create')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/* ------------------------------------ chat ----------------------------------- */

/** One group's chat: its messages, live, and a box to write in once you're in. */
export function GroupPage() {
  const params = useParams();
  const [search] = useSearchParams();
  const invite = search.get('invite') ?? undefined;
  const relay = groupRelay(params.relay);
  const id = params.id;
  const ref = useMemo<GroupRef | undefined>(() => relay && isGroupId(id) ? { relay, id } : undefined, [relay, id]);
  const { user } = useCurrentUser();
  const details = useRelayGroup(ref);
  // Shown as loading for its first try only: a relay that doesn't answer shows the group's id.
  const loading = details.isLoading && details.failureCount === 0;
  const member = !!details.data?.member;
  const chat = useRelayGroupChat(ref, member);
  const group = details.data?.group;
  const join = useJoinRelayGroup(ref);
  const { toast } = useToast();
  const blocked = useBlockedSet();
  useSeoMeta({ title: group ? tf('{name} · nostr.buzz', { name: group.name }) : t('Groups · nostr.buzz') });

  const end = useRef<HTMLDivElement>(null);
  const first = useRef(true);
  const count = chat.messages.length;
  useEffect(() => {
    if (!count) return;
    const pane = pageViewport() ?? document.documentElement;
    const nearEnd = pane.clientHeight + pane.scrollTop >= pane.scrollHeight - 240;
    if (first.current || nearEnd) end.current?.scrollIntoView({ block: 'end' });
    first.current = false;
  }, [count]);

  if (!ref) return <FeedEmpty>{t('Group not found.')}</FeedEmpty>;

  const name = group?.name ?? id ?? '';
  const people = details.data?.members.length ?? 0;
  const toggle = (joining: boolean) => join.mutate({ join: joining, code: invite, name: group?.name }, {
    onSuccess: () => toast({ title: joining ? (group?.closed && !invite ? t('Asked to join') : t('Joined')) : t('Left the group') }),
    onError: (error) => toast({ title: joining ? t('Could not join') : t('Could not leave'), description: error.message, variant: 'destructive' }),
  });
  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(new URL(groupRoute(ref), 'https://nostr.buzz').href);
      toast({ title: t('Link copied') });
    } catch {
      toast({ title: t("Couldn't copy"), variant: 'destructive' });
    }
  };
  const canWrite = !!user && (member || (!!group && !group.restricted && !group.closed));
  const canJoin = !!user && !loading && !member;
  const joinContent = <>
    {join.isPending ? <Loader2 className="motion-safe:animate-spin" /> : <Plus />}
    {group?.closed && !invite ? t('Ask to join') : t('Join')}
  </>;

  return (
    <>
      {/* The group has its own place to write: a New post button here would post outside it. */}
      <SocialHeader ownAction>
        <div className="flex h-16 items-center gap-2 px-2 sm:gap-3 sm:px-4">
          <Button asChild variant="ghost" size="icon" className="shrink-0 rounded-full">
            <Link to="/social/groups" aria-label={t('Back to groups')}><ArrowLeft /></Link>
          </Button>
          {loading ? <Skeleton className="size-10 rounded-2xl" /> : <GroupPicture group={group} className="size-10 rounded-xl" />}
          <div className="min-w-0 flex-1">
            {loading ? <Skeleton className="h-5 w-32" /> : (
              <h1 dir="auto" className="truncate font-display text-lg leading-tight font-bold">{name}</h1>
            )}
            <p className="truncate text-xs text-muted-foreground">
              {relayHost(ref.relay)}
              {people > 0 && <> · {people === 1 ? t('1 member') : tf('{n} members', { n: number().format(people) })}</>}
            </p>
          </div>
          {canJoin && (
            <Button size="sm" className="shrink-0 rounded-full max-sm:hidden" disabled={join.isPending} onClick={() => toggle(true)}>{joinContent}</Button>
          )}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon" className="shrink-0 rounded-full" aria-label={t('More')}><MoreHorizontal /></Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onSelect={() => void copyLink()}><Link2 /> {t('Copy link')}</DropdownMenuItem>
              {user && member && <DropdownMenuItem onSelect={() => toggle(false)} className="text-destructive"><LogOut /> {t('Leave group')}</DropdownMenuItem>}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
        {/* On a phone the bar keeps its room for the name: Join gets a full row below it. */}
        {canJoin && (
          <div className="px-4 pb-3 sm:hidden">
            <Button className="h-11 w-full rounded-full text-base" disabled={join.isPending} onClick={() => toggle(true)}>{joinContent}</Button>
          </div>
        )}
      </SocialHeader>

      {group?.about && <p dir="auto" className="border-b px-4 py-3 text-sm whitespace-pre-line text-muted-foreground sm:px-6">{group.about}</p>}

      {/* Fills the screen so the box to write in sits at its foot; few messages sit just above it. */}
      <div className="flex min-h-[calc(100dvh-8.5rem-var(--mobile-nav-offset))] flex-col justify-end py-2"
        role="log" aria-live="polite" aria-label={tf('Messages in {name}', { name })}>
        {chat.loading ? <ChatSkeleton /> : chat.unreachable && !count ? (
          <FeedEmpty>{t("Couldn't reach the relay.")}</FeedEmpty>
        ) : chat.closed && !count ? (
          <FeedEmpty>{member ? chat.closed : t('Members only. Join to read.')}</FeedEmpty>
        ) : !count ? (
          <FeedEmpty>{t('No messages yet. Say hi!')}</FeedEmpty>
        ) : (
          <ol>
            {chat.messages.map((message, index) => blocked.has(message.pubkey) ? null : (
              <GroupMessage key={message.id} message={message} grouped={continues(chat.messages[index - 1], message)} />
            ))}
          </ol>
        )}
        {/* Room for the sticky composer, so the newest message is not under it. */}
        <div ref={end} className="scroll-mb-20" />
      </div>

      <div className="sticky bottom-0 z-10 border-t bg-card/95 px-3 py-2 backdrop-blur sm:px-4">
        {!user ? (
          <div className="flex justify-center py-1"><LoginArea /></div>
        ) : canWrite ? (
          <GroupComposer group={ref} messages={chat.messages} />
        ) : (
          <p className="py-2 text-center text-sm text-muted-foreground">
            {loading ? t('Loading') : group?.closed && !invite ? t('Only members write here. Ask to join.') : t('Only members write here.')}
          </p>
        )}
      </div>
    </>
  );
}

const continues = (before: NostrEvent | undefined, message: NostrEvent) =>
  !!before && before.pubkey === message.pubkey && message.created_at - before.created_at < 5 * 60;

function GroupMessage({ message, grouped }: { message: NostrEvent; grouped: boolean }) {
  return (
    <li className={cn('flex gap-3 px-4 sm:px-6', grouped ? 'pt-0.5' : 'pt-3')}>
      {grouped ? <span className="w-9 shrink-0" /> : <UserAvatar pubkey={message.pubkey} className="size-9 shrink-0" />}
      <div className="min-w-0 flex-1">
        {!grouped && (
          <p className="flex items-baseline gap-2 text-sm">
            <AuthorName pubkey={message.pubkey} className="truncate font-semibold" />
            <RelativeTime seconds={message.created_at} short className="shrink-0 text-xs text-muted-foreground" />
          </p>
        )}
        <MessageText content={message.content} emojiTags={message.tags} className="text-[0.95rem] wrap-anywhere" />
      </div>
    </li>
  );
}

function GroupComposer({ group, messages }: { group: GroupRef; messages: NostrEvent[] }) {
  const send = useSendGroupMessage(group);
  const { toast } = useToast();
  const [text, setText] = useState('');
  const box = useRef<HTMLTextAreaElement>(null);

  const submit = (event?: FormEvent) => {
    event?.preventDefault();
    const content = text.trim();
    if (!content || send.isPending) return;
    send.mutate({ content, recent: messages }, {
      onSuccess: () => {
        setText('');
        box.current?.focus();
      },
      onError: (error) => toast({ title: t("Couldn't send"), description: error.message, variant: 'destructive' }),
    });
  };
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing && window.matchMedia('(pointer: fine)').matches) {
      event.preventDefault();
      submit();
    }
  };

  return (
    <form onSubmit={submit} className="flex items-end gap-2">
      <Textarea ref={box} value={text} onChange={(event) => setText(event.target.value)} onKeyDown={onKeyDown} rows={1} dir="auto"
        placeholder={t('Message')} aria-label={t('Message')} maxLength={8000}
        className="max-h-40 min-h-11 resize-none rounded-3xl py-2.5 field-sizing-content" />
      <Button type="submit" size="icon" className="size-11 shrink-0 rounded-full" disabled={!text.trim() || send.isPending} aria-label={t('Send')}>
        {send.isPending ? <Loader2 className="motion-safe:animate-spin" /> : <SendHorizontal />}
      </Button>
    </form>
  );
}
