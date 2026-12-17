import { useQuery } from '@tanstack/react-query';
import { useId } from 'react';
import { Captions, Languages, ScanSearch } from 'lucide-react';
import { Combobox, type ComboboxOption } from '@/components/ui/combobox';
import { useChatSettings } from '@/hooks/useChatSettings';
import { CAPTION_LANGUAGES, captionLanguage, type CaptionLanguage } from '@/lib/captions/languages';
import { canTranslatePair, pairTranslator } from '@/lib/translate';
import { cn } from '@/lib/utils';
import type { CaptionLine, CaptionsState } from './useLiveCaptions';

import { language as appLanguage, t, tf } from '@/lib/i18n';

type Spoken = CaptionLanguage | '' | 'auto';

/** Each language under its own name, found by its code and its English or app-language name too. */
function languageOptions(): ComboboxOption<CaptionLanguage>[] {
  let names: Intl.DisplayNames[] = [];
  try {
    names = [new Intl.DisplayNames([appLanguage()], { type: 'language' }), new Intl.DisplayNames(['en'], { type: 'language' })];
  } catch {
    // Searching by the languages' own names still works.
  }
  return (Object.entries(CAPTION_LANGUAGES) as [CaptionLanguage, string][]).map(([code, name]) => ({
    value: code,
    label: name,
    keywords: [code, ...names.map(list => list.of(code) ?? '')],
  }));
}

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
  const languages = languageOptions();
  // A choice is a tap: the moment the browser allows a translation model to download.
  const prepare = (from: Spoken, to: string) => {
    const said = captionLanguage(from);
    if (said !== 'auto' && to && said !== to) void pairTranslator(said, to);
  };
  return (
    <div className="grid gap-3">
      <div className="grid gap-1.5">
        <label htmlFor={spokenId} className="text-sm font-medium">{t('Spoken language')}</label>
        <Combobox<Spoken> id={spokenId} value={spoken} icon={<Languages />} searchPlaceholder={t('Search languages')}
          options={[
            { value: '', label: t('Same as app') },
            { value: 'auto', label: t('Detect'), icon: <ScanSearch /> },
            ...languages,
          ]}
          onValueChange={value => {
            updateSettings({ captionLanguage: value });
            prepare(value, target);
          }} />
      </div>
      <div className="grid gap-1.5">
        <label htmlFor={targetId} className="text-sm font-medium">{t('Translate to')}</label>
        <Combobox<CaptionLanguage | ''> id={targetId} value={target} icon={<Languages />} searchPlaceholder={t('Search languages')}
          options={[{ value: '', label: t('Don’t translate') }, ...languages]}
          onValueChange={value => {
            updateSettings({ captionTranslate: value });
            prepare(spoken, value);
          }} />
        {target && said !== target && !translates && (
          <p className="text-xs text-muted-foreground">{t('This browser can’t translate into this language. Captions stay as spoken.')}</p>
        )}
      </div>
    </div>
  );
}
