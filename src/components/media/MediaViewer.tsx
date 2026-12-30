import { ChevronLeft, ChevronRight, Download, Share2, X } from 'lucide-react';
import { Dialog as DialogPrimitive } from 'radix-ui';
import {
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  type WheelEvent as ReactWheelEvent,
  useCallback,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';

import { ProgressRing } from '@/components/media/BlobMedia';
import type { ViewerItem } from '@/contexts/MediaViewerContext';
import { useBackDismiss } from '@/hooks/useBackDismiss';
import { type BlobMedia, useBlobUrl, usePictureKind } from '@/hooks/useBlobUrl';
import { useBarColor } from '@/lib/barColor';
import { fileNameFor, peekBlobUrl, saveBlobUrl } from '@/lib/media/blobs';

import { cn } from '@/lib/utils';

import { t, tf } from '@/lib/i18n';
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
const MAX_SCALE = 4;
/** In right-to-left languages the next picture is on the left. */
const isRtl = () => document.documentElement.dir === 'rtl';

interface View {
  scale: number;
  x: number;
  y: number;
}
/** Where a picture sat on the page before it opened. */
export interface PictureOrigin { x: number; y: number; width: number; height: number }

/** Grow the picture from its place on the page to its place in the viewer. */
function growFrom(image: HTMLImageElement, origin: PictureOrigin): void {
  if (!image.animate || !image.naturalWidth || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const box = image.getBoundingClientRect();
  // `object-contain`: the picture itself can be smaller than its box.
  const fit = Math.min(box.width / image.naturalWidth, box.height / image.naturalHeight);
  const width = image.naturalWidth * fit;
  const height = image.naturalHeight * fit;
  if (!width || !height) return;
  const scale = Math.max(origin.width / width, origin.height / height);
  const x = origin.x + origin.width / 2 - (box.x + box.width / 2);
  const y = origin.y + origin.height / 2 - (box.y + box.height / 2);
  // The page showed a cropped picture: start with the same crop, and open it up on the way.
  const cropX = Math.max(0, (box.width - origin.width / scale) / 2);
  const cropY = Math.max(0, (box.height - origin.height / scale) / 2);
  image.animate([
    { transform: `translate3d(${x}px, ${y}px, 0) scale(${scale})`, clipPath: `inset(${cropY}px ${cropX}px round ${12 / scale}px)` },
    { transform: 'none', clipPath: 'inset(0px 0px round 0px)' },
  ], { duration: 280, easing: 'cubic-bezier(0.2, 0, 0, 1)' });
}

const RESET: View = { scale: 1, x: 0, y: 0 };

function ViewerButton({ label, onClick, disabled, children, className }: { label: string; onClick?: () => void; disabled?: boolean; children: ReactNode; className?: string }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      disabled={disabled}
      className={cn(
        'flex size-11 items-center justify-center rounded-full bg-black/35 text-white backdrop-blur-md transition-colors hover:bg-white/15 focus-visible:ring-2 focus-visible:ring-white focus-visible:outline-none disabled:opacity-40 [&_svg]:size-5',
        className,
      )}
    >
      {children}
    </button>
  );
}

/** Downloads the neighbors early, so swiping is instant. */
function Preload({ item }: { item: ViewerItem }) {
  useBlobUrl(item.src, item.kind, item.kind === 'image');
  return null;
}

/** Shows pictures and videos full screen, inside the app. */
export function MediaViewer({ items, start, origin, onClose }: { items: ViewerItem[]; start: number; origin?: PictureOrigin; onClose: () => void }) {
  const [index, setIndex] = useState(start);
  const [fade, setFade] = useState(0);
  useBarColor('#000000');
  // Only the first picture grows out of the page; the ones swiped to just appear.
  const [grow, setGrow] = useState(origin);
  const content = useRef<HTMLDivElement>(null);
  const count = items.length;
  const item = items[index];
  const media = useBlobUrl(item.src, item.kind);
  // The smaller copy the feed already showed, on screen while the original loads.
  const smaller = usePictureKind('photo');
  const name = item.name ?? fileNameFor(item.src);
  const go = useCallback((step: number) => setIndex((current) => clamp(current + step, 0, count - 1)), [count]);
  const canShare = typeof navigator.share === 'function';
  // Back closes the viewer, not the page under it.
  useBackDismiss(true, onClose);

  const share = async () => {
    if (!media.src) return;
    try {
      const blob = await (await fetch(media.src)).blob();
      const file = new File([blob], name, { type: blob.type });
      if (navigator.canShare?.({ files: [file] })) await navigator.share({ files: [file] });
      else saveBlobUrl(media.src, name);
    } catch {
      // Share sheet closed.
    }
  };

  const onKeyDown = (event: ReactKeyboardEvent) => {
    const forward = isRtl() ? 'ArrowLeft' : 'ArrowRight';
    const backward = isRtl() ? 'ArrowRight' : 'ArrowLeft';
    if (event.key === forward) go(1);
    else if (event.key === backward) go(-1);
    else return;
    event.preventDefault();
  };

  return (
    <DialogPrimitive.Root open onOpenChange={(open) => !open && onClose()}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay
          className="fixed inset-0 z-[60] bg-black/95 duration-200 data-[state=open]:animate-in data-[state=open]:fade-in-0"
          style={{ opacity: 1 - fade * 0.75 }}
        />
        <DialogPrimitive.Content
          ref={content}
          onKeyDown={onKeyDown}
          // Focus the viewer itself (arrow keys work at once, no ring on the first button).
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            content.current?.focus();
          }}
          className={cn('fixed inset-0 z-[60] text-white outline-none duration-200 data-[state=open]:animate-in data-[state=open]:fade-in-0', !origin && 'data-[state=open]:zoom-in-95')}
        >
          <DialogPrimitive.Title className="sr-only">
            {item.kind === 'video'
              ? tf('Video {n} of {total}', { n: index + 1, total: count })
              : tf('Photo {n} of {total}', { n: index + 1, total: count })}
          </DialogPrimitive.Title>
          <DialogPrimitive.Description className="sr-only">{t('Swipe or use the arrow keys to move. Double tap to zoom.')}</DialogPrimitive.Description>

          <div className="absolute inset-0">
            {item.kind === 'image' ? (
              <ImageStage key={index} media={media} preview={peekBlobUrl(item.src, smaller)} onSwipe={go} onClose={onClose} onFade={setFade} origin={grow} onGrown={() => setGrow(undefined)} />
            ) : (
              <VideoStage key={index} media={media} />
            )}
          </div>

          <div
            className="pointer-events-none absolute inset-x-0 top-0 flex items-center gap-2 bg-black/50 px-3 pt-[calc(env(safe-area-inset-top)+0.75rem)] pb-3 transition-opacity sm:px-5"
            style={{ opacity: 1 - fade }}
          >
            <span className="px-1 text-sm font-semibold text-white/85 tabular-nums">{count > 1 ? `${index + 1} / ${count}` : ''}</span>
            <div className="pointer-events-auto ms-auto flex items-center gap-2">
              {canShare && (
                <ViewerButton label={t('Share')} onClick={() => void share()} disabled={!media.src}>
                  <Share2 />
                </ViewerButton>
              )}
              <ViewerButton label={t('Save')} onClick={() => media.src && saveBlobUrl(media.src, name)} disabled={!media.src}>
                <Download />
              </ViewerButton>
              <DialogPrimitive.Close asChild>
                <ViewerButton label={t('Close')}>
                  <X />
                </ViewerButton>
              </DialogPrimitive.Close>
            </div>
          </div>

          {index > 0 && (
            <ViewerButton label={t('Previous')} onClick={() => go(-1)} className="absolute top-1/2 start-4 hidden -translate-y-1/2 sm:flex">
              <ChevronLeft />
            </ViewerButton>
          )}
          {index < count - 1 && (
            <ViewerButton label={t('Next')} onClick={() => go(1)} className="absolute top-1/2 end-4 hidden -translate-y-1/2 sm:flex">
              <ChevronRight />
            </ViewerButton>
          )}

          {count > 1 && count <= 12 && (
            <div className="absolute inset-x-0 bottom-[calc(env(safe-area-inset-bottom)+1.25rem)] flex justify-center gap-1.5" style={{ opacity: 1 - fade }}>
              {items.map((entry, position) => (
                <button
                  key={`${entry.src}-${position}`}
                  type="button"
                  aria-label={tf('Go to {n}', { n: position + 1 })}
                  aria-current={position === index}
                  onClick={() => setIndex(position)}
                  className={cn('h-1.5 rounded-full transition-all duration-200', position === index ? 'w-5 bg-white' : 'w-1.5 bg-white/40 hover:bg-white/70')}
                />
              ))}
            </div>
          )}

          {items[index - 1] && <Preload item={items[index - 1]} />}
          {items[index + 1] && <Preload item={items[index + 1]} />}
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

function StageError({ media }: { media: BlobMedia }) {
  return (
    <div className="flex flex-col items-center gap-3 px-6 text-center text-sm text-white/80">
      <p>{media.error}</p>
      <button
        type="button"
        onClick={media.retry}
        className="rounded-full bg-white/15 px-4 py-2 font-semibold text-white transition-colors hover:bg-white/25 focus-visible:ring-2 focus-visible:ring-white focus-visible:outline-none"
      >
        {t('Try again')}
      </button>
    </div>
  );
}

function VideoStage({ media }: { media: BlobMedia }) {
  return (
    <div className="flex size-full items-center justify-center px-2 pt-20 pb-14">
      {media.src ? (
        <video src={media.src} controls autoPlay playsInline className="max-h-full max-w-full rounded-lg bg-black shadow-2xl" />
      ) : media.error ? (
        <StageError media={media} />
      ) : (
        <ProgressRing progress={media.progress} className="size-16" />
      )}
    </div>
  );
}

interface Gesture {
  start?: { x: number; y: number; view: View; background: boolean };
  axis?: 'x' | 'y' | 'pan';
  moved: boolean;
  pinch?: { distance: number; view: View; mid: { x: number; y: number } };
  lastTap?: { at: number; x: number; y: number };
}

/** A picture you can zoom (double tap, pinch, wheel), pan, swipe to the next one and pull down to close. */
export function ImageStage({
  media,
  preview,
  onSwipe,
  onClose,
  onFade,
  origin,
  onGrown,
}: {
  media: BlobMedia;
  /** A smaller copy already in memory, shown until the original arrives. */
  preview?: string;
  onSwipe: (step: number) => void;
  onClose: () => void;
  onFade: (amount: number) => void;
  origin?: PictureOrigin;
  onGrown: () => void;
}) {
  const picture = useRef<HTMLImageElement>(null);
  const [loaded, setLoaded] = useState(false);
  // After the loaded picture has its final size, and before it is painted there.
  useLayoutEffect(() => {
    if (!loaded || !origin || !picture.current) return;
    growFrom(picture.current, origin);
    onGrown();
  }, [loaded, origin, onGrown]);
  const stage = useRef<HTMLDivElement>(null);
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const gesture = useRef<Gesture>({ moved: false });
  const [view, setView] = useState<View>(RESET);
  const [drag, setDrag] = useState({ x: 0, y: 0 });
  const [moving, setMoving] = useState(false);
  /**
   * How the smaller copy is drawn, once it has loaded: stretched to the stage when our server
   * shrank it (the original is bigger, and will fill the stage), else at its own size.
   */
  const [previewFit, setPreviewFit] = useState<'stretch' | 'natural'>();
  const shown = media.src ?? preview;

  /** Keeps a zoomed picture from being dragged off screen. */
  const bounded = (next: View): View => {
    const rect = stage.current?.getBoundingClientRect();
    if (!rect || next.scale <= 1.01) return RESET;
    const maxX = (rect.width * (next.scale - 1)) / 2;
    const maxY = (rect.height * (next.scale - 1)) / 2;
    return { scale: next.scale, x: clamp(next.x, -maxX, maxX), y: clamp(next.y, -maxY, maxY) };
  };

  /** A screen point relative to the middle of the stage. */
  const local = (clientX: number, clientY: number) => {
    const rect = stage.current?.getBoundingClientRect();
    return rect ? { x: clientX - rect.left - rect.width / 2, y: clientY - rect.top - rect.height / 2 } : { x: 0, y: 0 };
  };

  /** Zoom so the point under the finger or cursor stays where it is. */
  const zoomed = (from: View, scale: number, point: { x: number; y: number }): View => {
    const next = clamp(scale, 1, MAX_SCALE);
    const ratio = next / from.scale;
    return bounded({ scale: next, x: point.x - (point.x - from.x) * ratio, y: point.y - (point.y - from.y) * ratio });
  };

  const toggleZoom = (clientX: number, clientY: number) => {
    const point = local(clientX, clientY);
    setView((current) => (current.scale > 1 ? RESET : zoomed(current, 2.5, point)));
  };

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    const state = gesture.current;
    setMoving(true);
    if (pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()];
      state.pinch = { distance: Math.hypot(a.x - b.x, a.y - b.y) || 1, view, mid: local((a.x + b.x) / 2, (a.y + b.y) / 2) };
      state.start = undefined;
      state.axis = undefined;
      setDrag({ x: 0, y: 0 });
      onFade(0);
      return;
    }
    state.start = { x: event.clientX, y: event.clientY, view, background: event.target === event.currentTarget };
    state.axis = view.scale > 1 ? 'pan' : undefined;
    state.moved = false;
  };

  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!pointers.current.has(event.pointerId)) return;
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    const state = gesture.current;
    if (state.pinch && pointers.current.size >= 2) {
      const [a, b] = [...pointers.current.values()];
      const { pinch } = state;
      setView(zoomed(pinch.view, pinch.view.scale * (Math.hypot(a.x - b.x, a.y - b.y) / pinch.distance), pinch.mid));
      return;
    }
    const start = state.start;
    if (!start) return;
    const dx = event.clientX - start.x;
    const dy = event.clientY - start.y;
    if (Math.abs(dx) + Math.abs(dy) > 6) state.moved = true;
    if (state.axis === 'pan') {
      setView(bounded({ scale: start.view.scale, x: start.view.x + dx, y: start.view.y + dy }));
      return;
    }
    if (!state.axis && Math.abs(dx) + Math.abs(dy) > 10) state.axis = Math.abs(dx) > Math.abs(dy) ? 'x' : 'y';
    if (state.axis === 'x') setDrag({ x: dx, y: 0 });
    else if (state.axis === 'y') {
      const down = Math.max(0, dy);
      setDrag({ x: 0, y: down });
      onFade(Math.min(1, down / 320));
    }
  };

  const onPointerEnd = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!pointers.current.delete(event.pointerId)) return;
    const state = gesture.current;
    if (!pointers.current.size) setMoving(false);
    if (state.pinch) {
      if (pointers.current.size < 2) {
        state.pinch = undefined;
        state.start = undefined;
        state.axis = undefined;
        setView((current) => (current.scale < 1.05 ? RESET : current));
      }
      return;
    }
    const start = state.start;
    state.start = undefined;
    const axis = state.axis;
    state.axis = undefined;
    if (!start) return;
    const dx = event.clientX - start.x;
    const dy = event.clientY - start.y;
    if (axis === 'y' && dy > 120) {
      onClose();
      return;
    }
    // Swipe toward the start of the line for the next picture.
    if (axis === 'x' && Math.abs(dx) > 70) onSwipe((dx < 0) !== isRtl() ? 1 : -1);
    setDrag({ x: 0, y: 0 });
    onFade(0);
    if (state.moved) return;
    // A click on the dark area around the picture closes it (mouse). Touch uses double tap to zoom.
    if (event.pointerType === 'mouse') {
      if (start.background && start.view.scale === 1) onClose();
      return;
    }
    const now = Date.now();
    const last = state.lastTap;
    if (last && now - last.at < 300 && Math.hypot(event.clientX - last.x, event.clientY - last.y) < 30) {
      state.lastTap = undefined;
      toggleZoom(event.clientX, event.clientY);
    } else {
      state.lastTap = { at: now, x: event.clientX, y: event.clientY };
    }
  };

  const onWheel = (event: ReactWheelEvent<HTMLDivElement>) => {
    const point = local(event.clientX, event.clientY);
    const factor = Math.exp(-event.deltaY * 0.0015);
    setView((current) => zoomed(current, current.scale * factor, point));
  };

  const shrink = 1 - Math.min(0.15, drag.y / 2000);

  return (
    <div
      ref={stage}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerEnd}
      onPointerCancel={onPointerEnd}
      onWheel={onWheel}
      onDoubleClick={(event) => toggleZoom(event.clientX, event.clientY)}
      className="flex size-full touch-none items-center justify-center overflow-hidden select-none"
      style={{ cursor: view.scale > 1 ? (moving ? 'grabbing' : 'grab') : 'zoom-in' }}
    >
      {shown ? (
        <img
          ref={picture}
          src={shown}
          alt=""
          draggable={false}
          onLoad={(event) => {
            setLoaded(true);
            const { naturalWidth, naturalHeight } = event.currentTarget;
            if (!media.src) setPreviewFit(naturalWidth >= 1280 || naturalHeight >= 2560 ? 'stretch' : 'natural');
          }}
          className={cn(
            'max-h-full max-w-full object-contain will-change-transform',
            !media.src && (previewFit === 'stretch' ? 'size-full' : !previewFit && 'opacity-0'),
          )}
          style={{
            transform: `translate3d(${view.x + drag.x}px, ${view.y + drag.y}px, 0) scale(${view.scale * shrink})`,
            transition: moving ? 'none' : 'transform 220ms cubic-bezier(0.2, 0, 0, 1)',
          }}
        />
      ) : media.error ? (
        <StageError media={media} />
      ) : (
        <ProgressRing progress={media.progress} className="size-16" />
      )}
    </div>
  );
}
