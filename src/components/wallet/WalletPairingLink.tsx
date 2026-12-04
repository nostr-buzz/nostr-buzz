import { Copy } from 'lucide-react';
import { type ReactNode, useState } from 'react';

import { Button } from '@/components/ui/button';
import { DialogBody, DialogClose, DialogFooter } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { QRCodeCanvas } from '@/components/ui/qrcode';

import { t } from '@/lib/i18n';
export function WalletPairingLink({ link, preparing = false, children }: { link?: string; preparing?: boolean; children: ReactNode }) {
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'manual'>('idle');

  async function copyLink() {
    if (!link) return;
    try {
      await navigator.clipboard.writeText(link);
      setCopyState('copied');
    } catch {
      setCopyState('manual');
    }
  }

  return (
    <>
      <DialogBody className="space-y-4">
        {children}
        {link && !preparing && <div role="img" aria-label={t('Private wallet connection QR code')} className="mx-auto w-fit max-w-full rounded-xl bg-white p-3">
          <QRCodeCanvas value={link} size={256} />
        </div>}
        <p role="status" className="text-sm empty:hidden">
          {copyState === 'copied' && t('Link copied.')}
          {copyState === 'manual' && t('Clipboard unavailable. Select the link below and copy it manually.')}
        </p>
        {link && copyState === 'manual' && (
          <Input
            readOnly
            value={link}
            aria-label={t('Private connection link')}
            dir="ltr"
            spellCheck={false}
            onFocus={(event) => event.currentTarget.select()}
          />
        )}
      </DialogBody>
      <DialogFooter className="flex-row [&>button]:flex-1">
        {link && <Button autoFocus disabled={preparing} className="h-11 w-full rounded-full" onClick={copyLink}>
          <Copy /> {t('Copy link')}
        </Button>}
        <DialogClose asChild>
          <Button variant="outline" className="h-11 rounded-full">{t('Done')}</Button>
        </DialogClose>
      </DialogFooter>
    </>
  );
}
