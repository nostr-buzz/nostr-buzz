import { useState } from 'react';
import { Captions, Loader2 } from 'lucide-react';
import { useChatSettings } from '@/hooks/useChatSettings';
import { cn } from '@/lib/utils';

import { t, tf } from '@/lib/i18n';

type Shown = { status: 'idle' } | { status: 'working'; progress: number } | { status: 'done'; text: string } | { status: 'failed' };

// What was already written down this session, so scrolling away and back keeps it.
const written = new Map<string, string>();

/** "Show text" under a voice message: its words, written down on this device by the speech model. */
export function VoiceText({ src, id, className }: { src: string; id: string; className?: string }) {
  const { settings: { callDataSaver } } = useChatSettings();
  const [shown, setShown] = useState<Shown>(() => {
    const text = written.get(id);
    return text === undefined ? { status: 'idle' } : { status: 'done', text };
  });
  const [open, setOpen] = useState(shown.status === 'done');

  const run = async () => {
    setOpen(true);
    setShown({ status: 'working', progress: 0 });
    try {
      const { decodeSpeech, transcribe } = await import('@/lib/captions/transcriber');
      const audio = await decodeSpeech(await (await fetch(src)).blob());
      const { text } = await transcribe(audio, {
        language: 'auto', gpu: !callDataSaver,
        progress: share => setShown(previous => previous.status === 'working' ? { status: 'working', progress: share } : previous),
      });
      written.set(id, text);
      setShown({ status: 'done', text });
    } catch {
      setShown({ status: 'failed' });
    }
  };

  const button = 'inline-flex min-h-8 items-center gap-1.5 self-start rounded-full px-2 text-xs font-medium opacity-80 hover:bg-black/5 hover:opacity-100 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:opacity-60 dark:hover:bg-white/10 pointer-coarse:min-h-11';
  if (shown.status === 'idle' || (shown.status === 'done' && !open)) {
    return (
      <button type="button" className={cn(button, className)} onClick={() => (shown.status === 'done' ? setOpen(true) : void run())}>
        <Captions className="size-4" aria-hidden />
        {t('Show text')}
      </button>
    );
  }
  if (shown.status === 'working') {
    const percent = Math.round(shown.progress * 100);
    return (
      <p role="status" className={cn('flex min-h-8 items-center gap-1.5 px-2 text-xs opacity-80', className)}>
        <Loader2 className="size-4 motion-safe:animate-spin" aria-hidden />
        {percent > 0 && percent < 100 ? tf('Getting ready… {n}%', { n: percent }) : t('Writing it down…')}
      </p>
    );
  }
  if (shown.status === 'failed') {
    return (
      <button type="button" className={cn(button, className)} onClick={() => void run()}>
        <Captions className="size-4" aria-hidden />
        {t('Couldn’t write it down. Try again')}
      </button>
    );
  }
  return (
    <div className={cn('grid max-w-72 gap-1 px-2', className)}>
      <p dir="auto" className={cn('whitespace-pre-wrap break-words text-sm', !shown.text && 'italic opacity-75')}>
        {shown.text || t('No words heard')}
      </p>
      <button type="button" className={cn(button, '-ms-2')} onClick={() => setOpen(false)}>{t('Hide text')}</button>
    </div>
  );
}
