import { ScrollArea } from '@/components/ui/scroll-area';
import useEmblaCarousel from 'embla-carousel-react';
import type { EmblaCarouselType } from 'embla-carousel';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { type KeyboardEvent, useEffect, useRef, useState } from 'react';

import { BlobImage, BlobVideo } from '@/components/media/BlobMedia';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { useNearViewport } from '@/hooks/useBlobUrl';
import { whenCalm } from '@/lib/media/calm';
import { frameRatio, knownMediaSize, type MediaSize, rememberMediaSize } from '@/lib/media/dimensions';
import { cn } from '@/lib/utils';

import { isRtl, t, tf } from '@/lib/i18n';

export interface CarouselSlide {
  kind: 'image' | 'video';
  src: string;
  size?: MediaSize;
  poster?: string;
  /** What the photo shows (imeta `alt`). */
  alt?: string;
}

/** "ALT" in the corner of a described photo: tap it to read the description. */
export function AltBadge({ alt, className }: { alt: string; className?: string }) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={t('Photo description')}
          className={cn(
            'absolute bottom-2 start-2 z-10 inline-flex h-6 items-center rounded-md bg-black/65 px-1.5 text-xs font-bold tracking-wide text-white ring-1 ring-white/25 backdrop-blur-sm transition-colors hover:bg-black/80 focus-visible:ring-2 focus-visible:ring-white focus-visible:outline-none motion-reduce:transition-none pointer-coarse:h-8 pointer-coarse:px-2',
            className,
          )}
        >
          ALT
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-80 max-w-[calc(100vw-2rem)] rounded-xl text-sm leading-relaxed">
        <ScrollArea className="max-h-72">
          <p dir="auto" className="break-words whitespace-pre-wrap">{alt}</p>
        </ScrollArea>
      </PopoverContent>
    </Popover>
  );
}

/** Room at the bottom of a playing video for its own controls, where a swipe scrubs instead. */
const VIDEO_CONTROLS = 56;

/** Shapes beyond these get side or top bars instead of an endless post. Nothing is ever cut off. */
const MIN_RATIO = 0.3;
const MAX_RATIO = 5;
/** Lowest the frame gets for a small photo, so the counter and arrows still fit (CSS pixels). */
const MIN_HEIGHT = 96;

/** Swipes move the slider, except on a playing video's control bar. */
function watchDrag(_: EmblaCarouselType, event: MouseEvent | TouchEvent): boolean {
  const target = event.target;
  const video = target instanceof Element ? target.closest('video') : null;
  if (!video) return true;
  const y = 'touches' in event ? event.touches[0]?.clientY : event.clientY;
  return y === undefined || y < video.getBoundingClientRect().bottom - VIDEO_CONTROLS;
}

/**
 * The photos and videos of a post, one at a time: swipe on touch screens, arrows with a mouse or
 * keyboard. Every item spans the post's full width at its own shape, whole, never cropped; the
 * frame takes the height of the item shown and eases to the next one's. Sizes come from the
 * post (imeta `dim`) so the frame is right before anything loads. Neighbors load early.
 */
export function MediaCarousel({ slides, onOpen, className }: {
  slides: readonly CarouselSlide[];
  onOpen: (index: number) => void;
  className?: string;
}) {
  const rtl = isRtl();
  const [viewport, api] = useEmblaCarousel({ direction: rtl ? 'rtl' : 'ltr', align: 'start', containScroll: 'trimSnaps', watchDrag });
  const [selected, setSelected] = useState(0);
  const root = useRef<HTMLDivElement>(null);
  const near = useNearViewport(root);
  const total = slides.length;
  // Sizes learned as pictures load, for posts that didn't say them.
  const [learned, setLearned] = useState<Record<string, MediaSize>>({});
  const sizeOf = (slide: CarouselSlide) => slide.size ?? learned[slide.src] ?? knownMediaSize(slide.src);
  const ratioOf = (slide: CarouselSlide) => frameRatio(sizeOf(slide), slide.kind === 'video' ? 16 / 9 : 1, MIN_RATIO, MAX_RATIO);
  const learn = (slide: CarouselSlide, image: HTMLImageElement) => {
    const size = { width: image.naturalWidth, height: image.naturalHeight };
    if (!size.width || !size.height) return;
    rememberMediaSize(slide.src, size);
    if (slide.size) return;
    // The frame takes the new height only when that can't move the page under the reader.
    waiting.current.push(whenCalm(root.current, () => setLearned(current => current[slide.src] ? current : { ...current, [slide.src]: size })));
  };
  const waiting = useRef<(() => void)[]>([]);
  useEffect(() => () => waiting.current.forEach((stop) => stop()), []);
  // The frame's height follows the item shown, from the post's width.
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const element = root.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  /** A slide's height at the post's width. A photo smaller than that isn't enlarged: it keeps its own size. */
  const heightOf = (slide: CarouselSlide) => {
    const full = width / ratioOf(slide);
    const size = slide.kind === 'image' ? sizeOf(slide) : undefined;
    return Math.round(size ? Math.min(full, Math.max(MIN_HEIGHT, size.height)) : full);
  };
  const current = slides[selected] ?? slides[0];

  useEffect(() => {
    if (!api) return;
    const onSelect = () => {
      const index = api.selectedScrollSnap();
      setSelected(index);
      // A video left behind stops, so two never play at once.
      api.slideNodes().forEach((node, i) => {
        if (i !== index) node.querySelectorAll('video').forEach((video) => video.pause());
      });
    };
    onSelect();
    api.on('select', onSelect).on('reInit', onSelect);
    return () => {
      api.off('select', onSelect).off('reInit', onSelect);
    };
  }, [api]);

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.target instanceof HTMLVideoElement) return;
    const forward = rtl ? 'ArrowLeft' : 'ArrowRight';
    const back = rtl ? 'ArrowRight' : 'ArrowLeft';
    if (event.key !== forward && event.key !== back) return;
    event.preventDefault();
    if (event.key === forward) api?.scrollNext();
    else api?.scrollPrev();
  };

  const label = (index: number) => tf(slides[index].kind === 'video' ? 'Video {n} of {total}' : 'Photo {n} of {total}', { n: index + 1, total });
  const arrow = 'absolute top-1/2 z-10 flex size-9 -translate-y-1/2 items-center justify-center rounded-full bg-black/55 text-white opacity-0 shadow-md ring-1 ring-white/25 backdrop-blur-sm transition-opacity group-hover/carousel:opacity-100 hover:bg-black/70 focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-white focus-visible:outline-none motion-reduce:transition-none pointer-coarse:hidden';

  return (
    <div ref={root} role="region" aria-roledescription="carousel" aria-label={t('Media')} onKeyDown={onKeyDown} className={cn('min-w-0', className)}>
      <div className="group/carousel relative">
        <div
          ref={viewport}
          className="w-full overflow-hidden rounded-xl bg-black/5 motion-safe:transition-[height] motion-safe:duration-300 motion-safe:ease-out dark:bg-white/5"
          style={width ? { height: heightOf(current) } : { aspectRatio: ratioOf(current) }}
        >
          <div className="flex touch-pan-y touch-pinch-zoom items-start">
            {slides.map((slide, index) => {
              // The current item and its neighbors load as soon as the post is near the screen.
              const lazy = !(near && Math.abs(index - selected) <= 1);
              return (
                <div
                  key={`${slide.src}-${index}`}
                  role="group"
                  aria-roledescription="slide"
                  aria-label={label(index)}
                  className="relative min-w-0 shrink-0 grow-0 basis-full"
                  style={width ? { height: heightOf(slide) } : { aspectRatio: ratioOf(slide) }}
                >
                  {slide.kind === 'image' ? (
                    <>
                      <button
                        type="button"
                        onClick={() => onOpen(index)}
                        aria-label={slide.alt ? `${tf('Open photo {n} of {total}', { n: index + 1, total })}: ${slide.alt}` : tf('Open photo {n} of {total}', { n: index + 1, total })}
                        className="absolute inset-0 block size-full focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset"
                      >
                        <BlobImage
                          src={slide.src}
                          alt={slide.alt}
                          lazy={lazy}
                          className="size-full"
                          imgClassName="size-full object-scale-down"
                          onLoad={(image) => learn(slide, image)}
                        />
                      </button>
                      {slide.alt && <AltBadge alt={slide.alt} />}
                    </>
                  ) : (
                    <BlobVideo src={slide.src} poster={slide.poster} size={slide.size} fill lazy={lazy} onExpand={() => onOpen(index)} />
                  )}
                </div>
              );
            })}
          </div>
        </div>

        <span aria-hidden="true" className="pointer-events-none absolute top-3 start-3 z-10 rounded-full bg-black/55 px-2 py-0.5 text-xs font-medium text-white tabular-nums backdrop-blur-sm">
          {selected + 1}/{total}
        </span>
        {selected > 0 && (
          <button type="button" aria-label={t('Previous')} onClick={() => api?.scrollPrev()} className={cn(arrow, 'start-3')}>
            <ChevronLeft aria-hidden="true" className="size-5" />
          </button>
        )}
        {selected < total - 1 && (
          <button type="button" aria-label={t('Next')} onClick={() => api?.scrollNext()} className={cn(arrow, 'end-3')}>
            <ChevronRight aria-hidden="true" className="size-5" />
          </button>
        )}
      </div>

      <div aria-hidden="true" className="mt-2 flex items-center justify-center gap-1.5">
        {slides.map((slide, index) => (
          <span
            key={`${slide.src}-${index}`}
            className={cn(
              'h-1.5 rounded-full transition-[width,background-color] duration-200 motion-reduce:transition-none',
              index === selected ? 'w-4 bg-primary' : 'w-1.5 bg-muted-foreground/35',
            )}
          />
        ))}
      </div>
      <span className="sr-only" aria-live="polite">{label(selected)}</span>
    </div>
  );
}
