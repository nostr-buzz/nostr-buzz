import { Loader2, RotateCcw, SendHorizontal, SwitchCamera, Trash2, Volume2, VolumeX } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { MAX_VIDEO_NOTE_SECONDS, useVideoNoteRecorder, type VideoNoteRecording } from '@/hooks/useVideoNoteRecorder';
import { formatClock as clock } from '@/lib/format';
import { t } from '@/lib/i18n';
import { cn } from '@/lib/utils';

const RING = 2 * Math.PI * 48;

/** The live camera; the front one is shown like a mirror. */
function LiveCamera({ stream, mirrored }: { stream: MediaStream; mirrored: boolean }) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const video = ref.current;
    if (!video) return;
    video.srcObject = stream;
    void video.play().catch(() => undefined);
    return () => {
      video.srcObject = null;
    };
  }, [stream]);
  return <video ref={ref} muted playsInline autoPlay aria-hidden="true" className={cn('size-full object-cover', mirrored && '-scale-x-100')} />;
}

/** The recording before it is sent, looping; a tap turns its sound on or off. */
function Recorded({ url }: { url: string }) {
  const ref = useRef<HTMLVideoElement>(null);
  const [sound, setSound] = useState(false);
  useEffect(() => {
    if (ref.current) ref.current.muted = !sound;
  }, [sound]);
  return (
    <button type="button" aria-pressed={sound} aria-label={sound ? t('Turn sound off') : t('Turn sound on')} onClick={() => setSound(!sound)}
      className="relative block size-full rounded-full focus-visible:ring-2 focus-visible:ring-white focus-visible:outline-none focus-visible:ring-inset">
      <video ref={ref} src={url} muted autoPlay loop playsInline disablePictureInPicture aria-hidden="true" className="size-full object-cover" />
      <span className="pointer-events-none absolute inset-x-0 bottom-4 mx-auto grid size-9 place-items-center rounded-full bg-black/55 text-white backdrop-blur-sm">
        {sound ? <Volume2 className="size-4" aria-hidden="true" /> : <VolumeX className="size-4" aria-hidden="true" />}
      </span>
    </button>
  );
}

/**
 * Records a round video message: frame the shot, tap to record (up to a minute), watch it, then
 * send it or record again. Closing throws it away and turns the camera off.
 */
export function VideoNoteRecorder({ onSend, onClose }: { onSend: (recording: VideoNoteRecording) => void; onClose: () => void }) {
  const recorder = useVideoNoteRecorder();
  const { phase, seconds, review } = recorder;
  const recording = phase === 'recording';
  const progress = recording ? seconds / MAX_VIDEO_NOTE_SECONDS : 0;
  const nearLimit = recording && MAX_VIDEO_NOTE_SECONDS - seconds <= 10;

  const send = () => {
    const taken = recorder.take();
    if (!taken) return;
    onSend(taken);
    onClose();
  };

  const side = 'size-12 rounded-full pointer-coarse:size-12';
  const big = 'grid size-16 place-items-center rounded-full transition-transform active:scale-95 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:outline-none disabled:opacity-50 motion-reduce:transition-none';

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="sm:max-w-sm" aria-describedby={undefined}>
        <DialogHeader><DialogTitle>{t('Video message')}</DialogTitle></DialogHeader>
        <div className="flex flex-col items-center gap-3 pt-1 pb-2">
          <div className="relative size-[min(72vw,17rem)]">
            <svg viewBox="0 0 100 100" className="pointer-events-none absolute inset-0 size-full -rotate-90" aria-hidden="true">
              <circle cx="50" cy="50" r="48" fill="none" strokeWidth="2" className="stroke-muted" />
              {recording && (
                <circle cx="50" cy="50" r="48" fill="none" strokeWidth="2.5" strokeLinecap="round" className="stroke-red-500"
                  strokeDasharray={RING} strokeDashoffset={RING * (1 - progress)} />
              )}
            </svg>
            <div className="absolute inset-2 overflow-hidden rounded-full bg-black">
              {phase === 'review' && review ? (
                <Recorded url={review.url} />
              ) : recorder.stream ? (
                <LiveCamera stream={recorder.stream} mirrored={recorder.facing === 'user'} />
              ) : phase === 'failed' ? (
                <div role="alert" className="flex size-full flex-col items-center justify-center gap-3 p-8 text-center text-sm text-white">
                  <p>{recorder.error}</p>
                  <Button type="button" size="sm" variant="secondary" className="rounded-full" onClick={recorder.retry}>{t('Try again')}</Button>
                </div>
              ) : (
                <span className="grid size-full place-items-center">
                  <Loader2 role="status" aria-label={t('Starting…')} className="size-8 text-white/80 motion-safe:animate-spin" />
                </span>
              )}
            </div>
          </div>

          <p className={cn('flex h-5 items-center gap-1.5 text-sm tabular-nums text-muted-foreground', nearLimit && 'text-destructive')}>
            {recording && <span className="size-2 rounded-full bg-red-500 motion-safe:animate-pulse" aria-hidden="true" />}
            {recording ? `${clock(seconds)} / ${clock(MAX_VIDEO_NOTE_SECONDS)}` : review ? clock(review.duration) : phase === 'ready' ? t('Tap to record') : ''}
          </p>

          <div className="grid w-full max-w-64 grid-cols-3 place-items-center">
            <span>
              {recording && (
                <Button type="button" variant="ghost" size="icon" className={cn(side, 'text-destructive hover:text-destructive')} aria-label={t('Cancel recording')} onClick={recorder.discard}>
                  <Trash2 className="size-5" />
                </Button>
              )}
              {phase === 'review' && (
                <Button type="button" variant="ghost" size="icon" className={side} aria-label={t('Record again')} onClick={recorder.retake}>
                  <RotateCcw className="size-5" />
                </Button>
              )}
            </span>
            {phase === 'review' ? (
              <button type="button" className={cn(big, 'bg-primary text-primary-foreground')} aria-label={t('Send video message')} onClick={send}>
                <SendHorizontal className="size-6" />
              </button>
            ) : recording ? (
              <button type="button" className={cn(big, 'bg-red-500 text-white')} aria-label={t('Stop recording')} onClick={recorder.stop}>
                <span className="size-5 rounded-sm bg-current" aria-hidden="true" />
              </button>
            ) : (
              <button type="button" className={cn(big, 'border-4 border-red-500/30 bg-clip-padding')} aria-label={t('Start recording')}
                disabled={phase !== 'ready'} onClick={recorder.record}>
                <span className="size-11 rounded-full bg-red-500" aria-hidden="true" />
              </button>
            )}
            <span>
              {phase === 'ready' && recorder.canFlip && (
                <Button type="button" variant="ghost" size="icon" className={side} aria-label={t('Switch camera')} onClick={recorder.flip}>
                  <SwitchCamera className="size-5" />
                </Button>
              )}
            </span>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
