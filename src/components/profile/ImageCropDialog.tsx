import { Loader2, ZoomIn, ZoomOut } from 'lucide-react';
import { type PointerEvent, useEffect, useLayoutEffect, useRef, useState } from 'react';

import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Slider } from '@/components/ui/slider';
import { useToast } from '@/hooks/useToast';
import { cropImage } from '@/lib/imageCrop';
import { cn } from '@/lib/utils';

import { t } from '@/lib/i18n';
const MAX_ZOOM = 4;

interface Size {
  width: number;
  height: number;
}

interface ImageCropDialogProps {
  file: File | null;
  title: string;
  /** Frame width / height (1 for a profile photo, 3 for a banner). */
  aspect: number;
  shape: 'circle' | 'rect';
  /** Size of the saved image in pixels. */
  output: Size;
  onCancel: () => void;
  onCropped: (file: File) => void;
}

/** Drag to position and zoom an image inside a fixed frame, like other apps do for profile photos. */
export function ImageCropDialog({ file, title, aspect, shape, output, onCancel, onCropped }: ImageCropDialogProps) {
  return (
    <Dialog open={!!file} onOpenChange={(open) => !open && onCancel()}>
      <DialogContent
        className="gap-4 sm:max-w-lg"
        onPointerDown={(event) => event.stopPropagation()}
        onOpenAutoFocus={(event) => event.preventDefault()}
      >
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{t('Drag to move. Zoom with the slider.')}</DialogDescription>
        </DialogHeader>
        {file && <Cropper key={`${file.name}:${file.lastModified}:${file.size}`} file={file} aspect={aspect} shape={shape} output={output} onCancel={onCancel} onCropped={onCropped} />}
      </DialogContent>
    </Dialog>
  );
}

function Cropper({ file, aspect, shape, output, onCancel, onCropped }: Omit<ImageCropDialogProps, 'title' | 'file'> & { file: File }) {
  const { toast } = useToast();
  const [url] = useState(() => URL.createObjectURL(file));
  const imageRef = useRef<HTMLImageElement>(null);
  const frameRef = useRef<HTMLDivElement>(null);
  const [natural, setNatural] = useState<Size>();
  const [frame, setFrame] = useState<Size>();
  const [zoom, setZoom] = useState(1);
  const [offset, setOffset] = useState<{ x: number; y: number }>();
  const [busy, setBusy] = useState(false);
  const drag = useRef<{ x: number; y: number; startX: number; startY: number } | null>(null);

  useEffect(() => () => URL.revokeObjectURL(url), [url]);

  useLayoutEffect(() => {
    const element = frameRef.current;
    if (!element) return;
    const measure = () => setFrame({ width: element.clientWidth, height: element.clientHeight });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  // Smallest scale at which the image still covers the whole frame.
  const base = natural && frame ? Math.max(frame.width / natural.width, frame.height / natural.height) : 1;
  const scale = base * zoom;

  const clamp = (x: number, y: number, atScale = scale) => {
    if (!natural || !frame) return { x, y };
    const minX = frame.width - natural.width * atScale;
    const minY = frame.height - natural.height * atScale;
    return { x: Math.min(0, Math.max(minX, x)), y: Math.min(0, Math.max(minY, y)) };
  };

  // Centered to start with.
  const position =
    offset ?? (natural && frame ? clamp((frame.width - natural.width * scale) / 2, (frame.height - natural.height * scale) / 2) : { x: 0, y: 0 });

  const zoomTo = (next: number) => {
    const value = Math.min(MAX_ZOOM, Math.max(1, next));
    if (!frame) return setZoom(value);
    // Keep the middle of the frame where it is while zooming.
    const ratio = value / zoom;
    const cx = frame.width / 2;
    const cy = frame.height / 2;
    setOffset(clamp(cx - (cx - position.x) * ratio, cy - (cy - position.y) * ratio, base * value));
    setZoom(value);
  };

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { x: position.x, y: position.y, startX: event.clientX, startY: event.clientY };
  };
  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const start = drag.current;
    if (!start) return;
    event.stopPropagation();
    setOffset(clamp(start.x + event.clientX - start.startX, start.y + event.clientY - start.startY));
  };
  const onPointerUp = () => {
    drag.current = null;
  };

  const apply = async () => {
    const image = imageRef.current;
    if (!image || !natural || !frame) return;
    setBusy(true);
    try {
      const rect = { sx: -position.x / scale, sy: -position.y / scale, sw: frame.width / scale, sh: frame.height / scale };
      onCropped(await cropImage(image, rect, output.width, output.height, shape === 'circle' ? 'avatar' : 'banner'));
    } catch (error) {
      toast({ title: t("Couldn't use this image"), description: error instanceof Error ? error.message : undefined, variant: 'destructive' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <DialogBody className="space-y-4">
        <div
          ref={frameRef}
          style={{ aspectRatio: String(aspect) }}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
          onWheel={(event) => zoomTo(zoom - event.deltaY * 0.002)}
          className="relative w-full cursor-grab touch-none overflow-hidden rounded-xl bg-black select-none active:cursor-grabbing"
        >
          <img
            ref={imageRef}
            src={url}
            alt=""
            draggable={false}
            onLoad={(event) => setNatural({ width: event.currentTarget.naturalWidth, height: event.currentTarget.naturalHeight })}
            className="pointer-events-none absolute top-0 start-0 max-w-none origin-top-left"
            style={natural ? { width: natural.width * scale, height: natural.height * scale, transform: `translate(${position.x}px, ${position.y}px)` } : { opacity: 0 }}
          />
          {/* What will be kept: a circle for profile photos, the full frame for banners. */}
          <div
            aria-hidden="true"
            className={cn(
              'pointer-events-none absolute inset-0 border-2 border-white/80',
              shape === 'circle' ? 'rounded-full shadow-[0_0_0_9999px_rgba(0,0,0,0.55)]' : 'rounded-xl',
            )}
          />
          {shape === 'rect' && (
            <div aria-hidden="true" className="pointer-events-none absolute inset-0 grid grid-cols-3 grid-rows-3">
              {Array.from({ length: 9 }, (_, index) => (
                <span key={index} className="border-[0.5px] border-white/20" />
              ))}
            </div>
          )}
          {!natural && (
            <div className="absolute inset-0 flex items-center justify-center">
              <Loader2 className="size-8 animate-spin text-white/70" />
            </div>
          )}
        </div>

        <div className="flex items-center gap-3">
          <button type="button" aria-label={t('Zoom out')} onClick={() => zoomTo(zoom - 0.25)} className="rounded-full p-1.5 text-muted-foreground hover:bg-accent">
            <ZoomOut className="size-5" />
          </button>
          <Slider value={[zoom]} min={1} max={MAX_ZOOM} step={0.01} onValueChange={([value]) => zoomTo(value)} aria-label={t('Zoom')} className="flex-1" />
          <button type="button" aria-label={t('Zoom in')} onClick={() => zoomTo(zoom + 0.25)} className="rounded-full p-1.5 text-muted-foreground hover:bg-accent">
            <ZoomIn className="size-5" />
          </button>
        </div>
      </DialogBody>
      <DialogFooter className="flex-row justify-end">
        <Button variant="ghost" className="rounded-full" onClick={onCancel}>
          {t('Cancel')}
        </Button>
        <Button className="rounded-full px-6 font-bold" disabled={!natural || busy} onClick={() => void apply()}>
          {busy && <Loader2 className="animate-spin" />} {t('Apply')}
        </Button>
      </DialogFooter>
    </>
  );
}
