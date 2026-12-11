import { useQuery } from '@tanstack/react-query';
import { useId } from 'react';
import { Captions } from 'lucide-react';
import { useChatSettings } from '@/hooks/useChatSettings';
import { CAPTION_LANGUAGES, captionLanguage, type CaptionLanguage } from '@/lib/captions/languages';
import { canTranslatePair, pairTranslator } from '@/lib/translate';
import { cn } from '@/lib/utils';
import type { CaptionLine, CaptionsState } from './useLiveCaptions';

import { t, tf } from '@/lib/i18n';

// Long sentences show their end, where the words are coming in.
const LONGEST = 160;
const tail = (text: string) => text.length > LONGEST ? `…${text.slice(-LONGEST).replace(/^\S*\s/, '')}` : text;

/** What the other people say, as text over the bottom of the picture. */
export function CaptionsOverlay({ state, progress, lines, waiting, className }: {
  state: CaptionsState;
  progress: number;
  lines: CaptionLine[];
  /** A translation waits for a tap. */
  waiting?: boolean;
  className?: string;
}) {
  if (state === 'loading') {
    const percent = Math.round(progress * 100);
    return (
      <div className={cn('pointer-events-none flex justify-center', className)}>
        <p role="status" className="flex items-center gap-2 rounded-full bg-black/75 px-3 py-1.5 text-sm text-white shadow-lg backdrop-blur-sm">
          <Captions className="size-4 shrink-0" aria-hidden />
          {percent > 0 && percent < 100 ? tf('Getting captions ready… {n}%', { n: percent }) : t('Getting captions ready…')}
        </p>
      </div>
    );
  }
  if (state !== 'on') return null;
  const finals = lines.filter(line => line.final);
  return (
    <div className={cn('pointer-events-none flex justify-center', className)}>
      {/* Screen readers hear each sentence once, when it is complete. */}
      <div className="sr-only" role="log" aria-live="polite" aria-label={t('Live captions')}>
        {finals.map(line => <p key={line.id}>{line.speaker ? `${line.speaker}: ${line.text}` : line.text}</p>)}
      </div>
      {(lines.length > 0 || waiting) && (
        <div aria-hidden className="grid max-w-2xl gap-1 rounded-xl bg-black/75 px-4 py-2.5 text-lg leading-snug text-white shadow-lg backdrop-blur-sm">
          {waiting && <p className="text-sm text-white/80">{t('Tap to start translating')}</p>}
          {lines.map(line => (
            <p key={line.id} dir="auto" className={cn('break-words', !line.final && 'text-white/85')}>
              {line.speaker && <span className="me-1.5 font-semibold text-honey">{line.speaker}</span>}
              {tail(line.text)}
            </p>
          ))}
        </div>
      )}
    </div>
  );
}

/** Which language people speak, and which one to show the captions in. Saved on this device. */
export function CaptionChoices() {
  const { settings: { captionLanguage: spoken, captionTranslate: target }, updateSettings } = useChatSettings();
  const said = captionLanguage(spoken);
  const { data: translates = true } = useQuery({
    queryKey: ['caption-translation', said, target],
    queryFn: () => canTranslatePair(said === 'auto' ? undefined : said, target),
    enabled: !!target && said !== target,
    staleTime: Infinity,
  });
  const spokenId = useId();
  const targetId = useId();
  const select = 'min-h-11 w-full rounded-md border bg-background px-2 text-sm text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none';
  const languages = Object.entries(CAPTION_LANGUAGES).map(([code, name]) => <option key={code} value={code} lang={code}>{name}</option>);
  // A choice is a tap: the moment the browser allows a translation model to download.
  const prepare = (from: string, to: string) => {
    const said = captionLanguage(from as CaptionLanguage | '' | 'auto');
    if (said !== 'auto' && to && said !== to) void pairTranslator(said, to);
  };
  return (
    <div className="grid gap-3">
      <div className="grid gap-1.5">
        <label htmlFor={spokenId} className="text-sm font-medium">{t('Spoken language')}</label>
        <select id={spokenId} value={spoken} className={select} onChange={event => {
          const value = event.target.value as CaptionLanguage | '' | 'auto';
          updateSettings({ captionLanguage: value });
          prepare(value, target);
        }}>
          <option value="">{t('Same as app')}</option>
          <option value="auto">{t('Detect')}</option>
          {languages}
        </select>
      </div>
      <div className="grid gap-1.5">
        <label htmlFor={targetId} className="text-sm font-medium">{t('Translate to')}</label>
        <select id={targetId} value={target} className={select} onChange={event => {
          const value = event.target.value as CaptionLanguage | '';
          updateSettings({ captionTranslate: value });
          prepare(spoken, value);
        }}>
          <option value="">{t('Don’t translate')}</option>
          {languages}
        </select>
        {target && said !== target && !translates && (
          <p className="text-xs text-muted-foreground">{t('This browser can’t translate into this language. Captions stay as spoken.')}</p>
        )}
      </div>
    </div>
  );
}
