import { Loader2, ShieldAlert, UsersRound } from 'lucide-react';
import { useId, useState } from 'react';

import { SettingInline } from '@/components/settings/SettingInline';
import { PeoplePicker } from '@/components/social/PeoplePicker';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useKeyBackup } from '@/hooks/useKeyBackup';
import { useRecoverySetup } from '@/hooks/useRecovery';
import { useToast } from '@/hooks/useToast';
import { locale, t, tf } from '@/lib/i18n';
import { MAX_FRIENDS, MIN_FRIENDS, type RecoverySetup, usualNeed } from '@/lib/recovery';

const number = (value: number) => new Intl.NumberFormat(locale()).format(value);

/** Friends who can bring the key back together. Only for a key this app holds. */
export function RecoveryFriends() {
  const { nsec } = useKeyBackup();
  return nsec ? <Setting key={nsec} nsec={nsec} /> : null;
}

function Setting({ nsec }: { nsec: string }) {
  const recovery = useRecoverySetup(nsec);
  const [open, setOpen] = useState(false);
  const { setup } = recovery;
  return (
    <div className="flex items-center justify-between gap-4 px-4 py-3.5">
      <SettingInline label={t('Recovery friends')} description={
        recovery.failed ? t('Could not reach the relays. Try again.')
          : recovery.loading ? t('Loading…')
            : setup ? tf('Any {n} of {total} can help', { n: number(setup.need), total: number(setup.friends.length) })
              : t('Get your key back with their help')
      } />
      {recovery.failed
        ? <Button variant="outline" className="shrink-0" onClick={recovery.retry}>{t('Try again')}</Button>
        : (
          <Button variant="outline" className="shrink-0" disabled={recovery.loading} onClick={() => setOpen(true)}>
            <UsersRound /> {setup ? t('Change') : t('Choose')}
          </Button>
        )}
      {open && <FriendsDialog setup={setup ?? undefined} save={recovery.save} onClose={() => setOpen(false)} />}
    </div>
  );
}

function FriendsDialog({ setup, save, onClose }: {
  setup: RecoverySetup | undefined;
  save: ReturnType<typeof useRecoverySetup>['save'];
  onClose: () => void;
}) {
  const { user } = useCurrentUser();
  const { toast } = useToast();
  const [friends, setFriends] = useState(setup?.friends ?? []);
  /** The person's own choice; without one it follows how many friends there are. */
  const [picked, setPicked] = useState(setup?.need);
  const label = useId();
  const enough = friends.length >= MIN_FRIENDS;
  const need = picked && picked < friends.length ? picked : usualNeed(friends.length);

  const run = async (next: { friends: string[]; need: number } | null) => {
    try {
      await save.mutateAsync(next);
      toast(next
        ? { title: t('Recovery friends saved 🐝'), description: t('Remember who they are. Without your key, this list is hidden.') }
        : { title: t('Recovery is off') });
      onClose();
    } catch (error) {
      toast({ title: t('Could not save'), description: error instanceof Error ? error.message : undefined, variant: 'destructive' });
    }
  };

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !save.isPending) onClose(); }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t('Recovery friends')}</DialogTitle>
          <DialogDescription>{t('Each friend gets one piece of your key. One piece alone opens nothing.')}</DialogDescription>
        </DialogHeader>
        <DialogBody className="space-y-5">
          <PeoplePicker people={friends} max={MAX_FRIENDS} onChange={(next) => setFriends(next.filter((pubkey) => pubkey !== user?.pubkey))} />
          {enough ? (
            <div className="space-y-2">
              <p id={label} className="text-sm font-medium">{t('How many must help?')}</p>
              <ToggleGroup type="single" aria-labelledby={label} value={String(need)} onValueChange={(value) => { if (value) setPicked(Number(value)); }} className="flex-wrap justify-start gap-2">
                {Array.from({ length: friends.length - 2 }, (_, index) => index + 2).map((count) => (
                  <ToggleGroupItem key={count} value={String(count)}
                    className="size-11 rounded-full border data-[state=on]:border-primary data-[state=on]:bg-primary data-[state=on]:text-primary-foreground">
                    {number(count)}
                  </ToggleGroupItem>
                ))}
              </ToggleGroup>
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">{tf('Choose {n} to {max} friends.', { n: number(MIN_FRIENDS), max: number(MAX_FRIENDS) })}</p>
          )}
          {enough && (
            <p className="flex gap-2 rounded-xl border border-amber-300/70 bg-amber-50 p-3 text-sm text-amber-950 dark:border-amber-400/20 dark:bg-amber-400/10 dark:text-amber-100">
              <ShieldAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
              {tf('Any {n} of them together can open your account. Choose people you trust.', { n: number(need) })}
            </p>
          )}
        </DialogBody>
        <DialogFooter>
          {setup && <Button type="button" variant="ghost" className="text-destructive sm:me-auto" disabled={save.isPending} onClick={() => void run(null)}>{t('Turn off')}</Button>}
          <Button type="button" disabled={!enough || save.isPending} onClick={() => void run({ friends, need })}>
            {save.isPending && <Loader2 className="motion-safe:animate-spin" />} {t('Save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
