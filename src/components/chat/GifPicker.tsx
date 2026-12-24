import { useInfiniteQuery } from '@tanstack/react-query';
import { Loader2, RotateCcw } from 'lucide-react';
import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react';

import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { useDebounced } from '@/hooks/useProfileSearch';
import { fetchGifs, type Gif, GifSearchError, reportGifSent } from '@/lib/gifs';
import { t } from '@/lib/i18n';
import { cn } from '@/lib/utils';

/** Placeholder heights for the first load, as fractions of a tile's width. */
const SKELETON_RATIOS = [0.75, 1.1, 0.6, 0.9, 0.7, 1.2, 0.8, 0.65, 1];

/** Trending GIFs, or the matches for `search`, in columns. A tap picks one. */
export function GifGrid({ search, columns, onPick }: { search: string; columns: number; onPick: (gif: Gif) => void }) {
  const [reduceMotion] = useState(() => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false);
  const query = useDebounced(search.trim(), 350);

  const results = useInfiniteQuery({
    queryKey: ['gifs', query.toLowerCase()],
    queryFn: ({ pageParam, signal }) => fetchGifs(query, pageParam, signal),
    initialPageParam: 1,
    getNextPageParam: (last, _pages, page) => (last.hasNext ? page + 1 : undefined),
    staleTime: 5 * 60_000,
    // Too many searches, or a key the service doesn't know, won't pass on a second try.
    retry: (count, error) => count < 1 && !(error instanceof GifSearchError && error.status >= 400 && error.status < 500),
  });
  const { hasNextPage, isFetchingNextPage, fetchNextPage } = results;
  const gifs = useMemo(() => results.data?.pages.flatMap((page) => page.gifs) ?? [], [results.data]);

  // Each GIF goes to the shortest column, so the grid reads in the service's order, row by row.
  const laidOut = useMemo(() => {
    const lanes: { gif: Gif; index: number }[][] = Array.from({ length: columns }, () => []);
    const heights = Array<number>(columns).fill(0);
    gifs.forEach((gif, index) => {
      const lane = heights.indexOf(Math.min(...heights));
      lanes[lane].push({ gif, index });
      heights[lane] += gif.preview.height / gif.preview.width;
    });
    return lanes;
  }, [gifs, columns]);

  // More results as the end of the list comes near.
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const element = end.current;
    if (!element || !hasNextPage || isFetchingNextPage) return;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) void fetchNextPage();
    }, { rootMargin: '600px' });
    observer.observe(element);
    return () => observer.disconnect();
  }, [hasNextPage, isFetchingNextPage, fetchNextPage, gifs.length]);

  const pick = (gif: Gif) => {
    reportGifSent(gif, query);
    onPick(gif);
  };

  const error = results.error;
  const tooMany = error instanceof GifSearchError && error.status === 429;

  if (results.isPending) {
    return (
      <Lanes columns={columns} label={t('Loading GIFs')}>
        {(lane) => SKELETON_RATIOS.filter((_, index) => index % columns === lane).map((ratio, index) => (
          <Skeleton key={index} className="w-full rounded-lg" style={{ aspectRatio: `1 / ${ratio}` }} />
        ))}
      </Lanes>
    );
  }
  if (error && !gifs.length) {
    return (
      <div role="alert" className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center">
        <p className="text-muted-foreground">{tooMany ? t('Too many searches. Try again in a minute.') : t("Couldn't load GIFs.")}</p>
        <Button type="button" variant="outline" className="rounded-full" onClick={() => void results.refetch()}>
          <RotateCcw />{t('Try again')}
        </Button>
      </div>
    );
  }
  if (!gifs.length) return <p role="status" className="flex h-full items-center justify-center px-6 text-center text-muted-foreground">{t('No GIFs found.')}</p>;
  return (
    <>
      <Lanes columns={columns} label={query ? t('GIF results') : t('Trending GIFs')}>
        {(lane) => laidOut[lane].map(({ gif, index }) => (
          <GifTile key={index} gif={gif} reduceMotion={reduceMotion} onPick={pick} />
        ))}
      </Lanes>
      <div ref={end} className="flex h-12 items-center justify-center">
        {isFetchingNextPage && <Loader2 role="status" aria-label={t('Loading more GIFs')} className="size-5 text-muted-foreground motion-safe:animate-spin" />}
      </div>
    </>
  );
}

function Lanes({ columns, label, children }: { columns: number; label: string; children: (lane: number) => ReactNode }) {
  return (
    <div role="list" aria-label={label} className="flex items-start gap-1.5 py-1">
      {Array.from({ length: columns }, (_, lane) => (
        <div key={lane} role="presentation" className="flex min-w-0 flex-1 flex-col gap-1.5">{children(lane)}</div>
      ))}
    </div>
  );
}

function GifTile({ gif, reduceMotion, onPick }: { gif: Gif; reduceMotion: boolean; onPick: (gif: Gif) => void }) {
  const media = reduceMotion && gif.still ? gif.still : gif.preview;
  const [loaded, setLoaded] = useState(false);
  return (
    <div role="listitem">
      <button type="button" onClick={() => onPick(gif)} aria-label={gif.title || t('GIF')} title={gif.title || undefined}
        className={cn(
          'block w-full overflow-hidden rounded-lg bg-accent outline-none ring-offset-2 ring-offset-background transition-[opacity,transform] hover:opacity-90 focus-visible:ring-2 focus-visible:ring-ring active:scale-[0.98] motion-reduce:transition-none motion-reduce:active:scale-100',
          !loaded && 'motion-safe:animate-pulse',
        )}
        style={{ aspectRatio: `${media.width} / ${media.height}` }}>
        {/* The address exactly as the service gave it. */}
        <img src={media.url} width={media.width} height={media.height} alt="" loading="lazy" decoding="async"
          referrerPolicy="no-referrer" draggable={false} onLoad={() => setLoaded(true)}
          className={cn('block size-full object-cover transition-opacity motion-reduce:transition-none', loaded ? 'opacity-100' : 'opacity-0')} />
      </button>
    </div>
  );
}
