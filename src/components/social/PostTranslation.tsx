import { useQuery } from '@tanstack/react-query';
import { Languages, Loader2 } from 'lucide-react';
import { useMemo, useState } from 'react';

import { language, t, tf } from '@/lib/i18n';
import { canTranslateOnDevice, languageName, needsTranslation, translatableText, translateOnDevice, webTranslateUrl } from '@/lib/translate';

type State =
  | { status: 'idle' | 'busy' | 'same' | 'web' }
  | { status: 'done'; text: string; from: string };

const link = 'inline-flex min-h-8 items-center gap-1.5 rounded text-sm font-medium text-amber-700 hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none dark:text-amber-400';

/** "Translate" under a post in another language; the translation shows under the original. */
export function PostTranslation({ text }: { text: string }) {
  const target = language();
  const source = useMemo(() => translatableText(text), [text]);
  const offered = useMemo(() => needsTranslation(source, target), [source, target]);
  const [state, setState] = useState<State>({ status: 'idle' });
  // Asked once for the whole app, and only when a post needs it.
  const { data: onDevice = false } = useQuery({
    queryKey: ['translate-on-device', target],
    queryFn: () => canTranslateOnDevice(target),
    enabled: offered,
    staleTime: Infinity,
    gcTime: Infinity,
  });
  if (!offered || state.status === 'same') return null;

  // Without on-device translation, a plain link: the text goes to Google only if it's followed.
  if (!onDevice || state.status === 'web') {
    return (
      <a href={webTranslateUrl(source, target)} target="_blank" rel="noopener noreferrer" className={`${link} mt-1`}>
        <Languages aria-hidden="true" className="size-4" />
        {state.status === 'web' ? t('Translate on the web') : t('Translate')}
      </a>
    );
  }

  const translate = async () => {
    setState({ status: 'busy' });
    try {
      const result = await translateOnDevice(source, target);
      if (!result) setState({ status: 'web' });
      else if (result.from === target) setState({ status: 'same' });
      else setState({ status: 'done', ...result });
    } catch {
      setState({ status: 'web' });
    }
  };

  if (state.status === 'done') {
    return (
      <div className="mt-2 border-s-2 border-primary/60 ps-3">
        <p dir="auto" className="text-[15px] leading-normal break-words whitespace-pre-wrap">{state.text}</p>
        <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-sm text-muted-foreground">
          <span>{tf('Translated from {language}', { language: languageName(state.from) })}</span>
          <span aria-hidden="true">·</span>
          <button type="button" className={link} onClick={() => setState({ status: 'idle' })}>{t('Hide')}</button>
        </p>
      </div>
    );
  }

  return (
    <button type="button" className={`${link} mt-1`} disabled={state.status === 'busy'} onClick={() => void translate()}>
      {state.status === 'busy' ? <Loader2 aria-hidden="true" className="size-4 motion-safe:animate-spin" /> : <Languages aria-hidden="true" className="size-4" />}
      {state.status === 'busy' ? t('Translating…') : t('Translate')}
    </button>
  );
}
