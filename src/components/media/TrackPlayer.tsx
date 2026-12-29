import { Loader2, Music, Pause, Play, RotateCcw } from 'lucide-react';
import { useContext } from 'react';

import { BlobImage } from '@/components/media/BlobMedia';
import { AuthorName } from '@/components/chat/UserAvatar';
import { Slider } from '@/components/ui/slider';
import { PlayQueue, useTrack } from '@/hooks/useTrack';
import { formatClock } from '@/lib/format';
import { t, tf } from '@/lib/i18n';
import { playTrack, seek, togglePlay, type Track, usePlayerTime } from '@/lib/media/player';
import { cn } from '@/lib/utils';

export function PlayIcon({ playing, waiting, failed, className = 'size-5' }: { playing: boolean; waiting: boolean; failed?: boolean; className?: string }) {
  if (waiting) return <Loader2 aria-hidden="true" className={cn(className, 'motion-safe:animate-spin')} />;
  if (failed) return <RotateCcw aria-hidden="true" className={className} />;
  return playing ? <Pause aria-hidden="true" className={cn(className, 'fill-current')} /> : <Play aria-hidden="true" className={cn(className, 'ms-0.5 fill-current')} />;
}

export function Artwork({ src, className }: { src: string | undefined; className?: string }) {
  const empty = <span className={cn('grid shrink-0 place-items-center rounded-lg bg-muted text-muted-foreground', className)}><Music aria-hidden="true" className="size-1/2 max-h-12" /></span>;
  return src ? <BlobImage src={src} variant="avatar" className={cn('shrink-0 overflow-hidden rounded-lg bg-muted', className)} imgClassName="size-full object-cover" fallback={empty} /> : empty;
}

export const TrackBy = ({ track, className }: { track: Track; className?: string }) => track.artist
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

/** The songs of an album or a playlist, or what comes next. */
export function TrackList({ tracks, label, onPlay }: { tracks: readonly Track[]; label: string; onPlay?: (index: number) => void }) {
  return (
    <ol aria-label={label}>
      {tracks.map((track, index) => <TrackRow key={track.key} track={track} index={index} onPlay={() => onPlay ? onPlay(index) : playTrack(track, tracks)} />)}
    </ol>
  );
}

function TrackRow({ track, index, onPlay }: { track: Track; index: number; onPlay: () => void }) {
  const { here, playing, waiting, failed } = useTrack(track.key);
  const active = playing || waiting;
  return (
    <li>
      <button type="button" onClick={() => here ? togglePlay() : onPlay()} aria-current={here ? 'true' : undefined} aria-label={tf(active ? 'Pause {title}' : 'Play {title}', { title: track.title })}
        className={cn('group flex min-h-14 w-full items-center gap-3 rounded-xl px-2 py-1.5 text-start hover:bg-accent/50 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring', here && 'bg-accent/60')}>
        <span className="grid w-6 shrink-0 place-items-center text-sm text-muted-foreground tabular-nums">
          {here ? <PlayIcon playing={playing} waiting={waiting} failed={failed} className="size-4" /> : index + 1}
        </span>
        <Artwork src={track.image} className="size-10" />
        <span className="min-w-0 flex-1">
          <span dir="auto" className={cn('block truncate font-medium', here && 'font-semibold')}>{track.title}</span>
          <TrackBy track={track} className="block truncate text-sm text-muted-foreground" />
        </span>
        {!!track.duration && <span className="shrink-0 text-sm text-muted-foreground tabular-nums">{formatClock(track.duration)}</span>}
      </button>
    </li>
  );
}
