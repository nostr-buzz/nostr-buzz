import { SwitchIndicator } from '@/components/ui/switch';
import type { NostrEvent } from '@nostrify/nostrify';
import { Bookmark, BookmarkMinus, Loader2, Pin, PinOff, Plus, Search } from 'lucide-react';
import { type FormEvent, type ReactNode, useId, useState } from 'react';

import { ProfileAvatar, ProfileEmojiText } from '@/components/chat/UserAvatar';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { DropdownMenuItem } from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { Textarea } from '@/components/ui/textarea';
import { useAuthor } from '@/hooks/useAuthor';
import { type ContactProfile, useContactProfiles } from '@/hooks/useContactProfiles';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useFollows } from '@/hooks/useFollows';
import { useBookmarkIds, usePeopleLists, usePinnedId, useSavePeopleList, useSetBookmark, useSetPin, useToggleListMember } from '@/hooks/useLists';
import { useDebounced, useProfileSearch } from '@/hooks/useProfileSearch';
import { useToast } from '@/hooks/useToast';
import { displayName, shortNpub } from '@/lib/format';
import { t } from '@/lib/i18n';
import { isPack, PEOPLE_LIST, type PeopleList, peopleCount } from '@/lib/social/lists';

type Toast = ReturnType<typeof useToast>['toast'];
const fail = (toast: Toast, title: string) => (error: unknown) =>
  toast({ title, description: error instanceof Error ? error.message : undefined, variant: 'destructive' });

/** "Bookmark" in a post's menu. Menus mount their items only while open. */
export function BookmarkMenuItem({ event }: { event: NostrEvent }) {
  const saved = useBookmarkIds().has(event.id);
  const save = useSetBookmark();
  const { toast } = useToast();
  return (
    <DropdownMenuItem onSelect={() => save.mutate({ id: event.id, save: !saved }, {
      onSuccess: () => toast({ title: saved ? t('Bookmark removed') : t('Bookmarked') }),
      onError: fail(toast, saved ? t('Could not remove the bookmark') : t('Could not bookmark')),
    })}>
      {saved ? <BookmarkMinus /> : <Bookmark />} {saved ? t('Remove bookmark') : t('Bookmark')}
    </DropdownMenuItem>
  );
}

/** "Pin to profile" in the menu of one's own post. */
export function PinMenuItem({ event }: { event: NostrEvent }) {
  const pinned = usePinnedId(event.pubkey) === event.id;
  const pin = useSetPin();
  const { toast } = useToast();
  return (
    <DropdownMenuItem onSelect={() => pin.mutate({ id: event.id, pin: !pinned }, {
      onSuccess: () => toast({ title: pinned ? t('Unpinned') : t('Pinned') }),
      onError: fail(toast, pinned ? t('Could not unpin') : t('Could not pin')),
    })}>
      {pinned ? <PinOff /> : <Pin />} {pinned ? t('Unpin from profile') : t('Pin to profile')}
    </DropdownMenuItem>
  );
}

/** A switch row for a list or a person. */
function SwitchRow({ checked, busy, disabled, onToggle, children }: {
  checked: boolean;
  busy: boolean;
  disabled?: boolean;
  onToggle: () => void;
  children: ReactNode;
}) {
  return (
    <button type="button" role="switch" aria-checked={checked} aria-busy={busy} disabled={busy || disabled} onClick={onToggle}
      className="flex min-h-12 w-full items-center gap-3 rounded-xl px-3 py-2 text-start hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:cursor-default">
      <SwitchIndicator checked={checked} />
      {busy && <Loader2 aria-hidden="true" className="size-4 motion-safe:animate-spin" />}
      {children}
    </button>
  );
}

function RowSkeletons() {
  return (
    <div role="group" aria-busy="true" aria-label={t('Loading')} className="space-y-3 py-2">
      {[0, 1, 2].map(index => (
        <div key={index} aria-hidden="true" className="flex items-center gap-3">
          <Skeleton className="size-9 rounded-full" />
          <div className="flex-1 space-y-1.5"><Skeleton className="h-4 w-1/2" /><Skeleton className="h-3 w-1/3" /></div>
        </div>
      ))}
    </div>
  );
}

/** Keeps track of rows with a change on its way. */
function useBusy() {
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set());
  return {
    busy,
    start: (key: string) => setBusy(old => new Set(old).add(key)),
    done: (key: string) => setBusy(old => {
      const next = new Set(old);
      next.delete(key);
      return next;
    }),
  };
}

/** Put someone on your lists, or take them off. */
export function AddToListDialog({ pubkey, onClose }: { pubkey: string; onClose: () => void }) {
  const { user } = useCurrentUser();
  const { lists, isLoading } = usePeopleLists(user?.pubkey);
  const member = useToggleListMember();
  const create = useSavePeopleList();
  const metadata = useAuthor(pubkey).data?.metadata;
  const { toast } = useToast();
  const [name, setName] = useState('');
  const { busy, start, done } = useBusy();
  const nameId = useId();

  const toggle = (list: PeopleList) => {
    start(list.d);
    member.mutate({ list, pubkey, add: !list.members.includes(pubkey) }, {
      onError: fail(toast, t('Could not update the list')),
      onSettled: () => done(list.d),
    });
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!name.trim() || create.isPending) return;
    create.mutate({ title: name, members: [pubkey] }, {
      onSuccess: () => setName(''),
      onError: fail(toast, t('Could not save the list')),
    });
  };

  return (
    <Dialog open onOpenChange={open => !open && onClose()}>
      {/* No keyboard popping up on phones: ticking a list is the usual step, not naming one. */}
      <DialogContent className="sm:max-w-sm" onClick={event => event.stopPropagation()} onOpenAutoFocus={event => event.preventDefault()}>
        <DialogHeader>
          <DialogTitle>{t('Add to list')}</DialogTitle>
          <DialogDescription><bdi>{displayName(pubkey, metadata)}</bdi></DialogDescription>
        </DialogHeader>
        <DialogBody className="space-y-3">
          {isLoading ? <RowSkeletons /> : lists.length > 0 ? (
            <ul className="-mx-3">
              {lists.map(list => (
                <li key={list.d}>
                  <SwitchRow checked={list.members.includes(pubkey)} busy={busy.has(list.d)} onToggle={() => toggle(list)}>
                    <span className="min-w-0 flex-1">
                      <span dir="auto" className="block truncate font-medium">{list.title}</span>
                      <span className="block text-sm text-muted-foreground">{peopleCount(list.members.length)}</span>
                    </span>
                  </SwitchRow>
                </li>
              ))}
            </ul>
          ) : <p className="text-sm text-muted-foreground">{t('No lists yet.')}</p>}
          <form onSubmit={submit} className="flex items-center gap-2 border-t pt-3">
            <label htmlFor={nameId} className="sr-only">{t('New list name')}</label>
            <Input id={nameId} value={name} onChange={event => setName(event.target.value)} maxLength={80} dir="auto" placeholder={t('New list name')} />
            <Button type="submit" variant="outline" className="shrink-0 rounded-full" disabled={!name.trim() || create.isPending}>
              {create.isPending ? <Loader2 className="motion-safe:animate-spin" /> : <Plus />}{t('Create')}
            </Button>
          </form>
        </DialogBody>
        <DialogFooter>
          <Button className="rounded-full" onClick={onClose}>{t('Done')}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Name a new list or pack, or rename one. */
export function ListEditorDialog({ list, kind = list?.kind ?? PEOPLE_LIST, onClose, onSaved }: {
  list?: PeopleList;
  /** For a new one: a people list (the default) or a follow pack. */
  kind?: number;
  onClose: () => void;
  onSaved?: (list: PeopleList) => void;
}) {
  const save = useSavePeopleList(kind);
  const pack = isPack(kind);
  const { toast } = useToast();
  const [title, setTitle] = useState(list?.title ?? '');
  const [description, setDescription] = useState(list?.description ?? '');
  const titleId = useId();
  const descriptionId = useId();

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!title.trim() || save.isPending) return;
    save.mutate({ d: list?.d, title, description }, {
      onSuccess: (saved) => {
        onClose();
        onSaved?.(saved);
      },
      onError: fail(toast, pack ? t('Could not save the pack') : t('Could not save the list')),
    });
  };

  return (
    <Dialog open onOpenChange={open => !open && onClose()}>
      <DialogContent className="sm:max-w-sm">
        <form onSubmit={submit} className="contents">
          <DialogHeader>
            <DialogTitle>{pack ? (list ? t('Edit pack') : t('New pack')) : list ? t('Edit list') : t('New list')}</DialogTitle>
            <DialogDescription>{pack ? t('Anyone can follow everyone in it.') : t('Lists are public.')}</DialogDescription>
          </DialogHeader>
          <DialogBody className="space-y-4">
            <div className="space-y-1.5">
              <label htmlFor={titleId} className="text-sm font-medium">{t('Name')}</label>
              <Input id={titleId} value={title} onChange={event => setTitle(event.target.value)} maxLength={80} dir="auto" autoFocus required />
            </div>
            <div className="space-y-1.5">
              <label htmlFor={descriptionId} className="text-sm font-medium">{t('About')} <span className="font-normal text-muted-foreground">{t('(optional)')}</span></label>
              <Textarea id={descriptionId} value={description} onChange={event => setDescription(event.target.value)} maxLength={300} dir="auto" rows={3} />
            </div>
          </DialogBody>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose}>{t('Cancel')}</Button>
            <Button type="submit" disabled={!title.trim() || save.isPending}>
              {save.isPending && <Loader2 className="motion-safe:animate-spin" />}{list ? t('Save') : t('Create')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Find people and tick them onto a list. Without a search it offers the people you follow. */
export function AddPeopleDialog({ list, onClose }: { list: PeopleList; onClose: () => void }) {
  const { user } = useCurrentUser();
  const { lists } = usePeopleLists(user?.pubkey, list.kind);
  const current = lists.find(item => item.d === list.d) ?? list;
  const [query, setQuery] = useState('');
  const term = useDebounced(query.trim(), 300);
  const search = useProfileSearch(term, term.length > 1);
  const follows = useFollows(term ? undefined : user?.pubkey);
  const firstFollows = follows.data?.slice(0, 60);
  const followed = useContactProfiles(term ? undefined : firstFollows);
  const member = useToggleListMember();
  const { toast } = useToast();
  const { busy, start, done } = useBusy();
  const searchId = useId();

  const people: ContactProfile[] = term
    ? search.data ?? []
    : followed.data ?? firstFollows?.map(pubkey => ({ pubkey })) ?? [];
  const loading = term ? term.length > 1 && search.isFetching && !search.data?.length : follows.isLoading;

  // One change at a time: each one rewrites the whole list.
  const toggle = (pubkey: string) => {
    if (busy.size) return;
    start(pubkey);
    member.mutate({ list: current, pubkey, add: !current.members.includes(pubkey) }, {
      onError: fail(toast, t('Could not update the list')),
      onSettled: () => done(pubkey),
    });
  };

  return (
    <Dialog open onOpenChange={open => !open && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t('Add people')}</DialogTitle>
          <DialogDescription dir="auto">{current.title}</DialogDescription>
        </DialogHeader>
        <DialogBody className="space-y-3">
          <div className="relative">
            <label htmlFor={searchId} className="sr-only">{t('Search people')}</label>
            <Search aria-hidden="true" className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input id={searchId} type="search" value={query} onChange={event => setQuery(event.target.value)} dir="auto" className="ps-9" placeholder={t('Search people')} />
          </div>
          {!term && people.length > 0 && <h3 className="text-sm font-semibold text-muted-foreground">{t('People you follow')}</h3>}
          {loading ? <RowSkeletons /> : people.length ? (
            <ul className="-mx-3">
              {people.map(person => (
                <li key={person.pubkey}>
                  <SwitchRow checked={current.members.includes(person.pubkey)} busy={busy.has(person.pubkey)} disabled={busy.size > 0} onToggle={() => toggle(person.pubkey)}>
                    <ProfileAvatar pubkey={person.pubkey} metadata={person.metadata} emojiTags={person.emojiTags} className="size-9 shrink-0" />
                    <span className="min-w-0 flex-1">
                      <bdi className="block truncate font-medium"><ProfileEmojiText text={displayName(person.pubkey, person.metadata)} tags={person.emojiTags} /></bdi>
                      <bdi className="block truncate text-sm text-muted-foreground">{person.metadata?.nip05 || shortNpub(person.pubkey)}</bdi>
                    </span>
                  </SwitchRow>
                </li>
              ))}
            </ul>
          ) : <p className="py-4 text-center text-sm text-muted-foreground">{term.length > 1 ? t('No one found.') : t('Search by name or npub.')}</p>}
        </DialogBody>
        <DialogFooter>
          <Button className="rounded-full" onClick={onClose}>{t('Done')}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
