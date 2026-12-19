import { useSeoMeta } from '@unhead/react';
import { ArrowLeft, ChevronRight, Link2, Loader2, MoreHorizontal, Pencil, Plus, Trash2, UserPlus, Users } from 'lucide-react';
import { nip19 } from 'nostr-tools';
import { useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';

import { LoginArea } from '@/components/auth/LoginArea';
import { AuthorName, UserAvatar } from '@/components/chat/UserAvatar';
import { ProfileSearchLink } from '@/components/social/Discovery';
import { FeedEmpty, FeedList, RetryButton } from '@/components/social/FeedList';
import { FollowButton } from '@/components/social/FollowButton';
import { FollowAllButton, PackHero } from '@/components/social/FollowPacks';
import { AddPeopleDialog, ListEditorDialog } from '@/components/social/Lists';
import { SocialHeader } from '@/components/social/SocialLayout';
import {
  AlertDialog, AlertDialogAction, AlertDialogBody, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { HeaderAction } from '@/components/HeaderAction';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Skeleton } from '@/components/ui/skeleton';
import { useIsBlocked } from '@/hooks/useBlockList';
import { useContactProfiles } from '@/hooks/useContactProfiles';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useDeletePeopleList, usePeopleLists, useToggleListMember } from '@/hooks/useLists';
import { useAuthorsFeed } from '@/hooks/useSocial';
import { useToast } from '@/hooks/useToast';
import { t, tf } from '@/lib/i18n';
import { isPack, listRoute, PEOPLE_LIST, type PeopleList, peopleCount } from '@/lib/social/lists';
import { cn } from '@/lib/utils';

/** Members a list's feed asks relays for, at most. */
const FEED_AUTHORS = 500;
const MEMBERS_PAGE = 40;

function Rows() {
  return (
    <div role="group" aria-busy="true" aria-label={t('Loading lists')} className="motion-reduce:[&_*]:animate-none">
      {[0, 1, 2].map(index => (
        <div key={index} aria-hidden="true" className="flex items-center gap-4 border-b px-4 py-4 sm:px-6">
          <Skeleton className="size-12 rounded-2xl" />
          <div className="flex-1 space-y-2"><Skeleton className="h-4 w-1/3" /><Skeleton className="h-3 w-1/4" /></div>
        </div>
      ))}
    </div>
  );
}

/** A few members' faces in one tile. */
function Faces({ members }: { members: string[] }) {
  const shown = members.slice(-4).reverse();
  if (!shown.length) {
    return (
      <span aria-hidden="true" className="grid size-12 shrink-0 place-items-center rounded-2xl bg-primary/15 text-amber-800 dark:text-amber-300">
        <Users className="size-5" />
      </span>
    );
  }
  if (shown.length === 1) return <UserAvatar pubkey={shown[0]} className="size-12 shrink-0" />;
  return (
    <span aria-hidden="true" className="grid size-12 shrink-0 grid-cols-2 gap-0.5 overflow-hidden rounded-2xl bg-muted p-0.5">
      {shown.map(pubkey => <UserAvatar key={pubkey} pubkey={pubkey} className="size-full" />)}
    </span>
  );
}

/** Your people lists. */
export function ListsPage() {
  const { user } = useCurrentUser();
  const navigate = useNavigate();
  const { lists, isLoading } = usePeopleLists(user?.pubkey);
  const [creating, setCreating] = useState(false);
  useSeoMeta({ title: t('Lists · nostr.buzz'), description: t('Group people into lists and read just their posts.') });

  return (
    <>
      <SocialHeader ownAction>
        <div className="flex h-14 items-center justify-between gap-3 px-4 sm:px-6">
          <h1 className="min-w-0 truncate font-display text-xl font-bold">{t('Lists')}</h1>
          {user && <HeaderAction icon={Plus} label={t('New list')} onClick={() => setCreating(true)} />}
        </div>
      </SocialHeader>
      {!user ? (
        <FeedEmpty><p className="mb-4">{t('Join to make lists.')}</p><LoginArea /></FeedEmpty>
      ) : isLoading ? <Rows /> : !lists.length ? (
        <FeedEmpty>
          <p className="mb-4">{t('Group people into lists and read just their posts.')}</p>
          <Button className="rounded-full" onClick={() => setCreating(true)}><Plus aria-hidden="true" /> {t('New list')}</Button>
        </FeedEmpty>
      ) : (
        <ul>
          {lists.map(list => (
            <li key={list.d} className="border-b">
              <Link to={listRoute(user.pubkey, list.d)}
                className="group flex items-center gap-4 px-4 py-4 hover:bg-accent/40 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring sm:px-6">
                <Faces members={list.members} />
                <span className="min-w-0 flex-1">
                  <span dir="auto" className="block truncate font-semibold group-hover:underline">{list.title}</span>
                  <span className="block truncate text-sm text-muted-foreground">
                    {peopleCount(list.members.length)}
                    {list.description && <> · <bdi>{list.description}</bdi></>}
                  </span>
                </span>
                <ChevronRight aria-hidden="true" className="size-5 shrink-0 text-muted-foreground" />
              </Link>
            </li>
          ))}
        </ul>
      )}
      {creating && user && (
        <ListEditorDialog onClose={() => setCreating(false)} onSaved={list => navigate(listRoute(user.pubkey, list.d))} />
      )}
    </>
  );
}

function AddButton({ onClick }: { onClick: () => void }) {
  return <Button className="rounded-full" onClick={onClick}><UserPlus aria-hidden="true" /> {t('Add people')}</Button>;
}

function ListFeed({ list, mine, onAdd }: { list: PeopleList; mine: boolean; onAdd: () => void }) {
  const authors = useMemo(() => list.members.slice(-FEED_AUTHORS), [list.members]);
  const feed = useAuthorsFeed(authors);
  if (!list.members.length) {
    return (
      <FeedEmpty>
        <p className={cn(mine && 'mb-4')}>{t('Add people to see their posts here.')}</p>
        {mine && <AddButton onClick={onAdd} />}
      </FeedEmpty>
    );
  }
  return (
    <FeedList
      events={feed.events}
      loading={feed.isLoading}
      hasMore={!!feed.hasNextPage}
      loadingMore={feed.isFetchingNextPage}
      onMore={() => {
        if (feed.hasNextPage && !feed.isFetchingNextPage) void feed.fetchNextPage();
      }}
      onRefresh={() => feed.refetch()}
      failed={feed.isError}
      empty={<FeedEmpty><p>{t('No posts yet.')}</p><RetryButton onRetry={() => feed.refetch()} /></FeedEmpty>}
    />
  );
}

function ListMembers({ list, mine, onAdd }: { list: PeopleList; mine: boolean; onAdd: () => void }) {
  const pack = isPack(list.kind);
  const [count, setCount] = useState(MEMBERS_PAGE);
  // The newest added first.
  const shown = useMemo(() => [...list.members].reverse().slice(0, count), [list.members, count]);
  const profiles = useContactProfiles(shown);
  const byPubkey = new Map(profiles.data?.map(profile => [profile.pubkey, profile]));
  const member = useToggleListMember();
  const { toast } = useToast();

  if (!list.members.length) {
    return (
      <FeedEmpty>
        <p className={cn(mine && 'mb-4')}>{pack ? t('No one in this pack yet.') : t('No one on this list yet.')}</p>
        {mine && <AddButton onClick={onAdd} />}
      </FeedEmpty>
    );
  }
  const remove = (pubkey: string) => member.mutate({ list, pubkey, add: false }, {
    onError: (error) => toast({ title: pack ? t('Could not update the pack') : t('Could not update the list'), description: error.message, variant: 'destructive' }),
  });
  return (
    <>
      {pack ? <PackHero pack={list} /> : !mine && (
        <div className="flex justify-end border-b px-4 py-3 sm:px-6"><FollowAllButton members={list.members} /></div>
      )}
      <ul className="divide-y">
        {shown.map(pubkey => (
          <li key={pubkey} className="flex items-center gap-3 px-4 py-3 sm:px-6">
            <ProfileSearchLink {...byPubkey.get(pubkey)} pubkey={pubkey} />
            {mine ? (
              <Button variant="outline" size="sm" className="h-9 rounded-full" disabled={member.isPending} onClick={() => remove(pubkey)}>
                {member.isPending && member.variables?.pubkey === pubkey && <Loader2 className="motion-safe:animate-spin" />}
                {t('Remove')}
              </Button>
            ) : <FollowButton pubkey={pubkey} icon={false} className="h-9" />}
          </li>
        ))}
      </ul>
      {count < list.members.length && (
        <div className="flex justify-center py-6">
          <Button variant="outline" className="rounded-full" onClick={() => setCount(shown => shown + MEMBERS_PAGE)}>{t('Show more')}</Button>
        </div>
      )}
    </>
  );
}

/**
 * One list or follow pack: its members' posts, and the members. Opened at its naddr. A pack
 * opens on its people, with Follow all at the top; a list opens on its posts.
 */
export function ListPage({ pubkey, identifier, kind = PEOPLE_LIST }: { pubkey: string; identifier: string; kind?: number }) {
  const { user } = useCurrentUser();
  const mine = user?.pubkey === pubkey;
  const pack = isPack(kind);
  const navigate = useNavigate();
  const blocked = useIsBlocked(pubkey);
  const { lists, isLoading } = usePeopleLists(pubkey, kind);
  const list = lists.find(item => item.d === identifier);
  const [params] = useSearchParams();
  const people = pack ? params.get('view') !== 'posts' : params.get('view') === 'people';
  const [dialog, setDialog] = useState<'edit' | 'add' | 'delete'>();
  const remove = useDeletePeopleList();
  const { toast } = useToast();
  const fallbackTitle = pack ? t('Follow pack') : t('List');
  useSeoMeta({ title: tf('{name} · nostr.buzz', { name: list?.title ?? fallbackTitle }) });

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(new URL(listRoute(pubkey, identifier, kind), window.location.origin).href);
      toast({ title: t('Link copied') });
    } catch {
      toast({ title: t('Could not copy the link'), variant: 'destructive' });
    }
  };
  const confirmDelete = () => {
    if (!list) return;
    remove.mutate(list, {
      onSuccess: () => navigate(pack ? '/social/packs' : '/social/lists', { replace: true }),
      onError: (error) => toast({ title: pack ? t('Could not delete the pack') : t('Could not delete the list'), description: error.message, variant: 'destructive' }),
    });
  };

  return (
    <>
      <SocialHeader ownAction={!!list && mine}>
        <div className="flex h-14 items-center gap-2 px-2 sm:px-4">
          <Button asChild variant="ghost" size="icon" className="shrink-0 rounded-full">
            <Link to={pack ? '/social/packs' : mine ? '/social/lists' : `/${nip19.npubEncode(pubkey)}`}
              aria-label={pack ? t('Back to packs') : mine ? t('Back to Lists') : t('Back')}><ArrowLeft /></Link>
          </Button>
          <div className="min-w-0 flex-1">
            <h1 dir="auto" className="truncate font-display text-xl leading-tight font-bold">{list?.title ?? fallbackTitle}</h1>
            {list && (
              <p className="truncate text-sm text-muted-foreground">
                {peopleCount(list.members.length)}
                {!mine && <> · <AuthorName pubkey={pubkey} /></>}
              </p>
            )}
          </div>
          {list && mine && (
            <HeaderAction icon={UserPlus} label={t('Add people')} onClick={() => setDialog('add')} />
          )}
          {list && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="icon" className="shrink-0 rounded-full" aria-label={pack ? t('Pack options') : t('List options')}><MoreHorizontal /></Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onSelect={() => void copyLink()}><Link2 /> {t('Copy link')}</DropdownMenuItem>
                {mine && (
                  <>
                    <DropdownMenuItem onSelect={() => setDialog('edit')}><Pencil /> {pack ? t('Edit pack') : t('Edit list')}</DropdownMenuItem>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem variant="destructive" onSelect={() => setDialog('delete')}><Trash2 /> {pack ? t('Delete pack') : t('Delete list')}</DropdownMenuItem>
                  </>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>
        {list?.description && !pack && <p dir="auto" className="px-4 pb-2 text-sm text-muted-foreground sm:px-6">{list.description}</p>}
        {list && (pack ? (
          <nav aria-label={t('Pack views')} className="page-tabs px-4 pb-2 sm:px-6">
            <Link to={{ search: '' }} replace aria-current={people ? 'page' : undefined}>{t('People')}</Link>
            <Link to={{ search: '?view=posts' }} replace aria-current={!people ? 'page' : undefined}>{t('Posts')}</Link>
          </nav>
        ) : (
          <nav aria-label={t('List views')} className="page-tabs px-4 pb-2 sm:px-6">
            <Link to={{ search: '' }} replace aria-current={!people ? 'page' : undefined}>{t('Posts')}</Link>
            <Link to={{ search: '?view=people' }} replace aria-current={people ? 'page' : undefined}>{t('People')}</Link>
          </nav>
        ))}
      </SocialHeader>

      {blocked ? <FeedEmpty>{t('You blocked this person.')}</FeedEmpty>
        : list ? (people
          ? <ListMembers key={list.d} list={list} mine={mine} onAdd={() => setDialog('add')} />
          : <ListFeed list={list} mine={mine} onAdd={() => setDialog('add')} />)
        : isLoading ? <Rows />
        : <FeedEmpty><p className="font-semibold text-foreground">{pack ? t('Pack not found') : t('List not found')}</p><p className="mt-1">{t('It may have been deleted.')}</p></FeedEmpty>}

      {list && mine && dialog === 'edit' && <ListEditorDialog list={list} onClose={() => setDialog(undefined)} />}
      {list && mine && dialog === 'add' && <AddPeopleDialog list={list} onClose={() => setDialog(undefined)} />}
      {list && mine && dialog === 'delete' && (
        <AlertDialog open onOpenChange={open => { if (!open && !remove.isPending) setDialog(undefined); }}>
          <AlertDialogContent>
            <AlertDialogHeader><AlertDialogTitle>{pack ? t('Delete this pack?') : t('Delete this list?')}</AlertDialogTitle></AlertDialogHeader>
            <AlertDialogBody><AlertDialogDescription>{t('The people on it are not told.')}</AlertDialogDescription></AlertDialogBody>
            <AlertDialogFooter>
              <AlertDialogCancel disabled={remove.isPending}>{t('Cancel')}</AlertDialogCancel>
              <AlertDialogAction disabled={remove.isPending} className="bg-destructive text-white hover:bg-destructive/90"
                onClick={event => { event.preventDefault(); confirmDelete(); }}>
                {remove.isPending && <Loader2 className="motion-safe:animate-spin" />}{t('Delete')}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      )}
    </>
  );
}
