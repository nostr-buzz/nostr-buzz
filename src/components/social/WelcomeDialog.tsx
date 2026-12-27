import { Loader2 } from 'lucide-react';
import { useMemo, useState } from 'react';

import { FaceStack, FollowAllButton } from '@/components/social/FollowPacks';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Skeleton } from '@/components/ui/skeleton';
import { useContactProfiles } from '@/hooks/useContactProfiles';
import { useFollowPacks } from '@/hooks/useFollowPacks';
import { useChangeOwnList, useFollowedTopics } from '@/hooks/useLists';
import { useToast } from '@/hooks/useToast';
import { t } from '@/lib/i18n';
import { INTEREST_CHOICES } from '@/lib/social/interests';
import { INTERESTS, type PeopleList } from '@/lib/social/lists';
import { cn } from '@/lib/utils';

const SHOWN_PACKS = 6;

/** Packs about the chosen interests come first. */
function forInterests(packs: PeopleList[], tags: ReadonlySet<string>): PeopleList[] {
  const words = INTEREST_CHOICES.filter(choice => tags.has(choice.tag)).flatMap(choice => [choice.tag, choice.label.toLowerCase()]);
  const matches = (pack: PeopleList) => {
    const text = `${pack.title} ${pack.description ?? ''}`.toLowerCase().split(/[^\p{L}\p{N}]+/u);
    return words.some(word => text.includes(word));
  };
  return [...packs.filter(matches), ...packs.filter(pack => !matches(pack))].slice(0, SHOWN_PACKS);
}

/** The short introduction for a new account: what it likes, then people to follow. Mounted while it is open. */
export function WelcomeDialog({ onClose }: { onClose: () => void }) {
  const [step, setStep] = useState<'interests' | 'people'>('interests');
  const followed = useFollowedTopics();
  const [picked, setPicked] = useState<ReadonlySet<string>>();
  const tags = useMemo(() => picked ?? new Set(followed), [picked, followed]);
  const change = useChangeOwnList(INTERESTS);
  const { toast } = useToast();

  const next = async () => {
    const choices = new Set(INTEREST_CHOICES.map(choice => choice.tag));
    if (picked) {
      try {
        // Topics followed elsewhere that are not among the choices stay as they are.
        await change.mutateAsync(current => {
          const kept = current.filter(([name, value]) => name !== 't' || !choices.has(value?.toLowerCase()) || picked.has(value.toLowerCase()));
          const have = new Set(kept.flatMap(([name, value]) => name === 't' && value ? [value.toLowerCase()] : []));
          return [...kept, ...[...picked].filter(tag => !have.has(tag)).map(tag => ['t', tag])];
        });
      } catch (error) {
        toast({ title: t('Could not save'), description: error instanceof Error ? error.message : undefined, variant: 'destructive' });
        return;
      }
    }
    setStep('people');
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent flush className="gap-0 sm:max-w-lg">
        <DialogHeader className="px-6 pt-6 pb-4">
          <div aria-hidden="true" className="mb-2 flex gap-1.5">
            {['interests', 'people'].map(name => (
              <span key={name} className={cn('h-1.5 w-8 rounded-full motion-safe:transition-colors', name === 'interests' || step === 'people' ? 'bg-primary' : 'bg-muted-foreground/20')} />
            ))}
          </div>
          <DialogTitle>{step === 'interests' ? t('What do you like?') : t('People to follow')}</DialogTitle>
          <DialogDescription>{step === 'interests' ? t('Pick a few topics.') : t('Follow a group with one tap.')}</DialogDescription>
        </DialogHeader>
        <DialogBody className="px-6 pb-4">
          {step === 'interests' ? (
            <div role="group" aria-label={t('What do you like?')} className="flex flex-wrap gap-2">
              {INTEREST_CHOICES.map(({ tag, label, emoji }) => {
                const on = tags.has(tag);
                return (
                  <button key={tag} type="button" aria-pressed={on}
                    onClick={() => {
                      const nextTags = new Set(tags);
                      if (on) nextTags.delete(tag);
                      else nextTags.add(tag);
                      setPicked(nextTags);
                    }}
                    className={cn('flex min-h-11 items-center gap-2 rounded-full border px-4 font-medium focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none motion-safe:transition-[background-color,border-color,scale] motion-safe:active:scale-95',
                      on ? 'border-primary bg-primary text-primary-foreground' : 'bg-card hover:bg-accent')}>
                    <span aria-hidden="true">{emoji}</span>{t(label)}
                  </button>
                );
              })}
            </div>
          ) : <PeopleStep tags={tags} />}
        </DialogBody>
        <DialogFooter className="px-6 py-4">
          {step === 'interests' ? (
            <>
              <Button variant="ghost" className="sm:me-auto" onClick={() => setStep('people')}>{t('Skip')}</Button>
              <Button disabled={!tags.size || change.isPending} onClick={() => void next()}>
                {change.isPending && <Loader2 className="motion-safe:animate-spin" />}{t('Next')}
              </Button>
            </>
          ) : (
            <>
              <Button variant="ghost" className="sm:me-auto" onClick={() => setStep('interests')}>{t('Back')}</Button>
              <Button onClick={onClose}>{t('Done')}</Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function PeopleStep({ tags }: { tags: ReadonlySet<string> }) {
  const { network, more, isLoading, isError, refetch } = useFollowPacks();
  // Decided once the packs are in: following a pack must not move the others around.
  const [shown, setShown] = useState<PeopleList[]>();
  if (!shown && !isLoading && !isError) setShown(forInterests([...more, ...network], tags));
  const packs = useMemo(() => shown ?? [], [shown]);
  const keys = useMemo(() => [...new Set(packs.flatMap(pack => pack.members.slice(0, 5)))], [packs]);
  const profiles = useContactProfiles(keys);
  const byPubkey = useMemo(() => new Map(profiles.data?.map(profile => [profile.pubkey, profile])), [profiles.data]);

  if (isError && !shown) {
    return (
      <div className="py-8 text-center">
        <p className="mb-3 text-muted-foreground">{t('Your relays didn\'t answer.')}</p>
        <Button variant="outline" onClick={() => void refetch()}>{t('Try again')}</Button>
      </div>
    );
  }
  if (!shown) {
    return <div className="space-y-3">{[0, 1, 2, 3].map(row => <Skeleton key={row} className="h-20 rounded-2xl" />)}</div>;
  }
  if (!packs.length) return <p className="py-8 text-center text-muted-foreground">{t('No groups found right now.')}</p>;
  return (
    <ul className="space-y-3">
      {packs.map(pack => (
        <li key={`${pack.kind}:${pack.event.pubkey}:${pack.d}`} className="flex flex-wrap items-center gap-3 rounded-2xl border bg-card p-3">
          <span className="min-w-0 flex-1 basis-40">
            <span dir="auto" className="block truncate font-semibold">{pack.title}</span>
            {pack.description && <span dir="auto" className="mb-1.5 line-clamp-1 text-sm text-muted-foreground">{pack.description}</span>}
            <FaceStack members={pack.members} profiles={byPubkey} />
          </span>
          <FollowAllButton members={pack.members} />
        </li>
      ))}
    </ul>
  );
}
