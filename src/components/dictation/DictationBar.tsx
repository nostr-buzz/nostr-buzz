import { Check, Languages, Loader2, ScanSearch } from 'lucide-react';
import { useEffect, useEffectEvent, useMemo, useRef } from 'react';

import { DictationSetup } from '@/components/dictation/DictationSetup';
import { Button } from '@/components/ui/button';
import { Combobox } from '@/components/ui/combobox';
import type { DictationControl } from '@/hooks/useDictation';
import { ownLanguages, spokenLanguages } from '@/lib/dictation/languages';
import { t } from '@/lib/i18n';
import { cn } from '@/lib/utils';

const BARS = [0.55, 0.85, 1, 0.75, 0.5];

/** Moves with the voice, so it is seen that the microphone hears. */
function Voice({ level, on }: { level: () => number | undefined; on: boolean }) {
  const root = useRef<HTMLSpanElement>(null);
  const read = useEffectEvent(level);
  useEffect(() => {
    if (!on) return;
    let frame = 0;
    let shown = 0;
    const draw = (time: number) => {
      const now = read();
      // Where the loudness is not known, it only breathes.
      shown += ((now ?? 0.35 + 0.2 * Math.sin(time / 260)) - shown) * 0.25;
      [...root.current?.children ?? []].forEach((bar, index) => {
        (bar as HTMLElement).style.transform = `scaleY(${Math.max(0.16, Math.min(1, shown * BARS[index] * 1.4))})`;
      });
      frame = requestAnimationFrame(draw);
    };
    frame = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(frame);
  }, [on]);
  return (
    <span ref={root} aria-hidden="true" className="flex h-6 shrink-0 items-center gap-0.5">
      {BARS.map((_, index) => <span key={index} className="h-full w-[3px] rounded-full bg-red-500" style={{ transform: 'scaleY(0.16)' }} />)}
    </span>
  );
}

/** While the person speaks: what is heard now, in which language, and Done. Finished sentences are in the field already. */
export function DictationBar({ dictation, className }: { dictation: DictationControl; className?: string }) {
  const { active, phase, partial, engine, language, choosing } = dictation;
  const words = useRef<HTMLParagraphElement>(null);
  const auto = engine === 'device';
  const options = useMemo(() => active ? [
    ...(auto ? [{ value: 'auto', label: t('Any language'), icon: <ScanSearch /> }] : []),
    ...spokenLanguages(),
  ] : [], [active, auto]);

  // Escape is Done here, before it closes the window the field is in.
  const stop = useEffectEvent(dictation.stop);
  useEffect(() => {
    if (!active) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || (event.target instanceof Element && event.target.closest('[data-slot=combobox-content]'))) return;
      event.preventDefault();
      event.stopPropagation();
      stop();
    };
    window.addEventListener('keydown', onKey, { capture: true });
    return () => window.removeEventListener('keydown', onKey, { capture: true });
  }, [active]);
  // The newest words stay in view.
  useEffect(() => { if (words.current) words.current.scrollTop = words.current.scrollHeight; }, [partial]);

  return (
    <>
      {choosing && <DictationSetup onClose={() => dictation.setChoosing(false)} onStart={dictation.choose} />}
      {active && (
        <div role="group" aria-label={t('Dictation')} className={cn('flex min-h-12 items-center gap-3 rounded-3xl border bg-card py-1 ps-4 pe-1 shadow-sm', className)}>
          {phase === 'starting' || phase === 'ending'
            ? <Loader2 aria-hidden="true" className="size-5 shrink-0 text-muted-foreground motion-safe:animate-spin" />
            : <Voice level={dictation.level} on={phase === 'listening'} />}
          <div className="min-w-0 flex-1">
            <p role="status" className={cn('truncate text-muted-foreground', partial && 'sr-only')}>
              {phase === 'starting' ? t('Starting…') : phase === 'ending' ? t('Writing it down…') : t('Speak now')}
            </p>
            {partial && <p ref={words} dir="auto" aria-hidden="true" className="line-clamp-none max-h-12 overflow-hidden leading-6 wrap-anywhere">{partial}</p>}
          </div>
          <Combobox size="sm" align="end" aria-label={t('Spoken language')} title={t('Spoken language')} icon={<Languages />} disabled={phase === 'ending'}
            value={options.some((option) => option.value === language) ? language : ownLanguages()[0]} onValueChange={dictation.setLanguage} options={options}
            className={cn('w-auto max-w-32 shrink-0 rounded-full border-transparent bg-transparent shadow-none pointer-coarse:h-11 dark:bg-transparent',
              // On a phone the words need the room: only the picture of it stays.
              'max-sm:[&>span:not([aria-hidden])]:sr-only max-sm:[&>svg]:hidden')} contentClassName="w-64" />
          <Button type="button" size="icon" className="size-10 shrink-0 rounded-full pointer-coarse:size-11" aria-label={t('Done')} title={t('Done')} disabled={phase === 'ending'}
            onMouseDown={(event) => event.preventDefault()} onClick={dictation.stop}>
            <Check className="size-5" />
          </Button>
        </div>
      )}
    </>
  );
}
