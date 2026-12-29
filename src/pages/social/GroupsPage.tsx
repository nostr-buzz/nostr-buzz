import { ProfileLink } from '@/components/ProfileLink';
import { GroupChatSkeleton as ChatSkeleton } from '@/components/loading/ContentSkeletons';
import { HeaderBack } from '@/components/HeaderBack';
import type { NostrEvent } from '@nostrify/nostrify';
import { useSeoMeta } from '@unhead/react';
import { Link2, Loader2, Lock, LogOut, MoreHorizontal, Pencil, Plus, Search, Trash2, UserMinus, UserPlus, Users } from 'lucide-react';
import { type FormEvent, useId, useMemo, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';

import { LoginArea } from '@/components/auth/LoginArea';
import { NewChatDialog } from '@/components/chat/NewChatDialog';
import { AuthorName, UserAvatar } from '@/components/chat/UserAvatar';
import { FeedEmpty } from '@/components/social/FeedList';
import { RoomComposer, RoomMessages, RoomPicture, RoomRows, RoomTabs, SectionTitle } from '@/components/social/Room';
import { SocialHeader } from '@/components/social/SocialLayout';
import { HeaderAction } from '@/components/HeaderAction';
import { AlertDialog, AlertDialogAction, AlertDialogBody, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Combobox } from '@/components/ui/combobox';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useFollowEnd } from '@/hooks/useFollowEnd';
import {
  type GroupDetails, useCreateRelayGroup, useJoinRelayGroup, useManageRelayGroup, useMyRelayGroups, useRelayGroup, useRelayGroupChat, useRelayGroupDirectory,
  useSendGroupMessage,
} from '@/hooks/useRelayGroups';
import { useToast } from '@/hooks/useToast';
import { locale, t, tf } from '@/lib/i18n';
import {
  GROUP_RELAYS, type GroupRef, groupKey, groupRelay, groupRoute, isGroupId, newGroupId, type RelayGroup, relayHost,
} from '@/lib/social/relayGroups';

const number = () => new Intl.NumberFormat(locale());

function GroupLine({ group, known }: { group: GroupRef; known?: RelayGroup }) {
  const details = useRelayGroup(known ? undefined : group);
  const shown = known ?? details.data?.group;
  return (
    <li className="border-b">
      <Link to={groupRoute(group)}
        className="group flex min-w-0 items-center gap-4 px-4 py-3 hover:bg-accent/40 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring sm:px-6">
        <RoomPicture group={shown} />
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
        <RoomTabs current="/social/groups" />
        <div className="px-4 py-3 sm:px-6">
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
          {mine.isLoading ? <RoomRows count={2} /> : <ul>{yours.map((group) => <GroupLine key={groupKey(group)} group={group} />)}</ul>}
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
        {directory.isLoading ? <RoomRows /> : directory.isError ? (
          <FeedEmpty>{t("Couldn't reach the relay.")}</FeedEmpty>
        ) : found.length ? (
          <ul>{found.map((group) => <GroupLine key={groupKey(group)} group={group} known={group} />)}</ul>
        ) : (
          <FeedEmpty>{term ? t('No groups match.') : t('No open groups on this relay.')}</FeedEmpty>
        )}
      </section>
      {!user && <FeedEmpty><p className="mb-4">{t('Join to chat in groups.')}</p><LoginArea /></FeedEmpty>}

      {creating && <GroupDialog onClose={() => setCreating(false)} onSaved={(group) => navigate(groupRoute(group))} />}
    </>
  );
}

/** Makes a group, or changes one (`group`) for its admins. */
function GroupDialog({ group, onClose, onSaved }: { group?: RelayGroup; onClose: () => void; onSaved?: (group: GroupRef) => void }) {
  const create = useCreateRelayGroup();
  const manage = useManageRelayGroup(group);
  const { toast } = useToast();
  const [name, setName] = useState(group?.name ?? '');
  const [about, setAbout] = useState(group?.about ?? '');
  const [relay, setRelay] = useState(GROUP_RELAYS[0]);
  const [open, setOpen] = useState(!group?.closed);
  const nameId = useId();
  const aboutId = useId();
  const openId = useId();
  const pending = create.isPending || manage.isPending;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!name.trim() || pending) return;
    const details = { name: name.trim(), about: about.trim(), open };
    try {
      if (group) await manage.mutateAsync({ type: 'edit', group, ...details });
      const saved = group ?? await create.mutateAsync({ relay, ...details });
      onClose();
      onSaved?.(saved);
    } catch (error) {
      toast({ title: group ? t('Could not save') : t("Couldn't make the group"), description: error instanceof Error ? error.message : undefined, variant: 'destructive' });
    }
  };

  return (
    <Dialog open onOpenChange={(next) => !next && !pending && onClose()}>
      <DialogContent className="sm:max-w-md">
        <form onSubmit={(event) => void submit(event)} className="contents">
          <DialogHeader>
            <DialogTitle>{group ? t('Edit group') : t('New group')}</DialogTitle>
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
            {!group && (
              <div className="space-y-2">
                <Label>{t('Relay')}</Label>
                <Combobox size="sm" aria-label={t('Relay')} value={relay}
                  options={GROUP_RELAYS.map((item) => ({ value: item, label: relayHost(item) }))} onValueChange={setRelay} />
              </div>
            )}
            <div className="flex items-center justify-between gap-4">
              <Label htmlFor={openId} className="flex-1">
                <span className="block">{t('Anyone can join')}</span>
                <span className="block text-sm font-normal text-muted-foreground">{t('Off: only with an invite')}</span>
              </Label>
              <Switch id={openId} checked={open} onCheckedChange={setOpen} />
            </div>
          </DialogBody>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={pending}>{t('Cancel')}</Button>
            <Button type="submit" disabled={!name.trim() || pending}>
              {pending && <Loader2 className="motion-safe:animate-spin" />}
              {group ? t('Save') : t('Create')}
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
  useSeoMeta({ title: group ? tf('{name} · nostr.buzz', { name: group.name }) : t('Groups · nostr.buzz') });

  const navigate = useNavigate();
  const manage = useManageRelayGroup(ref);
  const send = useSendGroupMessage(ref);
  const [replyTo, setReplyTo] = useState<NostrEvent>();
  const [dialog, setDialog] = useState<'edit' | 'members' | 'delete'>();
  const count = chat.messages.length;
  const end = useFollowEnd(count);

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
  const admin = !!user && !!details.data?.admins.includes(user.pubkey);
  const failed = (title: string) => (error: unknown) =>
    toast({ title, description: error instanceof Error ? error.message : undefined, variant: 'destructive' });
  const copyInvite = async () => {
    const code = newGroupId();
    try {
      await manage.mutateAsync({ type: 'invite', code });
    } catch (error) {
      failed(t('Could not make an invite'))(error);
      return;
    }
    try {
      await navigator.clipboard.writeText(new URL(groupRoute(ref, code), 'https://nostr.buzz').href);
      toast({ title: t('Invite link copied') });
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
          <HeaderBack to="/social/groups" label={t('Back to groups')} />
          {loading ? <Skeleton className="size-10 rounded-2xl" /> : <RoomPicture group={group} className="size-10 rounded-xl" />}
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
              {admin && <DropdownMenuItem onSelect={() => void copyInvite()}><UserPlus /> {t('Copy invite link')}</DropdownMenuItem>}
              {!!details.data && <DropdownMenuItem onSelect={() => setDialog('members')}><Users /> {t('Members')}</DropdownMenuItem>}
              {admin && group && <DropdownMenuItem onSelect={() => setDialog('edit')}><Pencil /> {t('Edit group')}</DropdownMenuItem>}
              {user && (member || admin) && <DropdownMenuSeparator />}
              {user && member && <DropdownMenuItem variant="destructive" onSelect={() => toggle(false)}><LogOut /> {t('Leave group')}</DropdownMenuItem>}
              {admin && <DropdownMenuItem variant="destructive" onSelect={() => setDialog('delete')}><Trash2 /> {t('Delete group')}</DropdownMenuItem>}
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
          <RoomMessages messages={chat.messages} onReply={canWrite ? setReplyTo : undefined} actions={(message) => user && (
            <>
              {(admin || message.pubkey === user.pubkey) && (
                <DropdownMenuItem variant="destructive" onSelect={() => manage.mutate({ type: 'message', message }, { onError: failed(t('Could not delete')) })}>
                  <Trash2 /> {t('Delete')}
                </DropdownMenuItem>
              )}
              {admin && message.pubkey !== user.pubkey && (
                <DropdownMenuItem variant="destructive" onSelect={() => manage.mutate({ type: 'person', pubkey: message.pubkey, add: false }, { onError: failed(t('Could not remove')) })}>
                  <UserMinus /> {t('Remove from group')}
                </DropdownMenuItem>
              )}
            </>
          )} />
        )}
        {/* Room for the sticky composer, so the newest message is not under it. */}
        <div ref={end} className="scroll-mb-20" />
      </div>

      <div className="over-dock sticky bottom-0 z-10 border-t bg-card/95 px-3 py-2 backdrop-blur sm:px-4">
        {!user ? (
          <div className="flex justify-center py-1"><LoginArea /></div>
        ) : canWrite ? (
          <RoomComposer replyTo={replyTo} onCancelReply={() => setReplyTo(undefined)}
            onSend={(content) => send.mutateAsync({ content, recent: chat.messages, replyTo })} />
        ) : (
          <p className="py-2 text-center text-sm text-muted-foreground">
            {loading ? t('Loading') : group?.closed && !invite ? t('Only members write here. Ask to join.') : t('Only members write here.')}
          </p>
        )}
      </div>

      {dialog === 'edit' && group && <GroupDialog group={group} onClose={() => setDialog(undefined)} />}
      {dialog === 'members' && details.data && <MembersDialog group={ref} details={details.data} admin={admin} onClose={() => setDialog(undefined)} />}
      {dialog === 'delete' && (
        <AlertDialog open onOpenChange={(next) => !next && !manage.isPending && setDialog(undefined)}>
          <AlertDialogContent>
            <AlertDialogHeader><AlertDialogTitle>{t('Delete this group?')}</AlertDialogTitle></AlertDialogHeader>
            <AlertDialogBody><AlertDialogDescription>{t('It ends for everyone. This can\'t be undone.')}</AlertDialogDescription></AlertDialogBody>
            <AlertDialogFooter>
              <AlertDialogCancel disabled={manage.isPending}>{t('Cancel')}</AlertDialogCancel>
              <AlertDialogAction disabled={manage.isPending} className="bg-destructive text-white hover:bg-destructive/90" onClick={(event) => {
                event.preventDefault();
                manage.mutate({ type: 'delete' }, { onSuccess: () => navigate('/social/groups', { replace: true }), onError: failed(t('Could not delete')) });
              }}>
                {t('Delete group')}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      )}
    </>
  );
}

function MembersDialog({ group, details, admin, onClose }: { group: GroupRef; details: GroupDetails; admin: boolean; onClose: () => void }) {
  const manage = useManageRelayGroup(group);
  const { toast } = useToast();
  const [adding, setAdding] = useState(false);
  const people = [...new Set([...details.admins, ...details.members])];
  if (adding) {
    return (
      <NewChatDialog open onOpenChange={(open) => !open && setAdding(false)} pick={{
        title: t('Add people'), confirmLabel: t('Add'), exclude: people,
        onConfirm: async (pubkeys) => {
          for (const pubkey of pubkeys) await manage.mutateAsync({ type: 'person', pubkey, add: true });
        },
      }} />
    );
  }
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t('Members')}</DialogTitle>
          <DialogDescription className="sr-only">{t('Members')}</DialogDescription>
        </DialogHeader>
        <DialogBody>
          {admin && <Button variant="outline" className="mb-3 w-full rounded-full" onClick={() => setAdding(true)}><UserPlus /> {t('Add people')}</Button>}
          {people.length ? (
            <ul>
              {people.slice(0, 500).map((pubkey) => (
                <li key={pubkey} className="flex min-h-14 items-center gap-3">
                  <UserAvatar pubkey={pubkey} className="size-9 shrink-0" />
                  <ProfileLink pubkey={pubkey} className="min-w-0 flex-1 truncate font-medium hover:underline"><AuthorName pubkey={pubkey} /></ProfileLink>
                  {details.admins.includes(pubkey) ? <span className="shrink-0 text-sm text-muted-foreground">{t('admin')}</span> : admin && (
                    <Button variant="ghost" size="icon" className="shrink-0 rounded-full" aria-label={t('Remove from group')} disabled={manage.isPending}
                      onClick={() => manage.mutate({ type: 'person', pubkey, add: false }, {
                        onError: (error) => toast({ title: t('Could not remove'), description: error.message, variant: 'destructive' }),
                      })}>
                      <UserMinus />
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          ) : <p className="py-6 text-center text-sm text-muted-foreground">{t('This relay keeps the members to itself.')}</p>}
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}
