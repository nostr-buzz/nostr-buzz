import { Artwork } from '@/components/media/TrackPlayer';
import type { Track } from '@/lib/media/player';
import { cn } from '@/lib/utils';

/** A list's picture, made of the covers of its first songs. */
export function Cover({ tracks, seed, className, large }: { tracks: readonly Track[]; seed: string; className?: string; large?: boolean }) {
  const images = [...new Set(tracks.flatMap(({ image }) => image ?? []))];
  if (images.length < 4) return <Artwork src={images[0]} seed={seed} large={large} className={className} />;
  return (
    <span className={cn('grid shrink-0 grid-cols-2 overflow-hidden', className)}>
      {images.slice(0, 4).map((image) => <Artwork key={image} src={image} className="aspect-square size-full rounded-none" />)}
    </span>
  );
}
