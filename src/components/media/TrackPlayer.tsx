import { Loader2, Music, Pause, Play, RotateCcw } from 'lucide-react';
import { useContext } from 'react';

import { BlobImage } from '@/components/media/BlobMedia';
import { SongMenu } from '@/components/media/SongMenu';
import { AuthorName } from '@/components/chat/UserAvatar';
import { Slider } from '@/components/ui/slider';
import { PlayQueue, useTrack } from '@/hooks/useTrack';
import { formatClock } from '@/lib/format';
import { t, tf } from '@/lib/i18n';
import { hueOf } from '@/lib/media/hue';
import { playTrack, seek, togglePlay, type Track, usePlayerTime } from '@/lib/media/player';
import { cn } from '@/lib/utils';

export function PlayIcon({ playing, waiting, failed, className = 'size-5' }: { playing: boolean; waiting: boolean; failed?: boolean; className?: string }) {
  if (waiting) return <Loader2 aria-hidden="true" className={cn(className, 'motion-safe:animate-spin')} />;
  if (failed) return <RotateCcw aria-hidden="true" className={className} />;
  return playing ? <Pause aria-hidden="true" className={cn(className, 'fill-current')} /> : <Play aria-hidden="true" className={cn(className, 'ms-0.5 fill-current')} />;
}

/** A song's cover. Without one, a tile in a colour of its own (`seed`). */
export function Artwork({ src, seed = '', className, large }: { src: string | undefined; seed?: string; className?: string; large?: boolean }) {
  const empty = (
    <span className={cn('relative grid shrink-0 place-items-center overflow-hidden rounded-lg text-white', className)} style={{ backgroundColor: `oklch(0.55 0.13 ${hueOf(seed)})` }}>
      <span aria-hidden="true" className="absolute inset-0 [background-image:var(--comb-pattern)] bg-size-[28px_50px] opacity-40" />
      <Music aria-hidden="true" className="relative size-1/2 max-h-24" />
    </span>
  );
  if (!src) return empty;
  const box = cn('shrink-0 overflow-hidden rounded-lg bg-muted', className);
  // From a file on this device: already here, and no server is to know of it.
  if (src.startsWith('blob:')) return <span className={cn('block', box)}><img src={src} alt="" loading="lazy" decoding="async" draggable={false} className="size-full object-cover" /></span>;
  return <BlobImage src={src} variant={large ? 'photo' : 'avatar'} className={box} imgClassName="size-full object-cover" fallback={empty} />;
}

/** Little bars that dance on the song playing now. */
export function Equalizer({ playing, className }: { playing: boolean; className?: string }) {
  return (
    <span aria-hidden="true" className={cn('equalizer', className)} data-playing={playing || undefined}><i /><i /><i /><i /></span>
  );
}

export const TrackBy = ({ track, className }: { track: Track; className?: string }) => track.artist || !track.pubkey
  ? <span dir="auto" className={className}>{track.artist}</span> : <AuthorName pubkey={track.pubkey} className={className} />;

/** The line that shows and moves the place in the song playing now. */
export function TrackLine({ title, className }: { title: string; className?: string }) {
  const { time, duration } = usePlayerTime();
  return (
    <div className={cn('flex items-center gap-3 text-xs text-muted-foreground tabular-nums', className)}>
      <span>{formatClock(time)}</span>
      <Slider dir="ltr" className="min-w-0 flex-1" min={0} max={Math.max(1, Math.round(duration))} step={1} value={[Math.min(Math.round(time), Math.max(1, Math.round(duration)))]} disabled={!duration}
        aria-label={tf('Position in {title}', { title })} aria-valuetext={tf('{time} of {total}', { time: formatClock(time), total: formatClock(duration) })} onValueChange={([value]) => seek(value)} />
      <span>{formatClock(duration)}</span>
    </div>
  );
}

/** Starts a song or an episode in the app's own player, and follows it from there. */
export function TrackPlayer({ track }: { track: Track }) {
  const list = useContext(PlayQueue);
  const { here, playing, waiting, failed } = useTrack(track.key);
  const active = playing || waiting;
  return (
    <div className="flex min-h-14 items-center gap-3 rounded-2xl border bg-muted/40 p-1.5 pe-4">
      <button type="button" onClick={() => here ? togglePlay() : playTrack(track, list)} aria-label={tf(active ? 'Pause {title}' : 'Play {title}', { title: track.title })}
        className="grid size-11 shrink-0 place-items-center rounded-full bg-primary text-primary-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:outline-none active:scale-95 motion-safe:transition-transform">
        <PlayIcon playing={playing} waiting={waiting} failed={failed} />
      </button>
      {failed ? <p role="status" className="text-sm text-destructive">{t("This can't be played.")}</p>
        : here ? <TrackLine title={track.title} className="min-w-0 flex-1" />
          : <span className="text-sm text-muted-foreground tabular-nums">{track.duration ? formatClock(track.duration) : t('Play')}</span>}
    </div>
  );
}

/** Songs in order: of an album, a playlist, or someone's own. */
export function TrackList({ tracks, label, numbered = true, shown = tracks.length, onRemove, removeLabel }: {
  tracks: readonly Track[];
  /** How many are drawn; all of them play. */
  shown?: number;
  label: string;
  numbered?: boolean;
  /** Takes a song out of this list. */
  onRemove?: (track: Track) => void;
  removeLabel?: string;
}) {
  return (
    <ol aria-label={label}>
      {tracks.slice(0, shown).map((track, index) => (
        <TrackRow key={track.key} track={track} number={numbered ? index + 1 : undefined} onPlay={() => playTrack(track, tracks)} onRemove={onRemove && (() => onRemove(track))} removeLabel={removeLabel} />
      ))}
    </ol>
  );
}

function TrackRow({ track, number, onPlay, onRemove, removeLabel }: { track: Track; number?: number; onPlay: () => void; onRemove?: () => void; removeLabel?: string }) {
  const { here, playing, waiting, failed } = useTrack(track.key);
  const active = playing || waiting;
  return (
    <li className={cn('group flex items-center rounded-xl pe-1 hover:bg-accent/50 motion-safe:transition-colors', here && 'bg-accent/60')}>
      <button type="button" onClick={() => here ? togglePlay() : onPlay()} aria-current={here ? 'true' : undefined} aria-label={tf(active ? 'Pause {title}' : 'Play {title}', { title: track.title })}
        className="flex min-h-16 min-w-0 flex-1 items-center gap-3 rounded-xl px-2 py-1.5 text-start focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring">
        {number !== undefined && <span className="w-6 shrink-0 text-center text-sm text-muted-foreground tabular-nums max-sm:hidden">{number}</span>}
        <span className="relative shrink-0">
          <Artwork src={track.image} seed={track.key} className="size-12" />
          <span className={cn('absolute inset-0 grid place-items-center rounded-lg bg-black/50 text-white motion-safe:transition-opacity', !here && 'opacity-0 group-hover:opacity-100')}>
            {here && playing && !waiting ? <Equalizer playing /> : <PlayIcon playing={false} waiting={waiting} failed={failed} />}
          </span>
        </span>
        <span className="min-w-0 flex-1">
          <span dir="auto" className={cn('block truncate font-medium', here && 'font-bold')}>{track.title}</span>
          {failed ? <span role="status" className="block truncate text-sm text-destructive">{t("This can't be played.")}</span>
            : <TrackBy track={track} className="block truncate text-sm text-muted-foreground" />}
        </span>
        {!!track.duration && <span className="shrink-0 text-sm text-muted-foreground tabular-nums">{formatClock(track.duration)}</span>}
      </button>
      <SongMenu track={track} onRemove={onRemove} removeLabel={removeLabel} />
    </li>
  );
}
