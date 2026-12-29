import type { NostrEvent } from '@nostrify/nostrify';
import { Heart, Loader2, Pencil, Plus } from 'lucide-react';
import { useState } from 'react';

import { ProfileLink } from '@/components/ProfileLink';
import { AuthorName, UserAvatar } from '@/components/chat/UserAvatar';
import { OrderList } from '@/components/social/OrderList';
import { PeoplePicker } from '@/components/social/PeoplePicker';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { useBlockedSet } from '@/hooks/useBlockList';
import { useClosePeople } from '@/hooks/useClosePeople';
import { useContactProfiles } from '@/hooks/useContactProfiles';
import { useToast } from '@/hooks/useToast';
import { displayName } from '@/lib/format';
import { t, tf } from '@/lib/i18n';
import { type CloseKind, closePeople, maxPeople, TOP_PEOPLE } from '@/lib/social/closePeople';
import { cn } from '@/lib/utils';

const titleOf = (kind: CloseKind) => kind === TOP_PEOPLE ? t('Top 8') : t('Loved ones');
const SHOWN = 8;

function PeopleGrid({ people, ranked, className }: { people: string[]; ranked: boolean; className?: string }) {
  return (
    <ol className={cn('grid grid-cols-4 gap-x-2 gap-y-3', className)}>
      {people.map((pubkey, index) => (
        <li key={pubkey} className="min-w-0">
          <ProfileLink pubkey={pubkey} className="block rounded-xl text-center focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">
            <span className="relative mx-auto block w-fit">
              <UserAvatar pubkey={pubkey} className="size-12 text-lg" />
              {ranked && <span className="absolute -start-1 -top-1 grid size-5 place-items-center rounded-full bg-primary text-[11px] font-bold text-primary-foreground tabular-nums ring-2 ring-card">{index + 1}</span>}
            </span>
            <AuthorName pubkey={pubkey} className="mt-1 block w-full truncate text-center text-xs font-medium" />
          </ProfileLink>
        </li>
      ))}
    </ol>
  );
}

/** A Top 8 or love list posted to feeds: who is on it now. */
export function ClosePeopleCard({ event, focus, className }: { event: NostrEvent; focus?: boolean; className?: string }) {
  const blocked = useBlockedSet();
  const kind = event.kind as CloseKind;
  const people = closePeople(event).filter((key) => !blocked.has(key));
  const shown = focus ? people : people.slice(0, SHOWN);
  return (
    <div className={cn('mt-2 rounded-2xl border p-4', className)}>
      <p className="mb-3 flex items-center gap-2 font-display font-bold">{kind !== TOP_PEOPLE && <Heart aria-hidden="true" className="size-4 fill-pink-500 text-pink-500" />}{titleOf(kind)}</p>
      {people.length ? <PeopleGrid people={shown} ranked={kind === TOP_PEOPLE} /> : <p className="text-sm text-muted-foreground">{t('Nobody yet.')}</p>}
      {shown.length < people.length && <p className="mt-3 text-sm text-muted-foreground">{tf('and {n} more', { n: people.length - shown.length })}</p>}
    </div>
  );
}

/** On a profile: the person's Top 8 or love list. Their own page offers to make one. */
export function ClosePeopleSection({ kind, pubkey, mine, className }: { kind: CloseKind; pubkey: string; mine: boolean; className?: string }) {
  const { people, isLoading } = useClosePeople(kind, pubkey);
  const blocked = useBlockedSet();
  const [editing, setEditing] = useState(false);
  const [all, setAll] = useState(false);
  const known = people.filter((key) => !blocked.has(key));
  if (!known.length && (!mine || isLoading)) return null;
  return (
    <section aria-label={titleOf(kind)} className={className}>
      <div className="mb-3 flex items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 font-display text-base font-bold">{kind !== TOP_PEOPLE && <Heart aria-hidden="true" className="size-4 fill-pink-500 text-pink-500" />}{titleOf(kind)}</h2>
        {mine && (
          <button type="button" aria-label={tf('Edit {name}', { name: titleOf(kind) })} title={t('Edit')} onClick={() => setEditing(true)}
            className="grid size-8 place-items-center rounded-full text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none pointer-coarse:size-11">
            {known.length ? <Pencil aria-hidden="true" className="size-4" /> : <Plus aria-hidden="true" className="size-4" />}
          </button>
        )}
      </div>
      {known.length ? <PeopleGrid people={all ? known : known.slice(0, SHOWN)} ranked={kind === TOP_PEOPLE} />
        : <p className="text-sm text-muted-foreground">{kind === TOP_PEOPLE ? t('Your eight favorite people, in order.') : t('The people you love most.')}</p>}
      {!all && known.length > SHOWN && <Button type="button" variant="ghost" size="sm" className="mt-2 w-full rounded-full pointer-coarse:h-11" onClick={() => setAll(true)}>{tf('Show all {n}', { n: known.length })}</Button>}
      {editing && <ClosePeopleDialog kind={kind} people={people} pubkey={pubkey} onClose={() => setEditing(false)} />}
    </section>
  );
}

function ClosePeopleDialog({ kind, people: before, pubkey, onClose }: { kind: CloseKind; people: string[]; pubkey: string; onClose: () => void }) {
  const { save, saving } = useClosePeople(kind, pubkey);
  const { toast } = useToast();
  const [people, setPeople] = useState(before);
  const profiles = useContactProfiles(people).data ?? [];
  const max = maxPeople(kind);
  const nameOf = (key: string) => displayName(key, profiles.find((person) => person.pubkey === key)?.metadata);
  const submit = () => void save(() => people).then(onClose, (error: unknown) =>
    toast({ title: t('Could not save'), description: error instanceof Error ? error.message : undefined, variant: 'destructive' }));
  return (
    <Dialog open onOpenChange={(open) => !open && !saving && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{titleOf(kind)}</DialogTitle>
          <DialogDescription>{t('Everyone can see it.')}</DialogDescription>
        </DialogHeader>
        <DialogBody className="space-y-4">
          {people.length > 0 && <OrderList label={titleOf(kind)} items={people.map((key) => ({ key, name: nameOf(key) }))} disabled={saving}
            onOrder={(items) => setPeople(items.map(({ key }) => key))} onRemove={({ key }) => setPeople(people.filter((other) => other !== key))}
            render={({ key }) => <span className="flex min-w-0 flex-1 items-center gap-3"><UserAvatar pubkey={key} className="size-9" /><AuthorName pubkey={key} className="min-w-0 truncate font-medium" /></span>} />}
          <PeoplePicker bare people={people} max={max} onChange={setPeople} />
        </DialogBody>
        <DialogFooter>
          <Button type="button" variant="ghost" className="rounded-full" disabled={saving} onClick={onClose}>{t('Cancel')}</Button>
          <Button type="button" className="rounded-full" disabled={saving || people.join() === before.join()} onClick={submit}>{saving && <Loader2 className="motion-safe:animate-spin" />}{t('Save')}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
