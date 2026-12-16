import { useState } from 'react';
import { Download, ScrollText, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { cn } from '@/lib/utils';
import { dropTranscript, saveTranscript, useKeptTranscript, type Transcript } from './useMeetingTranscript';

import { locale, t } from '@/lib/i18n';

const clock = (at: number) => new Date(at).toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' });
// The same function each time, so React calls it once as the list opens, not on every new line.
const toEnd = (node: HTMLDivElement | null) => { if (node) node.scrollTop = node.scrollHeight; };

/** Saves the transcript as a text file: on a phone through the share sheet. */
export function SaveTranscript({ transcript, className }: { transcript: Transcript; className?: string }) {
  return (
    <Button type="button" variant="outline" className={cn('h-11 rounded-xl', className)} onClick={() => void saveTranscript(transcript)}>
      <Download /> {t('Save transcript')}
    </Button>
  );
}

/** In the meeting's header once live captions have written something: what was said so far. */
export function TranscriptButton({ transcript }: { transcript: Transcript }) {
  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button type="button" variant="outline" className="h-11 rounded-xl max-sm:w-11 max-sm:has-[>svg]:px-0"><ScrollText /><span className="max-sm:sr-only">{t('Transcript')}</span></Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('Transcript')}</DialogTitle>
          <DialogDescription>{t('Written by live captions on this device.')}</DialogDescription>
        </DialogHeader>
        {/* The newest at the bottom, in view: the list opens scrolled to its end. */}
        <DialogBody ref={toEnd} className="max-h-[60dvh] overflow-y-auto">
          <ol className="space-y-3">
            {transcript.lines.map((line, index) => (
              <li key={`${line.at}:${index}`} className="grid gap-0.5">
                <span className="text-xs text-muted-foreground">
                  <span dir="ltr" className="tabular-nums">{clock(line.at)}</span>
                  {line.speaker && <> · <bdi className="font-semibold text-foreground">{line.speaker}</bdi></>}
                </span>
                <span dir="auto" className="text-base">{line.text}</span>
                {line.original && <span dir="auto" className="text-sm text-muted-foreground">{line.original}</span>}
              </li>
            ))}
          </ol>
        </DialogBody>
        <DialogFooter><SaveTranscript transcript={transcript} /></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** In the lobby after the meeting ended or dropped, while its transcript is still on this device. */
export function KeptTranscript({ meeting }: { meeting: string }) {
  const transcript = useKeptTranscript(meeting);
  const [saved, setSaved] = useState(false);
  if (!transcript) return null;
  return (
    <section aria-label={t('Transcript')} className="mt-6 flex flex-wrap items-center gap-3 rounded-2xl border bg-card p-4 text-card-foreground shadow-sm sm:p-5">
      <ScrollText aria-hidden="true" className="size-6 shrink-0 text-muted-foreground" />
      <p className="min-w-0 flex-1 font-medium">{t('This meeting’s transcript is still on this device.')}</p>
      <div className="flex items-center gap-2">
        <Button type="button" className="h-11 rounded-xl" onClick={() => { setSaved(true); void saveTranscript(transcript); }}>
          <Download /> {t('Save transcript')}
        </Button>
        <Button type="button" variant="ghost" size="icon" className="size-11 rounded-xl" aria-label={saved ? t('Close') : t('Discard')} title={saved ? t('Close') : t('Discard')}
          onClick={dropTranscript}>
          <X />
        </Button>
      </div>
    </section>
  );
}
