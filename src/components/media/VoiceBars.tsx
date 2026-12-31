import { SendHorizontal, Square, Trash2 } from 'lucide-react';
import type { ReactNode } from 'react';

import { AudioPlayer } from '@/components/media/AudioPlayer';
import { Button } from '@/components/ui/button';
import { LIVE_BARS, MAX_VOICE_SECONDS, type VoiceRecording } from '@/hooks/useVoiceRecorder';
import { t } from '@/lib/i18n';
import { decodeWaveform } from '@/lib/media/waveform';
import { cn } from '@/lib/utils';

/** The microphone's loudness right now, the newest bar at the end. */
function LiveBars({ levels }: { levels: number[] }) {
  const padded = [...Array.from({ length: Math.max(0, LIVE_BARS - levels.length) }, () => 0), ...levels.slice(-LIVE_BARS)];
  return (
    <span aria-hidden="true" className="flex h-7 min-w-0 flex-1 items-center justify-end gap-0.5 overflow-hidden">
      {padded.map((level, index) => (
        <span
          key={index}
          className="w-[3px] shrink-0 rounded-full bg-red-500/80 transition-[height] duration-75 motion-reduce:transition-none"
          style={{ height: `${Math.round(12 + 88 * level)}%` }}
        />
      ))}
    </span>
  );
}

/** Recording now: cancel it, stop to listen, or send at once. */
export function VoiceRecordingBar({
  seconds,
  live,
  starting,
  onCancel,
  onStop,
  onSend,
  max = MAX_VOICE_SECONDS,
  extra,
}: {
  seconds: number;
  live: number[];
  starting: boolean;
  onCancel: () => void;
  onStop: () => void;
  onSend: () => void;
  /** Longest recording, in seconds. */
  max?: number;
  /** A choice about the message, before Send. */
  extra?: ReactNode;
}) {
  const time = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
  const nearLimit = max - seconds <= 15;
  return (
    <div className="flex items-center gap-1 md:gap-1.5">
      <Button variant="ghost" size="icon" className="size-11 shrink-0 rounded-full text-destructive hover:text-destructive" aria-label={t('Cancel recording')} onClick={onCancel}>
        <Trash2 className="size-5" />
      </Button>
      <div className="flex min-h-11 min-w-0 flex-1 items-center gap-3 rounded-3xl border bg-card ps-4 pe-1 shadow-sm">
        <span className="size-2.5 shrink-0 rounded-full bg-red-500 motion-safe:animate-pulse" aria-hidden="true" />
        <span role="status" aria-live="polite" className={cn('font-medium tabular-nums', nearLimit && 'text-destructive')}>
          <span className="sr-only">{starting ? t('Starting…') : t('Recording')} </span>
          {time}
        </span>
        {starting ? <span className="flex-1 truncate text-sm text-muted-foreground">{t('Starting…')}</span> : <LiveBars levels={live} />}
        <Button variant="ghost" size="icon" className="size-9 shrink-0 rounded-full" aria-label={t('Stop and listen')} disabled={starting} onClick={onStop}>
          <Square className="size-3.5 fill-current" />
        </Button>
        {extra}
      </div>
      <Button size="icon" className="size-11 shrink-0 rounded-full" aria-label={t('Send voice message')} disabled={starting} onClick={onSend}>
        <SendHorizontal className="size-5" />
      </Button>
    </div>
  );
}

/** Listen to a recording before sending it. */
export function VoiceReviewBar({ recording, onCancel, onSend }: { recording: VoiceRecording; onCancel: () => void; onSend: () => void }) {
  const shape = decodeWaveform(recording.voice.waveform, String(recording.voice.duration));
  return (
    <div className="flex items-center gap-1 md:gap-1.5">
      <Button variant="ghost" size="icon" className="size-11 shrink-0 rounded-full text-destructive hover:text-destructive" aria-label={t('Delete recording')} onClick={onCancel}>
        <Trash2 className="size-5" />
      </Button>
      <div className="min-w-0 flex-1 rounded-3xl border bg-card px-2 py-1.5 shadow-sm">
        <AudioPlayer src={recording.url} waveform={shape} seed={recording.url} className="w-full" />
      </div>
      <Button size="icon" className="size-11 shrink-0 rounded-full" aria-label={t('Send voice message')} onClick={onSend}>
        <SendHorizontal className="size-5" />
      </Button>
    </div>
  );
}
