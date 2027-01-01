import { SkipBack, SkipForward, X } from 'lucide-react';
import { Suspense, useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';

import { NoticePortal } from '@/components/NoticeStack';
import { LikeButton } from '@/components/media/SongMenu';
import { Artwork, Equalizer, PlayIcon, TrackBy } from '@/components/media/TrackPlayer';
import { Button } from '@/components/ui/button';
import { useCalls } from '@/hooks/useCalls';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useModalOpen } from '@/hooks/useModalOpen';
import { useAudioRoom } from '@/lib/audioRoomSession';
import { t, tf } from '@/lib/i18n';
import { openMyMusic } from '@/lib/media/myMusic';
import { closePlayer, hasNext, next, pause, previous, togglePlay, usePlayer, usePlayerTime } from '@/lib/media/player';
import { cn } from '@/lib/utils';
import { lazy } from '@/lib/lazy';

const NowPlaying = lazy(() => import('@/components/media/NowPlaying'));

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

  // What was played and the songs on this device belong to one account.
  const pubkey = useCurrentUser().user?.pubkey;
  const owner = useRef(pubkey);
  const on = !!track;
  useEffect(() => {
    if (owner.current && owner.current !== pubkey) closePlayer();
    owner.current = pubkey;
    if (on) void openMyMusic(pubkey);
  }, [pubkey, on]);
  const { pathname } = useLocation();

  if (!track) return null;
  // Music from the last visit waits on its own page, and leaves the others free.
  if (player.resting && !open && !pathname.startsWith('/social/music')) return null;
  const active = player.playing || player.waiting;
  const more = player.queue.length > 1;
  return (
    <>
      {!modal && !open && (
        <NoticePortal>
          <section aria-label={t('Player')} className="pointer-events-auto relative mx-auto flex w-full max-w-md items-center gap-0.5 overflow-hidden rounded-2xl border bg-popover p-2 text-popover-foreground shadow-xl md:me-0 md:max-w-lg motion-safe:animate-in motion-safe:slide-in-from-bottom-4">
            <button type="button" onClick={() => setOpen(true)} aria-label={tf('Open player: {title}', { title: track.title })}
              className="flex min-w-0 flex-1 items-center gap-3 rounded-xl text-start focus-visible:outline-2 focus-visible:outline-ring">
              <span className="relative shrink-0">
                <Artwork src={track.image} seed={track.key} className="size-12 rounded-xl" />
                {player.playing && <span className="absolute inset-0 grid place-items-center rounded-xl bg-black/45 text-white"><Equalizer playing /></span>}
              </span>
              <span className="min-w-0 flex-1">
                <span dir="auto" className="block truncate text-sm font-semibold">{track.title}</span>
                {player.failed ? <span className="block truncate text-xs text-destructive">{t("This can't be played.")}</span> : <TrackBy track={track} className="block truncate text-xs text-muted-foreground" />}
              </span>
            </button>
            <LikeButton track={track} className="max-sm:hidden" />
            {more && <Button type="button" variant="ghost" size="icon" className={cn(round, 'max-sm:hidden')} aria-label={t('Previous')} onClick={previous}><SkipBack className="fill-current rtl:-scale-x-100" /></Button>}
            <Button type="button" size="icon" className="size-11 rounded-full" aria-label={active ? t('Pause') : t('Play')} onClick={togglePlay}><PlayIcon playing={player.playing} waiting={player.waiting} failed={player.failed} /></Button>
            {more && <Button type="button" variant="ghost" size="icon" className={round} aria-label={t('Next')} disabled={!hasNext(player)} onClick={next}><SkipForward className="fill-current rtl:-scale-x-100" /></Button>}
            <Button type="button" variant="ghost" size="icon" className={round} aria-label={t('Close player')} onClick={closePlayer}><X /></Button>
            <Progress />
          </section>
        </NoticePortal>
      )}
      {open && <Suspense fallback={null}><NowPlaying track={track} onClose={() => setOpen(false)} /></Suspense>}
    </>
  );
}
