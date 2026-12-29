import { EyeOff, Play } from 'lucide-react';
import { Link } from 'react-router-dom';

import { BlobImage } from '@/components/media/BlobMedia';
import { Skeleton } from '@/components/ui/skeleton';
import { useCoversMedia } from '@/hooks/useCovers';
import { t } from '@/lib/i18n';
import type { MediaTile } from '@/lib/social/mediaTiles';
import { contentWarning, postRoute } from '@/lib/social/notes';
import { cn } from '@/lib/utils';

/** Very tall or very wide pictures are cropped to these, so every row stays readable. */
const NARROWEST = 0.65;
const WIDEST = 1.9;

const SQUARES = 'grid grid-cols-3 gap-1.5';

/** A tile's width and its share of the space left both follow its shape, so a row is equally high. */
const tileStyle = (ratio: number, row: number) => ({ flex: `${ratio} 1 ${ratio * row}rem`, aspectRatio: ratio });

/**
 * Photos and videos in rows that fill the width, each close to its own shape. `row` is the least
 * height of a row, in rem. `square` ones stand three in a row instead.
 */
export function MediaTiles({ tiles, row = 0, square = false, className }: { tiles: readonly MediaTile[]; row?: number; square?: boolean; className?: string }) {
  const covers = useCoversMedia();
  return (
    <ul aria-label={t('Media')} className={cn(square ? SQUARES : 'flex flex-wrap gap-1', className)}>
      {tiles.map((tile) => {
        const hidden = contentWarning(tile.event) !== undefined;
        const covered = covers(tile.event.pubkey);
        const picture = covered ? undefined : tile.video ? tile.poster : tile.url;
        return (
          <li key={tile.event.id + tile.url} className={cn('min-w-0', square && 'aspect-square')} style={square ? undefined : tileStyle(Math.min(WIDEST, Math.max(NARROWEST, tile.ratio ?? 1)), row)}>
            <Link to={postRoute(tile.event)} aria-label={tile.video ? t('Video') : t('Photo')}
              className="group relative block size-full overflow-hidden rounded-lg bg-muted focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring">
              {picture && <BlobImage src={picture} fallback={<span />} className={cn('size-full', hidden ? 'scale-110 blur-xl' : 'motion-safe:transition-transform motion-safe:duration-300 motion-safe:group-hover:scale-105')} />}
              {covered && <EyeOff aria-hidden="true" className="absolute inset-0 m-auto size-6 text-muted-foreground" />}
              {tile.video && !covered && (
                <span aria-hidden="true" className="absolute inset-0 grid place-items-center">
                  <span className="grid size-9 place-items-center rounded-full bg-black/55 text-white"><Play className="size-4 fill-current" /></span>
                </span>
              )}
            </Link>
          </li>
        );
      })}
      {/* Takes what is left of the last row, so its tiles keep their size. */}
      {!square && <li aria-hidden="true" className="h-0 grow-[1000] basis-0" />}
    </ul>
  );
}

const SHAPES = [1.4, 0.8, 1, 0.75, 1.6, 1, 1.2, 0.8, 1.4];

export function MediaTilesSkeleton({ row = 0, square = false, className }: { row?: number; square?: boolean; className?: string }) {
  return (
    <div aria-hidden="true" className={cn(square ? SQUARES : 'flex flex-wrap gap-1', className)}>
      {SHAPES.map((ratio, index) => <Skeleton key={index} className={cn('rounded-lg', square && 'aspect-square')} style={square ? undefined : tileStyle(ratio, row)} />)}
    </div>
  );
}
