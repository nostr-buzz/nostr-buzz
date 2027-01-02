import { Download, Loader2 } from 'lucide-react';

import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogMedia,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Progress } from '@/components/ui/progress';
import { t, tf } from '@/lib/i18n';

interface UpdateDialogProps {
  open: boolean;
  text: string;
  stage: 'none' | 'available' | 'downloading' | 'installing' | 'failed';
  /** Unknown until the download says how large it is. */
  percent?: number;
  /** On the button in place of "Update". */
  action?: string;
  onLater: () => void;
  onUpdate: () => void;
}

/** A new version of the installed app, on the computer and on Android: offered, then its progress. */
export function UpdateDialog({ open, text, stage, percent, action, onLater, onUpdate }: UpdateDialogProps) {
  const busy = stage === 'downloading' || stage === 'installing';
  const failed = stage === 'failed';
  return (
    <AlertDialog open={open} onOpenChange={(next) => { if (!next && !busy) onLater(); }}>
      {/* Focus lands on the dialog itself once its buttons give way to the progress. */}
      <AlertDialogContent size="sm" className="outline-none">
        <AlertDialogHeader>
          <AlertDialogMedia className="rounded-2xl bg-amber-400/15 text-amber-600 dark:text-amber-400">
            {busy ? <Loader2 className="animate-spin motion-reduce:animate-none" /> : <Download />}
          </AlertDialogMedia>
          <AlertDialogTitle>{t('New version available')}</AlertDialogTitle>
          <AlertDialogDescription>{failed ? t("The update didn't finish. Try again.") : text}</AlertDialogDescription>
        </AlertDialogHeader>

        {busy && (
          <div className="space-y-2" role="status" aria-live="polite">
            <Progress value={stage === 'installing' ? 100 : (percent ?? 0)} aria-label={t('Download progress')} />
            <p className="text-center text-xs text-muted-foreground tabular-nums">
              {stage === 'installing' ? t('Installing…')
                : percent === undefined ? t('Downloading…')
                  : tf('Downloading… {percent}%', { percent })}
            </p>
          </div>
        )}

        {!busy && (
          <AlertDialogFooter>
            <Button variant="outline" onClick={onLater}>{t('Later')}</Button>
            <Button onClick={onUpdate}>{failed ? t('Try again') : action ?? t('Update')}</Button>
          </AlertDialogFooter>
        )}
      </AlertDialogContent>
    </AlertDialog>
  );
}
