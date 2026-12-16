import { type ReactNode, useState } from 'react';

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogBody,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { t } from '@/lib/i18n';

/**
 * Asks before a form with changes closes: a swipe down, a tap outside or Esc would lose them.
 * Route the dialog's own close through `close`, and render `prompt` next to the dialog.
 */
export function useDiscardPrompt(dirty: boolean, discard: () => void): { close: () => void; prompt: ReactNode } {
  const [asking, setAsking] = useState(false);
  const close = () => {
    if (dirty) setAsking(true);
    else discard();
  };
  const prompt = (
    <AlertDialog open={asking} onOpenChange={setAsking}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t('Discard changes?')}</AlertDialogTitle>
        </AlertDialogHeader>
        <AlertDialogBody>
          <AlertDialogDescription>{t('Your edits haven\'t been saved.')}</AlertDialogDescription>
        </AlertDialogBody>
        <AlertDialogFooter>
          <AlertDialogCancel>{t('Keep editing')}</AlertDialogCancel>
          <AlertDialogAction variant="destructive" onClick={() => {
            setAsking(false);
            discard();
          }}>{t('Discard')}</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
  return { close, prompt };
}
