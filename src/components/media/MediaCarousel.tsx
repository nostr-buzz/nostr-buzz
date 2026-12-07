import useEmblaCarousel from 'embla-carousel-react';
import type { EmblaCarouselType } from 'embla-carousel';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { type KeyboardEvent, useEffect, useRef, useState } from 'react';

import { BlobImage, BlobVideo } from '@/components/media/BlobMedia';
import { useNearViewport } from '@/hooks/useBlobUrl';
import { useMediaSize } from '@/hooks/useMediaSize';
import { frameRatio, MEDIA_MAX_HEIGHT, type MediaSize } from '@/lib/media/dimensions';
import { cn } from '@/lib/utils';

import { isRtl, t, tf } from '@/lib/i18n';

export interface CarouselSlide {
  kind: 'image' | 'video';
  src: string;
  size?: MediaSize;
  poster?: string;
}

/** Room at the bottom of a playing video for its own controls, where a swipe scrubs instead. */
const VIDEO_CONTROLS = 56;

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
 * keyboard. The frame spans the post's full width with the first item's shape (no taller than the
 * screen allows) from the start, and every item fills it, so swiping or loading never moves the
 * post. The whole item is a tap away in the viewer. Neighbors load early, so a swipe is ready.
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
  const first = slides[0];
  // The frame's shape is set once: learning a size later must not resize the post.
  const { size, learn } = useMediaSize(first.src, first.size, false);
  const ratio = frameRatio(size, first.kind === 'video' ? 16 / 9 : 1, 0.8, 1.91);
  const total = slides.length;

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
          className="overflow-hidden rounded-xl bg-black/5 dark:bg-white/5"
          // An explicit width: otherwise the height limit would narrow the frame through its ratio.
          style={{ width: '100%', aspectRatio: ratio, maxHeight: MEDIA_MAX_HEIGHT }}
        >
          <div className="flex h-full touch-pan-y touch-pinch-zoom">
            {slides.map((slide, index) => {
              // The current item and its neighbors load as soon as the post is near the screen.
              const lazy = !(near && Math.abs(index - selected) <= 1);
              return (
                <div
                  key={`${slide.src}-${index}`}
                  role="group"
                  aria-roledescription="slide"
                  aria-label={label(index)}
                  className="relative h-full min-w-0 shrink-0 grow-0 basis-full"
                >
                  {slide.kind === 'image' ? (
                    <button
                      type="button"
                      onClick={() => onOpen(index)}
                      aria-label={tf('Open photo {n} of {total}', { n: index + 1, total })}
                      className="block size-full focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset"
                    >
                      <BlobImage
                        src={slide.src}
                        lazy={lazy}
                        className="size-full"
                        imgClassName="size-full object-cover"
                        onLoad={index === 0 ? (image) => learn({ width: image.naturalWidth, height: image.naturalHeight }) : undefined}
                      />
                    </button>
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
