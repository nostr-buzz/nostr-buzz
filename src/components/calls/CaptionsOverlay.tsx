import { useId } from 'react';
import { Captions } from 'lucide-react';
import { CAPTION_LANGUAGES, type CaptionLanguage } from '@/lib/captions/languages';
import { cn } from '@/lib/utils';
import type { CaptionLine, CaptionsState } from './useLiveCaptions';

import { t, tf } from '@/lib/i18n';

// Long sentences show their end, where the words are coming in.
const LONGEST = 160;
const tail = (text: string) => text.length > LONGEST ? `…${text.slice(-LONGEST).replace(/^\S*\s/, '')}` : text;

/** What the other people say, as text over the bottom of the picture. */
export function CaptionsOverlay({ state, progress, lines, className }: {
  state: CaptionsState;
  progress: number;
  lines: CaptionLine[];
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
      {lines.length > 0 && (
        <div aria-hidden className="grid max-w-2xl gap-1 rounded-xl bg-black/75 px-4 py-2.5 text-lg leading-snug text-white shadow-lg backdrop-blur-sm">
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

/** Which language people speak, for the captions. */
export function CaptionLanguagePicker({ value, onChange }: {
  value: CaptionLanguage | '';
  onChange: (language: CaptionLanguage | '') => void;
}) {
  const id = useId();
  return (
    <div className="grid gap-1.5">
      <label htmlFor={id} className="text-sm font-medium">{t('Caption language')}</label>
      <select id={id} value={value} onChange={event => onChange(event.target.value as CaptionLanguage | '')}
        className="min-h-11 w-full rounded-md border bg-background px-2 text-sm text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
        <option value="">{t('Same as app')}</option>
        {Object.entries(CAPTION_LANGUAGES).map(([code, name]) => <option key={code} value={code} lang={code}>{name}</option>)}
      </select>
    </div>
  );
}
