import { Check, Loader2, Search, X } from 'lucide-react';
import { useMemo, useState } from 'react';

import { BadgeImage } from '@/components/badges/BadgeImage';
import { AuthorName, ProfileAvatar, ProfileEmojiText, UserAvatar } from '@/components/chat/UserAvatar';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { useBadgeActions, useBadgeAwards, useBadgesBy } from '@/hooks/useBadges';
import { type ContactProfile, useContactProfiles } from '@/hooks/useContactProfiles';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useFollows } from '@/hooks/useFollows';
import { useDebounced, useProfileSearch } from '@/hooks/useProfileSearch';
import { useToast } from '@/hooks/useToast';
import { displayName, shortNpub } from '@/lib/format';
import { t, tf } from '@/lib/i18n';
import type { Badge } from '@/lib/social/badges';
import { cn } from '@/lib/utils';

/** How many people one award may name: enough for a group, small enough for every relay. */
const MAX_RECIPIENTS = 100;

function PersonRow({ profile, selected, held, onToggle }: { profile: ContactProfile; selected: boolean; held: boolean; onToggle: () => void }) {
  return (
    <li>
      <button
        type="button"
        role="checkbox"
        aria-checked={selected || held}
        disabled={held}
        onClick={onToggle}
        className="flex min-h-14 w-full items-center gap-3 rounded-xl px-3 py-2 text-start hover:bg-accent/60 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring disabled:opacity-60"
      >
        <ProfileAvatar pubkey={profile.pubkey} metadata={profile.metadata} emojiTags={profile.emojiTags} className="size-10 shrink-0" />
        <span className="min-w-0 flex-1">
          <span className="block truncate font-medium" dir="auto"><ProfileEmojiText text={displayName(profile.pubkey, profile.metadata)} tags={profile.emojiTags} /></span>
          <span className="block truncate text-xs text-muted-foreground" dir="ltr">{held ? t('Already has it') : shortNpub(profile.pubkey)}</span>
        </span>
        <span aria-hidden="true" className={cn('grid size-6 shrink-0 place-items-center rounded-full border', (selected || held) && 'border-primary bg-primary text-primary-foreground')}>
          {(selected || held) && <Check className="size-4" />}
        </span>
      </button>
    </li>
  );
}

/** Give one badge to several people: search for them, or pick from the people you follow. */
export function AwardBadgeDialog({ badge, onClose }: { badge: Badge; onClose: () => void }) {
  const { user } = useCurrentUser();
  const { toast } = useToast();
  const actions = useBadgeActions();
  const awards = useBadgeAwards(badge);
  const follows = useFollows(user?.pubkey);
  const [input, setInput] = useState('');
  const [selected, setSelected] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const term = useDebounced(input.trim(), 300);
  const search = useProfileSearch(term, !!term);
  const suggested = useMemo(() => (follows.data ?? []).slice(0, 40), [follows.data]);
  const followed = useContactProfiles(term ? undefined : suggested);
  const held = useMemo(() => new Set(awards.data?.holders.map(holder => holder.pubkey)), [awards.data]);

  const people: ContactProfile[] = term ? search.data ?? [] : followed.data ?? suggested.map(pubkey => ({ pubkey }));
  const loading = term ? search.isFetching : follows.isLoading;
  const toggle = (pubkey: string) => setSelected(current =>
    current.includes(pubkey) ? current.filter(key => key !== pubkey) : current.length < MAX_RECIPIENTS ? [...current, pubkey] : current);

  async function give() {
    if (!selected.length || busy) return;
    setBusy(true);
    setError('');
    try {
      await actions.award(badge, selected);
      toast({ title: selected.length === 1 ? t('Badge awarded') : tf('Badge awarded to {n} people', { n: selected.length }) });
      onClose();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('Try again.'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={open => !open && !busy && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <div className="flex items-center gap-3">
            <BadgeImage badge={badge} className="size-11 rounded-xl" />
            <div className="min-w-0">
              <DialogTitle className="truncate" dir="auto">{badge.name}</DialogTitle>
              <DialogDescription>{t('Choose who gets it. They decide whether to show it.')}</DialogDescription>
            </div>
          </div>
        </DialogHeader>
        <DialogBody className="px-2 py-2">
          <div className="px-3 pb-2">
            <div className="relative">
              <Search aria-hidden="true" className="pointer-events-none absolute top-1/2 start-3 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input autoFocus dir="auto" value={input} onChange={event => setInput(event.target.value)} className="h-11 rounded-xl ps-9"
                placeholder={t('name, npub1…, or you@domain.com')} aria-label={t('Search people')} />
              {loading && <Loader2 aria-hidden="true" className="absolute top-1/2 end-3 size-4 -translate-y-1/2 text-muted-foreground motion-safe:animate-spin" />}
            </div>
            {selected.length > 0 && (
              <ul aria-label={t('Chosen people')} className="mt-3 flex flex-wrap gap-1.5">
                {selected.map(pubkey => (
                  <li key={pubkey} className="flex max-w-full items-center gap-1.5 rounded-full bg-muted py-1 ps-1 pe-2 text-sm">
                    <UserAvatar pubkey={pubkey} className="size-6" />
                    <AuthorName pubkey={pubkey} className="max-w-32 truncate" />
                    <button type="button" aria-label={t('Remove')} onClick={() => toggle(pubkey)}
                      className="grid size-5 place-items-center rounded-full hover:bg-foreground/10 focus-visible:outline-2 focus-visible:outline-ring">
                      <X aria-hidden="true" className="size-3.5" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
          {!term && people.length > 0 && <h3 className="px-4 pt-1 pb-1 text-xs font-semibold text-muted-foreground">{t('People you follow')}</h3>}
          <ul className="space-y-0.5">
            {people.filter(profile => profile.pubkey !== user?.pubkey).map(profile => (
              <PersonRow key={profile.pubkey} profile={profile} selected={selected.includes(profile.pubkey)} held={held.has(profile.pubkey)} onToggle={() => toggle(profile.pubkey)} />
            ))}
          </ul>
          {!loading && people.length === 0 && (
            <p className="px-4 py-8 text-center text-sm text-muted-foreground">{term ? t('No one found.') : t('Search for someone by name or npub.')}</p>
          )}
          {error && <p role="alert" className="px-4 pt-2 text-sm text-destructive">{error}</p>}
        </DialogBody>
        <DialogFooter>
          <Button variant="ghost" disabled={busy} onClick={onClose}>{t('Cancel')}</Button>
          <Button disabled={!selected.length || busy} onClick={() => void give()}>
            {busy && <Loader2 aria-hidden="true" className="motion-safe:animate-spin" />}
            {selected.length > 1 ? tf('Award to {n} people', { n: selected.length }) : t('Award badge')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** From someone's profile: pick one of your own badges to give them. */
export function GiveBadgeDialog({ pubkey, onClose, onCreate }: { pubkey: string; onClose: () => void; onCreate: () => void }) {
  const { user } = useCurrentUser();
  const { toast } = useToast();
  const actions = useBadgeActions();
  const mine = useBadgesBy(user?.pubkey);
  const [busy, setBusy] = useState<string>();
  const [error, setError] = useState('');

  async function give(badge: Badge) {
    if (busy) return;
    setBusy(badge.identifier);
    setError('');
    try {
      await actions.award(badge, [pubkey]);
      toast({ title: t('Badge awarded') });
      onClose();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('Try again.'));
    } finally {
      setBusy(undefined);
    }
  }

  return (
    <Dialog open onOpenChange={open => !open && !busy && onClose()}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>{t('Award a badge')}</DialogTitle>
          <DialogDescription>{t('Pick one of your badges.')}</DialogDescription>
        </DialogHeader>
        <DialogBody className="px-2 py-2">
          {mine.isLoading ? (
            <p className="flex items-center justify-center gap-2 py-8 text-sm text-muted-foreground"><Loader2 aria-hidden="true" className="size-4 motion-safe:animate-spin" /> {t('Loading…')}</p>
          ) : mine.data?.length ? (
            <ul className="space-y-0.5">
              {mine.data.map(badge => (
                <li key={badge.identifier}>
                  <button type="button" disabled={!!busy} onClick={() => void give(badge)}
                    className="flex min-h-14 w-full items-center gap-3 rounded-xl px-3 py-2 text-start hover:bg-accent/60 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring disabled:opacity-60">
                    <BadgeImage badge={badge} className="size-11 rounded-xl" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-medium" dir="auto">{badge.name}</span>
                      {badge.description && <span className="block truncate text-sm text-muted-foreground" dir="auto">{badge.description}</span>}
                    </span>
                    {busy === badge.identifier && <Loader2 aria-hidden="true" className="size-4 motion-safe:animate-spin" />}
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <div className="space-y-3 px-4 py-8 text-center">
              <p className="text-sm text-muted-foreground">{t('You have not made a badge yet.')}</p>
              <Button className="rounded-full" onClick={onCreate}>{t('New badge')}</Button>
            </div>
          )}
          {error && <p role="alert" className="px-4 pt-2 text-sm text-destructive">{error}</p>}
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}
