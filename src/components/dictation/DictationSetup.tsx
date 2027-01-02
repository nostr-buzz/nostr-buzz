import { AudioLines, Cloud, Download, LaptopMinimalCheck } from 'lucide-react';
import type { ReactNode } from 'react';

import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Progress } from '@/components/ui/progress';
import { useDictationSupport } from '@/hooks/useDictation';
import { useToast } from '@/hooks/useToast';
import { BEST_MODEL } from '@/lib/captions/models';
import { cancelDownload, type DictationEngine, downloadModel } from '@/lib/dictation/engine';
import { locale, t, tf } from '@/lib/i18n';

function Way({ icon, title, text, children }: { icon: ReactNode; title: string; text: string; children: ReactNode }) {
  return (
    <section className="space-y-3 rounded-2xl border p-4">
      <div className="flex gap-3">
        <span aria-hidden="true" className="mt-0.5 shrink-0 [&_svg]:size-5">{icon}</span>
        <div className="min-w-0 space-y-1">
          <h3 className="font-semibold">{title}</h3>
          <p className="text-sm text-muted-foreground">{text}</p>
        </div>
      </div>
      {children}
    </section>
  );
}

/** Before the first time: who writes down what is said. Only the person can choose to send their voice out. */
export function DictationSetup({ onClose, onStart }: { onClose: () => void; onStart: (engine: DictationEngine) => void }) {
  const { device, browser, model } = useDictationSupport();
  const { toast } = useToast();
  const percent = new Intl.NumberFormat(locale(), { style: 'percent' }).format(model.progress);
  const size = new Intl.NumberFormat(locale(), { style: 'unit', unit: 'megabyte', maximumFractionDigits: 0 }).format(BEST_MODEL.bytes / 1e6);
  const download = () => void downloadModel().catch((error: unknown) =>
    toast({ title: t('Could not download'), description: error instanceof Error ? error.message : undefined, variant: 'destructive' }));
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><AudioLines aria-hidden="true" className="size-5" /> {t('Speak instead of typing')}</DialogTitle>
          <DialogDescription>{t('In any language. You see the words before you send them.')}</DialogDescription>
        </DialogHeader>
        <DialogBody className="space-y-3">
          {device && (
            <Way icon={<LaptopMinimalCheck />} title={t('On this device')} text={t('Most exact. Your voice stays here.')}>
              {model.status === 'here' ? <Button type="button" className="w-full rounded-full" onClick={() => onStart('device')}>{t('Start')}</Button>
                : model.status === 'downloading' ? (
                  <div className="space-y-2" role="status">
                    <Progress value={model.progress * 100} aria-label={t('Downloading')} />
                    <div className="flex items-center justify-between gap-2 text-sm text-muted-foreground tabular-nums">
                      {model.progress < 1 ? `${t('Downloading')} ${percent}` : t('Getting ready…')}
                      <Button type="button" variant="ghost" size="sm" className="rounded-full pointer-coarse:h-11" onClick={cancelDownload}>{t('Cancel')}</Button>
                    </div>
                  </div>
                ) : <Button type="button" className="w-full rounded-full" onClick={download}><Download aria-hidden="true" /> {tf('Download once, {size}', { size })}</Button>}
            </Way>
          )}
          {browser && (
            <Way icon={<Cloud />} title={t("The browser's service")} text={t('No download. Your voice is sent to the maker of your browser, such as Google or Apple.')}>
              <Button type="button" variant={device ? 'outline' : 'default'} className="w-full rounded-full" onClick={() => onStart('browser')}>{t('Use this')}</Button>
            </Way>
          )}
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}
