import { Check, Copy, Download, Eye, EyeOff, KeyRound, Loader2, LockKeyhole, ShieldAlert } from 'lucide-react';
import { type FormEvent, useState } from 'react';

import { SetupPrompt } from '@/components/chat/SetupPrompt';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { useKeyBackup } from '@/hooks/useKeyBackup';
import { useToast } from '@/hooks/useToast';
import { t } from '@/lib/i18n';
import { downloadKeyFile } from '@/lib/keyBackup';
import { encryptLoginKey } from '@/lib/loginInput';
import { cn } from '@/lib/utils';

/**
 * Keep a copy of the secret key this app holds: shown only on a tap, copied, or saved as a file.
 * "I saved it" stops the reminders for this account on this device.
 */
export function KeyBackupDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const backup = useKeyBackup();
  const { toast } = useToast();
  const [revealed, setRevealed] = useState(false);
  const [kept, setKept] = useState<'copied' | 'downloaded'>();
  const [locking, setLocking] = useState(false);
  const nsec = backup.nsec;
  if (!nsec) return null;

  const change = (next: boolean) => {
    if (!next) {
      setRevealed(false);
      setKept(undefined);
      setLocking(false);
    }
    onOpenChange(next);
  };
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(nsec);
      setKept('copied');
      toast({ title: t('Key copied'), description: t('Paste it somewhere private.') });
    } catch {
      toast({ title: t('Could not copy'), variant: 'destructive' });
    }
  };
  const download = () => {
    try {
      downloadKeyFile(nsec);
      setKept('downloaded');
    } catch {
      toast({ title: t('Download failed'), description: t('Could not download the key file. Please copy it manually.'), variant: 'destructive' });
    }
  };
  const done = () => {
    backup.markSaved();
    toast({ title: t('Key backed up 🐝') });
    change(false);
  };

  return (
    <Dialog open={open} onOpenChange={change}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <span aria-hidden="true" className="mx-auto mb-1 grid size-14 place-items-center rounded-full bg-primary/15 text-amber-700 dark:text-amber-300">
            <KeyRound className="size-7" />
          </span>
          <DialogTitle className="text-center">{t('Back up your key')}</DialogTitle>
          <DialogDescription className="text-center">{t('It\'s the only way back into your account.')}</DialogDescription>
        </DialogHeader>
        <DialogBody className="space-y-3">
          <div className="relative overflow-hidden rounded-xl border bg-muted/60">
            <p dir="ltr" translate="no" aria-hidden={!revealed}
              className={cn('px-4 py-3 font-mono text-sm leading-relaxed break-all select-all motion-safe:transition-[filter]', !revealed && 'blur-sm select-none')}>
              {nsec}
            </p>
            {!revealed && (
              <button type="button" onClick={() => setRevealed(true)}
                className="absolute inset-0 flex items-center justify-center gap-2 bg-background/40 text-sm font-semibold focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring">
                <Eye aria-hidden="true" className="size-4" /> {t('Tap to show')}
              </button>
            )}
          </div>
          <div className="flex gap-2">
            <Button variant="outline" className="h-11 flex-1 rounded-xl" onClick={() => void copy()}>
              {kept === 'copied' ? <Check /> : <Copy />} {t('Copy')}
            </Button>
            <Button variant="outline" className="h-11 flex-1 rounded-xl" onClick={download}>
              {kept === 'downloaded' ? <Check /> : <Download />} {t('Download')}
            </Button>
            {revealed && (
              <Button variant="ghost" size="icon" className="size-11 shrink-0 rounded-xl" aria-label={t('Hide key')} title={t('Hide key')} onClick={() => setRevealed(false)}>
                <EyeOff />
              </Button>
            )}
          </div>
          {locking
            ? <LockedCopy nsec={nsec} onSaved={() => { setKept('downloaded'); setLocking(false); }} />
            : (
              <Button variant="outline" className="h-11 w-full rounded-xl" onClick={() => setLocking(true)}>
                <LockKeyhole /> {t('Lock with a password')}
              </Button>
            )}
          <p className="flex gap-2 rounded-xl border border-amber-300/70 bg-amber-50 p-3 text-sm text-amber-950 dark:border-amber-400/20 dark:bg-amber-400/10 dark:text-amber-100">
            <ShieldAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
            {t('Never share it. Anyone with it can use your account.')}
          </p>
        </DialogBody>
        <DialogFooter>
          <Button className="h-11 w-full rounded-xl" disabled={!revealed && !kept} onClick={done}>
            <Check /> {t('I saved it')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Shorter passwords are guessed too easily once someone has the file. */
const MIN_PASSWORD = 8;

/** A copy of the key that opens only with a password (NIP-49), saved as a file. */
function LockedCopy({ nsec, onSaved }: { nsec: string; onSaved: () => void }) {
  const { toast } = useToast();
  const [password, setPassword] = useState('');
  const [again, setAgain] = useState('');
  const [busy, setBusy] = useState(false);
  const mismatch = again.length > 0 && again !== password;
  const ready = password.length >= MIN_PASSWORD && again === password && !busy;
  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (!ready) return;
    setBusy(true);
    try {
      // Let the button show it is working: locking the key holds the page for a moment.
      await new Promise(resolve => setTimeout(resolve, 50));
      downloadKeyFile(nsec, await encryptLoginKey(nsec, password));
      toast({ title: t('Locked key saved'), description: t('You need the password to open it.') });
      onSaved();
    } catch {
      toast({ title: t('Download failed'), variant: 'destructive' });
      setBusy(false);
    }
  };
  return (
    <form onSubmit={event => void save(event)} className="space-y-2 rounded-xl border p-3">
      <Input type="password" autoComplete="new-password" autoFocus value={password} onChange={event => setPassword(event.target.value)}
        placeholder={t('Password (8 or more characters)')} aria-label={t('Password (8 or more characters)')} className="h-11 rounded-xl" />
      <Input type="password" autoComplete="new-password" value={again} onChange={event => setAgain(event.target.value)}
        placeholder={t('Password again')} aria-label={t('Password again')} aria-invalid={mismatch} className="h-11 rounded-xl" />
      <p role="status" className={cn('text-xs', mismatch ? 'text-destructive' : 'text-muted-foreground')}>
        {mismatch ? t("The passwords don't match.") : t('A lost password cannot be recovered.')}
      </p>
      <Button type="submit" variant="outline" className="h-11 w-full rounded-xl" disabled={!ready}>
        {busy ? <Loader2 className="motion-safe:animate-spin" /> : <Download />} {t('Save locked key')}
      </Button>
    </form>
  );
}

/** A reminder at the top of the chat list and Home until the key is backed up. "Later" waits a week. */
export function KeyBackupBanner() {
  const backup = useKeyBackup();
  const [open, setOpen] = useState(false);
  return (
    <>
      {backup.remind && (
        <SetupPrompt
          icon={<KeyRound className="size-5" />}
          title={t('Back up your key')}
          text={t('It\'s the only way back into your account.')}
          action={{ label: t('Back up'), onClick: () => setOpen(true) }}
          dismiss={{ label: t('Later'), onClick: backup.snooze }}
        />
      )}
      <KeyBackupDialog open={open} onOpenChange={setOpen} />
    </>
  );
}
