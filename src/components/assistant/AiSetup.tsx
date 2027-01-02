import { Download, Loader2, Sparkles } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Progress } from '@/components/ui/progress';
import { useAi } from '@/hooks/useAi';
import { useToast } from '@/hooks/useToast';
import { prepareAi } from '@/lib/ai/model';
import { locale, t } from '@/lib/i18n';

/** Before the first use: the browser downloads its model once, after a click. */
export function AiSetup() {
  const { status, progress } = useAi();
  const { toast } = useToast();
  const busy = progress !== undefined;
  const start = () => void prepareAi().catch((error: unknown) =>
    toast({ title: t('Could not download'), description: error instanceof Error ? error.message : undefined, variant: 'destructive' }));
  return (
    <div className="flex flex-col items-center gap-4 px-4 py-8 text-center">
      <span className="grid size-16 place-items-center rounded-full bg-primary text-primary-foreground"><Sparkles aria-hidden="true" className="size-8" /></span>
      <div className="space-y-2">
        <h3 className="text-xl font-bold">{t('An assistant on your computer')}</h3>
        <p className="text-balance text-muted-foreground">{t('It runs in your browser. What you ask stays on this device.')}</p>
      </div>
      {busy ? (
        <div className="w-full max-w-64 space-y-2" role="status">
          <Progress value={progress * 100} aria-label={t('Downloading')} />
          <p className="text-sm text-muted-foreground tabular-nums">
            {progress < 1 ? `${t('Downloading')} ${new Intl.NumberFormat(locale(), { style: 'percent' }).format(progress)}` : t('Getting ready…')}
          </p>
        </div>
      ) : (
        <>
          <Button size="lg" className="rounded-full" onClick={start}>
            {status === 'downloading' ? <Loader2 aria-hidden="true" className="motion-safe:animate-spin" /> : <Download aria-hidden="true" />} {t('Download')}
          </Button>
          <p className="text-sm text-muted-foreground">{t('One time, a few GB. Use Wi-Fi.')}</p>
        </>
      )}
    </div>
  );
}
