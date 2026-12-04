import { MoreVertical, PlusSquare, Share } from 'lucide-react';
import type { ReactNode } from 'react';

import { BeeMark } from '@/components/brand/Brand';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { isIOS } from '@/lib/push/client';

import { t } from '@/lib/i18n';
/**
 * How to install the app where the browser has no install prompt of its own
 * (Safari on iPhone and iPad, and browsers that hide the option in a menu).
 */
export function InstallHelpDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const ios = isIOS();
  const tapShare = t("Tap {share} in Safari's toolbar.").split('{share}');
  const chooseAdd = t('Choose {add}.').split('{add}');
  const chooseInstall = t('Choose {install} or {add}.').split(/\{\w+\}/);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader className="items-center text-center sm:text-center">
          <BeeMark className="size-16" />
          <DialogTitle className="font-display text-xl">{t('Install nostr.buzz')}</DialogTitle>
          <DialogDescription>{t('Full screen, on your home screen, with notifications.')}</DialogDescription>
        </DialogHeader>
        <DialogBody>
          <ol className="space-y-3">
            {ios ? (
              <>
                <Step number={1} icon={<Share className="size-5" />}>
                  {tapShare[0]}<b>{t('Share')}</b>{tapShare[1]}
                </Step>
                <Step number={2} icon={<PlusSquare className="size-5" />}>
                  {chooseAdd[0]}<b>{t('Add to Home Screen')}</b>{chooseAdd[1]}
                </Step>
                <Step number={3}>
                  {t('Open it from your home screen.')}
                </Step>
              </>
            ) : (
              <>
                <Step number={1} icon={<MoreVertical className="size-5" />}>
                  {t('Open your browser\'s menu.')}
                </Step>
                <Step number={2} icon={<PlusSquare className="size-5" />}>
                  {chooseInstall[0]}<b>{t('Install app')}</b>{chooseInstall[1]}<b>{t('Add to Home screen')}</b>{chooseInstall[2]}
                </Step>
              </>
            )}
          </ol>
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}

function Step({ number, icon, children }: { number: number; icon?: ReactNode; children: ReactNode }) {
  return (
    <li className="flex items-center gap-3 rounded-xl bg-muted px-3 py-3">
      <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-primary text-sm font-bold text-primary-foreground">{number}</span>
      <span className="min-w-0 flex-1">{children}</span>
      {icon && <span className="shrink-0 text-muted-foreground">{icon}</span>}
    </li>
  );
}
