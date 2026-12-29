import { ChevronDown, ListMusic, Moon, Repeat, Repeat1, RotateCcw, RotateCw, Shuffle, SkipBack, SkipForward, Volume1, Volume2, VolumeX } from 'lucide-react';
import { motion, useReducedMotion } from 'motion/react';
import { Dialog as DialogPrimitive, Slider as SliderPrimitive } from 'radix-ui';
import { type CSSProperties, type KeyboardEvent, type ReactNode, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';

import { LikeButton, SongMenu } from '@/components/media/SongMenu';
import { SortableSongs } from '@/components/media/SortableSongs';
import { Artwork, PlayIcon, TrackBy } from '@/components/media/TrackPlayer';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Slider } from '@/components/ui/slider';
import { useCoverTint } from '@/hooks/useCoverTint';
import { formatClock } from '@/lib/format';
import { t, tf } from '@/lib/i18n';
import { songOf } from '@/lib/media/myMusic';
import {
  changeRate, changeRepeat, hasNext, moveTo, next, placeNow, playAt, previous, removeAt, seek, setSleep, setVolume, skip, togglePlay, toggleShuffle, type Track, usePlayer, usePlayerTime,
} from '@/lib/media/player';
import { BANDS, FRAMES_PER_SECOND, type SongShape, songShape } from '@/lib/media/songShape';
import { cn } from '@/lib/utils';

/** How much of what comes next is drawn. */
const SHOWN = 60;
const SLEEP = [15, 30, 45, 60];
/** How far a finger pulls the cover before it means something. */
const PULL = 90;

const soft = 'rounded-full text-white/75 hover:bg-white/10 hover:text-white dark:hover:bg-white/10';
const lit = 'text-(--tint) hover:text-(--tint)';

/** The song's shape, once it is worked out. Data saver keeps the second download away. */
function useSongShape(track: Track): SongShape | undefined {
  const [found, setFound] = useState<{ key: string; shape: SongShape }>();
  const { key, src, talk } = track;
  useEffect(() => {
    const file = songOf(track)?.file;
    const saver = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData;
    if (talk || (!file && (!src || saver))) return;
    let active = true;
    // After the player has its share of the connection.
    const timer = setTimeout(() => {
      songShape(key, file ?? src).then((shape) => { if (active) setFound({ key, shape }); }, () => undefined);
    }, file ? 0 : 1200);
    return () => {
      active = false;
      clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the same song under a new name is still the same sound
  }, [key, src, talk]);
  return found?.key === key ? found.shape : undefined;
}

/** Bars that move with the tones of the music. */
function Spectrum({ shape, playing, className }: { shape: SongShape | undefined; playing: boolean; className?: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const levels = useRef(new Float32Array(BANDS));
  useEffect(() => {
    const node = canvas.current;
    const context = node?.getContext('2d');
    if (!node || !context || !shape) return;
    const color = getComputedStyle(node).color;
    let frame = 0;
    const draw = () => {
      const scale = Math.min(2, window.devicePixelRatio || 1);
      const width = Math.round(node.clientWidth * scale);
      const height = Math.round(node.clientHeight * scale);
      if (node.width !== width) node.width = width;
      if (node.height !== height) node.height = height;
      context.clearRect(0, 0, width, height);
      context.fillStyle = color;
      const at = Math.floor(placeNow() * FRAMES_PER_SECOND) * BANDS;
      const count = BANDS * 2;
      const step = width / count;
      const bar = Math.max(1, step * 0.56);
      let moving = false;
      for (let band = 0; band < BANDS; band++) {
        const target = playing ? (shape.frames[at + band] ?? 0) / 255 : 0;
        const level = levels.current[band];
        // Quick to rise, slow to fall, as the eye expects of music.
        const now = level + (target - level) * (target > level ? 0.45 : 0.14);
        levels.current[band] = now;
        if (now > 0.005) moving = true;
        const tall = Math.max(bar, now * now * height);
        context.globalAlpha = 0.35 + now * 0.65;
        // Low tones in the middle, high ones out to both sides.
        for (const x of [width / 2 + band * step, width / 2 - (band + 1) * step]) {
          context.beginPath();
          context.roundRect(x + (step - bar) / 2, (height - tall) / 2, bar, tall, bar / 2);
          context.fill();
        }
      }
      if (playing || moving) frame = requestAnimationFrame(draw);
    };
    draw();
    return () => cancelAnimationFrame(frame);
  }, [shape, playing]);
  return <canvas ref={canvas} aria-hidden="true" className={cn('w-full text-(--tint) transition-opacity duration-500', !shape && 'opacity-0', className)} />;
}

const Bars = ({ peaks, className }: { peaks: readonly number[]; className: string }) => (
  <span aria-hidden="true" className={cn('absolute inset-0 flex items-center gap-[2px]', className)}>
    {peaks.map((peak, index) => <span key={index} className="min-w-0 flex-1 rounded-full bg-current" style={{ height: `${peak * 100}%` }} />)}
  </span>
);

/** The place in the song, drawn as the song's own loudness. */
function SeekWave({ track, shape }: { track: Track; shape: SongShape | undefined }) {
  const { time, duration } = usePlayerTime();
  const [held, setHeld] = useState<number>();
  const total = Math.max(1, Math.round(duration));
  const at = Math.min(held ?? time, total);
  const done = `${(at / total) * 100}%`;
  return (
    <div dir="ltr" className="w-full">
      <SliderPrimitive.Root dir="ltr" min={0} max={total} step={1} value={[at]} disabled={!duration} onValueChange={([value]) => setHeld(value)}
        onValueCommit={([value]) => { setHeld(undefined); seek(value); }} className="group relative flex h-11 w-full cursor-pointer touch-none items-center select-none data-disabled:cursor-default">
        <SliderPrimitive.Track className="relative h-full w-full">
          {shape ? (
            <span className="absolute inset-0 motion-safe:animate-in motion-safe:fade-in-0 motion-safe:duration-500">
              <Bars peaks={shape.peaks} className="text-white/30" />
              <span className="absolute inset-0" style={{ clipPath: `inset(0 calc(100% - ${done}) 0 0)` }}><Bars peaks={shape.peaks} className="text-white" /></span>
            </span>
          ) : (
            <span className="absolute inset-x-0 top-1/2 h-1.5 -translate-y-1/2 overflow-hidden rounded-full bg-white/25"><span className="block h-full rounded-full bg-white" style={{ width: done }} /></span>
          )}
        </SliderPrimitive.Track>
        <SliderPrimitive.Thumb aria-label={tf('Position in {title}', { title: track.title })} aria-valuetext={tf('{time} of {total}', { time: formatClock(at), total: formatClock(duration) })}
          className={cn('block rounded-full bg-white shadow-md outline-none focus-visible:ring-4 focus-visible:ring-white/50 motion-safe:transition-transform', shape ? 'h-8 w-1 group-active:scale-y-125' : 'size-4 group-active:scale-125')} />
      </SliderPrimitive.Root>
      <div className="flex justify-between text-sm text-white/75 tabular-nums"><span>{formatClock(at)}</span><span>-{formatClock(Math.max(0, duration - at))}</span></div>
    </div>
  );
}

const Tool = ({ label, on, onClick, disabled, children, className }: { label: string; on?: boolean; onClick: () => void; disabled?: boolean; children: ReactNode; className?: string }) => (
  <Button type="button" variant="ghost" size="icon" className={cn('size-12', soft, on && lit, className)} aria-label={label} title={label} aria-pressed={on} disabled={disabled} onClick={onClick}>{children}</Button>
);

function SleepMenu() {
  const { sleep } = usePlayer();
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (typeof sleep !== 'number') return;
    const timer = setInterval(() => setNow(Date.now()), 10_000);
    return () => clearInterval(timer);
  }, [sleep]);
  const left = typeof sleep === 'number' ? Math.max(1, Math.ceil((sleep - now) / 60_000)) : undefined;
  return (
    <DropdownMenu onOpenChange={() => setNow(Date.now())}>
      <DropdownMenuTrigger asChild>
        <Button type="button" variant="ghost" className={cn('h-11 gap-1.5 px-3', soft, sleep && lit)} aria-label={left ? tf('Sleep timer, {n} min left', { n: left }) : t('Sleep timer')} title={t('Sleep timer')}>
          <Moon className="size-5" />{left && <span className="tabular-nums">{tf('{n} min', { n: left })}</span>}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="center" className="min-w-44 [&_[role=menuitem]]:min-h-9 pointer-coarse:[&_[role=menuitem]]:min-h-11">
        {SLEEP.map((minutes) => <DropdownMenuItem key={minutes} onSelect={() => setSleep(minutes)}>{tf('{n} min', { n: minutes })}</DropdownMenuItem>)}
        <DropdownMenuItem onSelect={() => setSleep('end')}>{t('When this song ends')}</DropdownMenuItem>
        {sleep !== undefined && <DropdownMenuItem onSelect={() => setSleep(undefined)}>{t('Off')}</DropdownMenuItem>}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** The volume, where the page may set it: phones keep that to their own buttons. */
function Volume() {
  const { volume } = usePlayer();
  const before = useRef(1);
  const Icon = volume === 0 ? VolumeX : volume < 0.5 ? Volume1 : Volume2;
  const mute = () => {
    if (volume > 0) before.current = volume;
    setVolume(volume > 0 ? 0 : before.current);
  };
  return (
    <div dir="ltr" className="flex items-center gap-1 pointer-coarse:hidden">
      <Tool label={volume ? t('Mute') : t('Unmute')} onClick={mute} className="size-11"><Icon className="size-5" /></Tool>
      <Slider dir="ltr" className="w-24 [&_[data-slot=slider-range]]:bg-white [&_[data-slot=slider-thumb]]:border-white [&_[data-slot=slider-track]]:bg-white/25" min={0} max={100} step={5} value={[Math.round(volume * 100)]} aria-label={t('Volume')} onValueChange={([value]) => setVolume(value / 100)} />
    </div>
  );
}

function Queue({ className }: { className?: string }) {
  const { queue, index } = usePlayer();
  const coming = queue.slice(index + 1, index + 1 + SHOWN);
  const more = queue.length - index - 1 - coming.length;
  return (
    <section aria-label={t('Up next')} className={cn('flex min-h-0 flex-col', className)}>
      <h3 className="shrink-0 px-2 pb-2 font-display text-lg font-bold">{t('Up next')}</h3>
      <ScrollArea className="flex-1">
        {coming.length ? <SortableSongs tracks={coming} label={t('Up next')} onPlay={(at) => playAt(index + 1 + at)} onRemove={(at) => removeAt(index + 1 + at)} onMove={(from, to) => moveTo(index + 1 + from, index + 1 + to)} />
          : <p className="px-2 py-6 text-white/75">{t('Nothing after this song.')}</p>}
        {more > 0 && <p className="px-2 py-3 text-sm text-white/75">{tf('And {n} more', { n: more })}</p>}
      </ScrollArea>
    </section>
  );
}

/** The song playing now, over the whole screen, in the colours of its cover. */
export default function NowPlaying({ track, onClose }: { track: Track; onClose: () => void }) {
  const player = usePlayer();
  const { playing, waiting, failed, shuffle, repeat, rate } = player;
  const active = playing || waiting;
  const [listing, setListing] = useState(false);
  const tint = useCoverTint(track.image, track.key);
  const shape = useSongShape(track);
  const still = useReducedMotion();

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.ctrlKey || event.metaKey || event.altKey || !(event.target instanceof HTMLElement)) return;
    // A button takes its own space, a slider its own arrows, an open menu everything.
    if (event.target.closest('[role=menu], [role=dialog] [role=dialog], input, textarea')) return;
    const onSlider = !!event.target.closest('[role=slider]');
    if (event.key === ' ' && !event.target.closest('button, a')) togglePlay();
    else if (event.key === 'ArrowLeft' && !onSlider) skip(-5);
    else if (event.key === 'ArrowRight' && !onSlider) skip(5);
    else return;
    event.preventDefault();
  };

  return (
    <DialogPrimitive.Root open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Content onKeyDown={onKeyDown} aria-describedby={undefined} style={{ '--tint': tint.accent, backgroundColor: tint.ground } as CSSProperties}
          className="dark fixed inset-0 z-50 overflow-hidden text-white outline-none transition-[background-color] duration-700 motion-safe:animate-in motion-safe:fade-in-0 motion-safe:slide-in-from-bottom-16 motion-safe:duration-300">
          {/* The cover's own light, far out of focus. */}
          {tint.light && (
            <div aria-hidden="true" className="absolute inset-0 overflow-hidden">
              <img key={tint.light} src={tint.light} alt="" className="now-playing-light absolute -inset-1/4 size-[150%] max-w-none object-cover opacity-70 blur-3xl saturate-150" />
              <div className="absolute inset-0 bg-black/45" />
            </div>
          )}
          <div className="relative flex h-full flex-col px-[max(1rem,env(safe-area-inset-left))] pt-[max(0.5rem,env(safe-area-inset-top))] pb-[max(1rem,env(safe-area-inset-bottom))]">
            <header className="flex shrink-0 items-center justify-between">
              <Tool label={t('Minimize')} onClick={onClose}><ChevronDown className="size-7" /></Tool>
              <DialogPrimitive.Title className="text-sm font-semibold text-white/75">{t('Now playing')}</DialogPrimitive.Title>
              <SongMenu track={track} onLeave={onClose} className={cn('size-12', soft)} />
            </header>

            <div className="mx-auto flex min-h-0 w-full max-w-6xl flex-1 items-stretch gap-12">
              <div className="mx-auto flex min-h-0 w-full max-w-md flex-1 flex-col justify-evenly gap-2">
                {listing ? <Queue className="flex-1 pt-2 lg:hidden" /> : null}
                <div className={cn('flex min-h-0 flex-1 flex-col items-center justify-center gap-4', listing && 'max-lg:hidden')}>
                  <motion.div key={track.key} drag={!still} dragDirectionLock dragSnapToOrigin dragElastic={0.6} dragConstraints={{ top: 0, bottom: 0, left: 0, right: 0 }}
                    onDragEnd={(_, { offset }) => {
                      if (offset.y > PULL && offset.y > Math.abs(offset.x)) onClose();
                      else if (offset.x < -PULL) next();
                      else if (offset.x > PULL) previous();
                    }}
                    initial={still ? false : { opacity: 0, scale: 0.92 }} animate={{ opacity: 1, scale: active || still ? 1 : 0.9 }} transition={{ type: 'spring', stiffness: 260, damping: 26 }}
                    className="aspect-square h-[min(42dvh,100vw-4rem,26rem)] shrink cursor-grab touch-none active:cursor-grabbing">
                    <Artwork src={track.image} seed={track.key} large className="size-full rounded-3xl shadow-2xl shadow-black/50" />
                  </motion.div>
                  {!still && !track.talk && <Spectrum shape={shape} playing={playing} className="h-12 shrink-0 [@media(max-height:640px)]:hidden" />}
                </div>

                <div className="shrink-0">
                  <div className="flex items-center gap-2">
                    <div className="min-w-0 flex-1">
                      {track.to ? <Link to={track.to} onClick={onClose} dir="auto" className="block truncate rounded-sm font-display text-2xl font-bold hover:underline focus-visible:outline-2 focus-visible:outline-white">{track.title}</Link>
                        : <p dir="auto" className="truncate font-display text-2xl font-bold">{track.title}</p>}
                      {failed ? <p role="status" className="truncate text-lg text-red-200">{t("This can't be played.")}</p> : <TrackBy track={track} className="block truncate text-lg text-white/75" />}
                    </div>
                    <LikeButton track={track} className={cn('size-12 [&_svg]:size-6', soft)} />
                  </div>
                  <SeekWave key={track.key} track={track} shape={shape} />

                  {/* Players keep the same direction in every language. */}
                  <div dir="ltr" className="mt-2 flex items-center justify-between">
                    {track.talk ? <Button type="button" variant="ghost" className={cn('size-12 tabular-nums', soft)} aria-label={tf('Playback speed {rate}×', { rate })} onClick={changeRate}>{rate}×</Button>
                      : <Tool label={t('Shuffle')} on={shuffle} onClick={toggleShuffle}><Shuffle className="size-5" /></Tool>}
                    {track.talk ? <Tool label={t('Back 15 seconds')} onClick={() => skip(-15)} className="text-white"><RotateCcw className="size-7" /></Tool>
                      : <Tool label={t('Previous')} onClick={previous} className="text-white"><SkipBack className="size-7 fill-current" /></Tool>}
                    <button type="button" aria-label={active ? t('Pause') : t('Play')} onClick={togglePlay}
                      className="grid size-18 place-items-center rounded-full bg-white text-black shadow-lg focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-white active:scale-95 motion-safe:transition-transform motion-safe:hover:scale-105">
                      <PlayIcon playing={playing} waiting={waiting} failed={failed} className="size-8" />
                    </button>
                    {track.talk ? <Tool label={t('Forward 30 seconds')} onClick={() => skip(30)} className="text-white"><RotateCw className="size-7" /></Tool>
                      : <Tool label={t('Next')} disabled={!hasNext(player)} onClick={next} className="text-white"><SkipForward className="size-7 fill-current" /></Tool>}
                    <Tool label={repeat === 'one' ? t('Repeat one') : repeat === 'all' ? t('Repeat all') : t('Repeat')} on={repeat !== 'off'} onClick={changeRepeat}>{repeat === 'one' ? <Repeat1 className="size-5" /> : <Repeat className="size-5" />}</Tool>
                  </div>
                  <div className="mt-2 flex items-center justify-between">
                    <SleepMenu />
                    <Volume />
                    <Button type="button" variant="ghost" className={cn('h-11 px-3 lg:hidden', soft, listing && lit)} aria-pressed={listing} onClick={() => setListing(!listing)}><ListMusic className="size-5" /> {t('Queue')}</Button>
                  </div>
                </div>
              </div>
              <Queue className="w-96 shrink-0 self-center rounded-3xl bg-black/25 p-4 max-lg:hidden lg:h-[min(80%,44rem)]" />
            </div>
          </div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
