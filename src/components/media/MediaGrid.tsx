import { Play } from 'lucide-react';

import { BlobImage } from '@/components/media/BlobMedia';
import { AltBadge, type CarouselSlide } from '@/components/media/MediaCarousel';
import { cn } from '@/lib/utils';

import { tf } from '@/lib/i18n';

/** Tiles shown; the rest wait behind "+N" on the last one. */
const MAX_TILES = 4;

/**
 * The photos and videos of a post in one rounded 16:9 block: two side by side, three as one tall
 * and two stacked, four as a square of four. Beyond four the last tile says how many more there
 * are. Every tile is cropped to fill its cell and opens the full-screen viewer on that item,
 * where the rest are a swipe away.
 */
export function MediaGrid({ items, onOpen, className }: {
  items: readonly CarouselSlide[];
  onOpen: (index: number) => void;
  className?: string;
}) {
  const total = items.length;
  const tiles = items.slice(0, MAX_TILES);
  const more = total - tiles.length;

  return (
    <div className={cn('grid aspect-video w-full min-w-0 grid-cols-2 grid-rows-2 gap-0.5 overflow-hidden rounded-2xl', className)}>
      {tiles.map((item, index) => {
        const video = item.kind === 'video';
        const open = tf(video ? 'Video {n} of {total}' : 'Open photo {n} of {total}', { n: index + 1, total });
        const picture = video ? item.poster : item.src;
        const last = more > 0 && index === tiles.length - 1;
        return (
          <div
            key={`${item.src}-${index}`}
            className={cn('relative min-h-0 min-w-0 bg-black/5 dark:bg-white/5', (tiles.length === 2 || (tiles.length === 3 && index === 0)) && 'row-span-2')}
          >
            <button
              type="button"
              onClick={() => onOpen(index)}
              aria-label={item.alt ? `${open}: ${item.alt}` : open}
              className={cn(
                'group absolute inset-0 block size-full overflow-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset',
                video && !picture && 'bg-gradient-to-br from-stone-800 to-stone-950',
              )}
            >
              {picture && (
                <BlobImage
                  src={picture}
                  alt={item.alt}
                  className="size-full"
                  imgClassName="size-full object-cover transition-transform duration-300 group-hover:scale-[1.02] motion-reduce:transition-none motion-reduce:group-hover:scale-100"
                  fallback={video ? <span className="block size-full bg-gradient-to-br from-stone-800 to-stone-950" /> : undefined}
                />
              )}
              {video && !last && (
                <span aria-hidden="true" className="absolute inset-0 grid place-items-center">
                  <span className="flex size-12 items-center justify-center rounded-full bg-black/55 text-white shadow-lg backdrop-blur-sm">
                    <Play className="ms-0.5 size-5 fill-white" />
                  </span>
                </span>
              )}
              {last && (
                <span aria-hidden="true" dir="ltr" className="absolute inset-0 grid place-items-center bg-black/55 text-2xl font-semibold text-white tabular-nums">
                  +{more}
                </span>
              )}
            </button>
            {/* The badge sits beside the tile's button, not in it: buttons don't nest. */}
            {item.alt && !last && <AltBadge alt={item.alt} />}
          </div>
        );
      })}
    </div>
  );
}
