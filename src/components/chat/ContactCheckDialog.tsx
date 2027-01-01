import { ScanLine, ShieldCheck } from 'lucide-react';
import { useMemo, useState } from 'react';

import { QrScanner } from '@/components/QrScanner';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { QRCodeCanvas } from '@/components/ui/qrcode';
import { useContactNote } from '@/hooks/useContactNote';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useToast } from '@/hooks/useToast';
import { codeGroups, compareQr, contactCode, contactQr } from '@/lib/contactCheck';
import { setContactChecked } from '@/lib/contactNotes';
import { hapticTick } from '@/lib/haptics';
import { locale, t, tf } from '@/lib/i18n';

/** The code two people compare to be sure who they are talking to. Mounted only while open. */
export function ContactCheckDialog({ pubkey, name, onClose }: { pubkey: string; name: string; onClose: () => void }) {
  const { user } = useCurrentUser();
  const { toast } = useToast();
  const checked = useContactNote(pubkey)?.checked;
  const [scanning, setScanning] = useState(false);
  const me = user?.pubkey;
  const code = useMemo(() => (me ? contactCode(me, pubkey) : ''), [me, pubkey]);
  if (!me) return null;

  const mark = (on: boolean) => {
    try {
      setContactChecked(me, pubkey, on);
      if (on) hapticTick();
    } catch {
      toast({ title: t('Could not save'), variant: 'destructive' });
    }
  };

  const onText = (text: string) => {
    const result = compareQr(text, code);
    if (result === 'other') return t('This is not a contact check code.');
    if (result === 'different') return tf('The codes are different. This may not be {name}.', { name });
    mark(true);
    setScanning(false);
  };

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      {scanning ? (
        <DialogContent flush className="flex h-[min(44rem,calc(100dvh-2rem))] flex-col gap-0 overflow-hidden sm:max-w-md">
          <DialogHeader className="border-b px-5 pt-5 pb-4">
            <DialogTitle>{t('Scan their code')}</DialogTitle>
            <DialogDescription>{t('They open Contact check in their chat with you.')}</DialogDescription>
          </DialogHeader>
          <QrScanner onText={onText} />
          <DialogFooter className="px-4 py-4">
            <Button variant="outline" onClick={() => setScanning(false)}>{t('Back')}</Button>
          </DialogFooter>
        </DialogContent>
      ) : (
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{t('Contact check')}</DialogTitle>
            <DialogDescription>{tf('Compare this code with {name} in person or on a call. The same code means nobody is in between.', { name })}</DialogDescription>
          </DialogHeader>
          <DialogBody className="space-y-4">
            <div className="mx-auto w-fit max-w-full rounded-2xl bg-white p-3 ring-1 ring-black/5">
              <QRCodeCanvas value={contactQr(code)} size={176} />
            </div>
            <ol dir="ltr" aria-label={t('Code')} className="mx-auto grid w-fit grid-cols-4 gap-x-4 gap-y-1.5 font-mono text-lg tabular-nums select-text">
              {codeGroups(code).map((group, index) => <li key={index}>{group}</li>)}
            </ol>
            {checked !== undefined && (
              <p role="status" className="flex items-center justify-center gap-2 font-medium text-emerald-700 dark:text-emerald-400">
                <ShieldCheck aria-hidden="true" className="size-5 shrink-0" />
                {tf('Checked on {date}', { date: new Intl.DateTimeFormat(locale(), { dateStyle: 'medium' }).format(checked) })}
              </p>
            )}
          </DialogBody>
          <DialogFooter>
            {checked !== undefined ? (
              <>
                <Button variant="outline" onClick={() => mark(false)}>{t('Remove check')}</Button>
                <Button onClick={onClose}>{t('Done')}</Button>
              </>
            ) : (
              <>
                <Button variant="outline" onClick={() => mark(true)}>{t('The codes match')}</Button>
                <Button onClick={() => setScanning(true)}><ScanLine />{t('Scan their code')}</Button>
              </>
            )}
          </DialogFooter>
        </DialogContent>
      )}
    </Dialog>
  );
}
