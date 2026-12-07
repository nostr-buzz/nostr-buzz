import { Check, Copy, Download, Eye, EyeOff, KeyRound, ShieldAlert } from 'lucide-react';
import { useState } from 'react';

import { SetupPrompt } from '@/components/chat/SetupPrompt';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { useKeyBackup } from '@/hooks/useKeyBackup';
import { useToast } from '@/hooks/useToast';
import { t } from '@/lib/i18n';
import { downloadKeyFile } from '@/lib/keyBackup';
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
  const nsec = backup.nsec;
  if (!nsec) return null;

  const change = (next: boolean) => {
    if (!next) {
      setRevealed(false);
      setKept(undefined);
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
