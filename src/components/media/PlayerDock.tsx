import { ListMusic, RotateCcw, RotateCw, SkipBack, SkipForward, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';

import { NoticePortal } from '@/components/NoticeStack';
import { Artwork, PlayIcon, TrackBy, TrackLine, TrackList } from '@/components/media/TrackPlayer';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { useCalls } from '@/hooks/useCalls';
import { useModalOpen } from '@/hooks/useModalOpen';
import { useAudioRoom } from '@/lib/audioRoomSession';
import { t, tf } from '@/lib/i18n';
import { changeRate, closePlayer, next, pause, playAt, previous, skip, togglePlay, type Track, usePlayer, usePlayerTime } from '@/lib/media/player';

const round = 'rounded-full pointer-coarse:size-11';

function Progress() {
  const { time, duration } = usePlayerTime();
  return (
    <span aria-hidden="true" className="absolute inset-x-0 bottom-0 h-0.5 bg-muted">
      <span className="block h-full origin-left bg-primary rtl:origin-right" style={{ transform: `scaleX(${duration ? Math.min(1, time / duration) : 0})` }} />
    </span>
  );
}

/** The small player over every page while a song or an episode is on. */
export function PlayerDock() {
  const player = usePlayer();
  const [open, setOpen] = useState(false);
  const modal = useModalOpen();
  const track = player.queue[player.index];
  const call = useCalls();
  const room = useAudioRoom();
  // A call or a room is for talking: the music waits.
  const talking = call.phase !== 'idle' || room.phase === 'live';
  useEffect(() => {
    if (talking) pause();
  }, [talking]);

  if (!track) return null;
  const active = player.playing || player.waiting;
  const more = player.index < player.queue.length - 1;
  return (
    <>
      {!modal && !open && (
        <NoticePortal>
          <section aria-label={t('Player')} className="pointer-events-auto relative mx-auto flex w-full max-w-md items-center gap-1 overflow-hidden rounded-2xl border bg-popover p-2 text-popover-foreground shadow-lg md:me-0 motion-safe:animate-in motion-safe:slide-in-from-bottom-4">
            <button type="button" onClick={() => setOpen(true)} aria-label={tf('Open player: {title}', { title: track.title })}
              className="flex min-w-0 flex-1 items-center gap-3 rounded-xl text-start focus-visible:outline-2 focus-visible:outline-ring">
              <Artwork src={track.image} className="size-11" />
              <span className="min-w-0 flex-1">
                <span dir="auto" className="block truncate text-sm font-semibold">{track.title}</span>
                {player.failed ? <span className="block truncate text-xs text-destructive">{t("This can't be played.")}</span> : <TrackBy track={track} className="block truncate text-xs text-muted-foreground" />}
              </span>
            </button>
            <Button type="button" variant="ghost" size="icon" className={round} aria-label={active ? t('Pause') : t('Play')} onClick={togglePlay}><PlayIcon playing={player.playing} waiting={player.waiting} failed={player.failed} /></Button>
            {more && <Button type="button" variant="ghost" size="icon" className={round} aria-label={t('Next')} onClick={next}><SkipForward className="fill-current rtl:-scale-x-100" /></Button>}
            <Button type="button" variant="ghost" size="icon" className={round} aria-label={t('Close player')} onClick={closePlayer}><X /></Button>
            <Progress />
          </section>
        </NoticePortal>
      )}
      {open && <FullPlayer track={track} onClose={() => setOpen(false)} />}
    </>
  );
}

function FullPlayer({ track, onClose }: { track: Track; onClose: () => void }) {
  const { queue, index, playing, waiting, failed, rate } = usePlayer();
  const active = playing || waiting;
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader className="sr-only">
          <DialogTitle>{t('Player')}</DialogTitle>
          <DialogDescription>{track.title}</DialogDescription>
        </DialogHeader>
        <DialogBody className="space-y-5 pt-6">
          <Artwork src={track.image} className="mx-auto aspect-square w-full max-w-64 rounded-2xl" />
          <div className="flex flex-col items-center text-center">
            <Link to={track.to} onClick={onClose} dir="auto" className="line-clamp-2 rounded-sm text-xl font-bold hover:underline focus-visible:outline-2 focus-visible:outline-ring">{track.title}</Link>
            <TrackBy track={track} className="mt-1 max-w-full truncate text-muted-foreground" />
            {failed && <p role="status" className="mt-2 text-sm text-destructive">{t("This can't be played.")}</p>}
          </div>
          <TrackLine title={track.title} />
          {/* Players keep the same direction in every language. */}
          <div dir="ltr" className="flex items-center justify-center gap-3">
            {track.talk
              ? <Button type="button" variant="ghost" size="icon" className="size-12 rounded-full" aria-label={t('Back 15 seconds')} onClick={() => skip(-15)}><RotateCcw className="size-6" /></Button>
              : <Button type="button" variant="ghost" size="icon" className="size-12 rounded-full" aria-label={t('Previous')} onClick={previous}><SkipBack className="size-6 fill-current" /></Button>}
            <Button type="button" size="icon" className="size-16 rounded-full" aria-label={active ? t('Pause') : t('Play')} onClick={togglePlay}><PlayIcon playing={playing} waiting={waiting} failed={failed} className="size-7" /></Button>
            {track.talk
              ? <Button type="button" variant="ghost" size="icon" className="size-12 rounded-full" aria-label={t('Forward 30 seconds')} onClick={() => skip(30)}><RotateCw className="size-6" /></Button>
              : <Button type="button" variant="ghost" size="icon" className="size-12 rounded-full" aria-label={t('Next')} disabled={index >= queue.length - 1} onClick={next}><SkipForward className="size-6 fill-current" /></Button>}
          </div>
          {track.talk && <div className="flex justify-center"><Button type="button" variant="secondary" size="sm" className="rounded-full tabular-nums pointer-coarse:h-11" aria-label={tf('Playback speed {rate}×', { rate })} onClick={changeRate}>{rate}×</Button></div>}
          {queue.length > 1 && (
            <div>
              <h3 className="mb-1 flex items-center gap-2 px-2 text-sm font-semibold text-muted-foreground"><ListMusic aria-hidden="true" className="size-4" /> {t('Queue')}</h3>
              <TrackList tracks={queue} label={t('Queue')} onPlay={playAt} />
            </div>
          )}
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}
