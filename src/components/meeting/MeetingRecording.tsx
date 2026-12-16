import { useEffect, useState } from 'react';
import { Download, Loader2, Square } from 'lucide-react';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { supportsMeetingRecording } from '@/lib/meetings/recorder';
import { cn } from '@/lib/utils';
import { handOver, type MeetingRecording } from './useMeetingRecording';

import { t, tf } from '@/lib/i18n';

function Elapsed({ since }: { since: number }) {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    const tick = () => setSeconds(Math.max(0, Math.floor((Date.now() - since) / 1000)));
    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, [since]);
  const hours = Math.floor(seconds / 3600);
  const clock = `${String(Math.floor(seconds / 60) % 60).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
  return <span className="tabular-nums" dir="ltr">{hours ? `${hours}:${clock}` : clock}</span>;
}

/** In the meeting's top bar: on phones the button is its icon alone. */
const phoneIcon = 'h-11 rounded-xl max-sm:w-11 max-sm:px-0 max-sm:has-[>svg]:px-0';

function Dot({ className }: { className?: string }) {
  return <span aria-hidden="true" className={cn('size-2.5 shrink-0 rounded-full bg-red-600 motion-safe:animate-pulse', className)} />;
}

/** The host's Record button in the meeting's header. */
export function RecordButton({ recording, blocked = false }: {
  recording: MeetingRecording;
  /** While breakout rooms are open: a recording would need to see every room. */
  blocked?: boolean;
}) {
  const [open, setOpen] = useState(false);
  if (!supportsMeetingRecording()) return null;
  if (blocked && recording.status === 'idle') {
    return (
      <Button type="button" variant="outline" className={phoneIcon} disabled title={t('Close breakout rooms to record')}>
        <Dot className="motion-safe:animate-none" /><span className="max-sm:sr-only">{t('Record')}</span>
      </Button>
    );
  }
  if (recording.status === 'recording') {
    return (
      <Button type="button" variant="outline" className="h-11 rounded-xl border-red-600/40 text-red-700 dark:text-red-300"
        aria-label={t('Stop recording')} onClick={() => void recording.stop()}>
        <Square className="fill-current" /><span className="max-sm:sr-only">{t('Stop')}</span> <Elapsed since={recording.startedAt} />
      </Button>
    );
  }
  if (recording.status !== 'idle') {
    return (
      <Button type="button" variant="outline" className={phoneIcon} disabled>
        <Loader2 className="motion-safe:animate-spin" /><span className="max-sm:sr-only">{recording.status === 'saving' ? t('Saving…') : t('Record')}</span>
      </Button>
    );
  }
  return (
    <AlertDialog open={open} onOpenChange={setOpen}>
      <AlertDialogTrigger asChild>
        <Button type="button" variant="outline" className={phoneIcon}><Dot className="motion-safe:animate-none" /><span className="max-sm:sr-only">{t('Record')}</span></Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t('Record this meeting?')}</AlertDialogTitle>
          <AlertDialogDescription>{t('Everyone in the meeting sees that you are recording. The video is saved on this device only.')}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{t('Cancel')}</AlertDialogCancel>
          {/* Starts in this tap: the file picker and the room's sound need it. */}
          <AlertDialogAction onClick={() => { setOpen(false); void recording.start(); }}>{t('Start recording')}</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

/** On the stage for everyone while the meeting is recorded, in full screen too. The host can stop it here. */
export function RecordingBadge({ recording }: { recording: MeetingRecording }) {
  const { status, others } = recording;
  if (status === 'recording') {
    return (
      <button type="button" onClick={() => void recording.stop()} aria-label={t('Stop recording')} title={t('Stop recording')}
        className="absolute top-2 z-10 inline-flex h-8 items-center gap-2 rounded-full bg-black/70 px-3 text-xs font-semibold text-white shadow-sm backdrop-blur-sm start-2 hover:bg-black/85 focus-visible:ring-2 focus-visible:ring-white focus-visible:outline-none">
        <Dot /> {t('REC')} <Elapsed since={recording.startedAt} />
      </button>
    );
  }
  if (!others.length) return null;
  const label = others.length === 1 ? tf('{name} is recording', { name: others[0] }) : t('Recording');
  return (
    <p role="status" title={label}
      className="pointer-events-none absolute top-2 z-10 inline-flex h-8 max-w-[70%] items-center gap-2 rounded-full bg-black/70 px-3 text-xs font-semibold text-white shadow-sm backdrop-blur-sm start-2">
      <Dot /> <bdi className="truncate">{label}</bdi>
    </p>
  );
}

/** Where a phone's or tablet's recording is handed over once it ends. */
export function RecordingReady({ recording }: { recording: MeetingRecording }) {
  const { ready } = recording;
  return (
    <AlertDialog open={!!ready} onOpenChange={open => { if (!open) recording.clearReady(); }}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t('Recording ready')}</AlertDialogTitle>
          <AlertDialogDescription><bdi>{ready?.name}</bdi></AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{t('Close')}</AlertDialogCancel>
          <AlertDialogAction onClick={() => { if (ready?.file) void handOver(ready.file); }}>
            <Download /> {t('Save recording')}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
