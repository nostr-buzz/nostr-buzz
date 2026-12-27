import { Crop, Loader2, Pencil, RotateCw, Scissors, Type, Undo2, Volume2, VolumeX } from 'lucide-react';
import { type KeyboardEvent, type PointerEvent, type RefObject, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';

import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Slider } from '@/components/ui/slider';
import { useToast } from '@/hooks/useToast';
import { t, tf } from '@/lib/i18n';
import { type Box, type Caption, captionAt, drawMarks, type Edits, loadPicture, NO_EDITS, type Point, renderPhoto, turned, turnedPicture, WHOLE } from '@/lib/media/edit';
import { cn } from '@/lib/utils';

type Tool = 'crop' | 'draw' | 'text' | 'trim';

const COLORS: { value: string; name: string }[] = [
  { value: '#ffffff', name: 'White' }, { value: '#111111', name: 'Black' }, { value: '#ef4444', name: 'Red' }, { value: '#facc15', name: 'Yellow' },
  { value: '#22c55e', name: 'Green' }, { value: '#3b82f6', name: 'Blue' }, { value: '#ec4899', name: 'Pink' },
];
const SHAPES: { label: string; ratio?: number }[] = [{ label: 'Free' }, { label: '1:1', ratio: 1 }, { label: '4:5', ratio: 4 / 5 }, { label: '16:9', ratio: 16 / 9 }];
/** The smallest crop, as a part of the picture. */
const MIN_CROP = 0.08;
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;

interface Clip { duration: number; start: number; end: number; muted: boolean }

/** Crop, draw and write on a photo or video before it is sent. Mounted while it is open. */
export function MediaEditor({ file, onDone, onClose }: { file: File; onDone: (file: File) => void; onClose: () => void }) {
  const isVideo = file.type.startsWith('video/');
  const { toast } = useToast();
  const [source, setSource] = useState<HTMLCanvasElement>();
  const [clip, setClip] = useState<Clip>();
  const video = useRef<HTMLVideoElement>(null);
  const [tool, setTool] = useState<Tool>(isVideo ? 'trim' : 'crop');
  const [history, setHistory] = useState<Edits[]>([NO_EDITS]);
  const [live, setLive] = useState<Edits>();
  const [color, setColor] = useState(COLORS[2].value);
  const [size, setSize] = useState(0.4);
  const [ratio, setRatio] = useState<number>();
  const [activeId, setActiveId] = useState<string>();
  const [saving, setSaving] = useState<number>();
  const abort = useRef<AbortController>(undefined);
  const edits = live ?? history[history.length - 1];
  const commit = (next: Edits) => { setHistory(current => [...current.slice(-49), next]); setLive(undefined); };
  const active = edits.captions.find(caption => caption.id === activeId);

  useEffect(() => () => abort.current?.abort(), []);
  useEffect(() => {
    if (isVideo) return;
    let gone = false;
    loadPicture(file).then(picture => { if (!gone) setSource(picture); }, () => {
      if (gone) return;
      toast({ title: t("Couldn't use this image"), variant: 'destructive' });
      onClose();
    });
    return () => { gone = true; };
    // Opened once for one file.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [file]);

  /** The frame on screen, to crop and draw on. */
  const takeFrame = (element: HTMLVideoElement) => {
    if (!element.videoWidth) return;
    const canvas = document.createElement('canvas');
    canvas.width = element.videoWidth;
    canvas.height = element.videoHeight;
    canvas.getContext('2d')?.drawImage(element, 0, 0);
    setSource(canvas);
  };

  const undo = () => { setLive(undefined); setHistory(current => current.length > 1 ? current.slice(0, -1) : current); };
  const changeCaption = (id: string, patch: Partial<Caption>) =>
    commit({ ...edits, captions: edits.captions.map(caption => caption.id === id ? { ...caption, ...patch } : caption) });
  const addCaption = () => {
    const id = crypto.randomUUID();
    const { crop } = edits;
    commit({ ...edits, captions: [...edits.captions, { id, text: t('Text'), color, size: 0.06 + size * 0.12, x: crop.x + crop.width / 2, y: crop.y + crop.height / 2 }] });
    setActiveId(id);
  };
  const pickColor = (value: string) => {
    setColor(value);
    if (tool === 'text' && active) changeCaption(active.id, { color: value });
  };

  const changed = history.length > 1 || (!!clip && (clip.start > 0 || clip.end < clip.duration || clip.muted));
  const save = async () => {
    if (!source || !changed) return onClose();
    const controller = new AbortController();
    abort.current = controller;
    setSaving(0);
    try {
      let result: File;
      if (isVideo) {
        if (!clip) return;
        const { editVideo } = await import('@/lib/media/video');
        let shown = 0;
        result = await editVideo(file, { edits, start: clip.start, end: clip.end, muted: clip.muted }, {
          signal: controller.signal,
          onProgress: fraction => { const percent = Math.floor(fraction * 100); if (percent !== shown) { shown = percent; setSaving(percent); } },
        });
      } else result = await renderPhoto(file, source, edits);
      if (controller.signal.aborted) return;
      onDone(result);
      onClose();
    } catch (error) {
      if (controller.signal.aborted) return;
      toast({ title: isVideo ? t("Couldn't edit this video.") : t("Couldn't use this image"), description: error instanceof Error ? error.message : undefined, variant: 'destructive' });
      setSaving(undefined);
    }
  };

  const tools: { id: Tool; label: string; icon: typeof Crop }[] = [
    ...(isVideo ? [{ id: 'trim' as const, label: t('Trim'), icon: Scissors }] : []),
    { id: 'crop', label: t('Crop'), icon: Crop }, { id: 'draw', label: t('Draw'), icon: Pencil }, { id: 'text', label: t('Text'), icon: Type },
  ];

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent flush className="gap-0 sm:max-w-2xl" onPointerDown={(event) => event.stopPropagation()} onOpenAutoFocus={(event) => event.preventDefault()}>
        <DialogHeader className="flex-row items-center px-6 pt-5 pb-3">
          <DialogTitle className="flex-1">{isVideo ? t('Edit video') : t('Edit photo')}</DialogTitle>
          <DialogDescription className="sr-only">{t('Crop, draw and add text.')}</DialogDescription>
          <Button variant="ghost" size="icon" className="me-8 rounded-full pointer-coarse:size-11" aria-label={t('Undo')} title={t('Undo')} disabled={history.length < 2 || saving !== undefined} onClick={undo}><Undo2 /></Button>
        </DialogHeader>
        <DialogBody className="space-y-3 px-4 pb-3 sm:px-6">
          {isVideo && (
            <VideoFrame file={file} element={video} visible={tool === 'trim'} clip={clip} onReady={setClip} onFrame={takeFrame}
              onError={() => { toast({ title: t("Couldn't edit this video."), variant: 'destructive' }); onClose(); }} />
          )}
          {tool !== 'trim' && (source
            ? <Stage source={source} edits={edits} tool={tool} color={color} size={size} ratio={ratio} activeId={activeId}
                onLive={setLive} onCommit={commit} onPick={setActiveId} />
            : <div className="grid h-[50dvh] place-items-center rounded-xl bg-black"><Loader2 className="size-8 text-white/70 motion-safe:animate-spin" /></div>)}

          <div className="min-h-24 space-y-3">
            {tool === 'trim' && clip && (
              <div className="space-y-2">
                <div className="flex items-center justify-between text-sm tabular-nums">
                  <span>{clock(clip.start)} – {clock(clip.end)}</span>
                  <Button variant="outline" size="sm" className="rounded-full pointer-coarse:h-11" aria-pressed={clip.muted} onClick={() => setClip({ ...clip, muted: !clip.muted })}>
                    {clip.muted ? <VolumeX /> : <Volume2 />}{clip.muted ? t('No sound') : t('Sound')}
                  </Button>
                </div>
                <Slider dir="ltr" value={[clip.start, clip.end]} min={0} max={clip.duration} step={0.1} minStepsBetweenThumbs={5} aria-label={t('Trim')}
                  onValueChange={([start, end]) => {
                    if (video.current) video.current.currentTime = start !== clip.start ? start : end;
                    setClip({ ...clip, start, end });
                  }} />
              </div>
            )}
            {tool === 'crop' && (
              <div className="flex flex-wrap items-center gap-2">
                {SHAPES.map(shape => (
                  <Button key={shape.label} variant={ratio === shape.ratio ? 'default' : 'outline'} size="sm" className="rounded-full pointer-coarse:h-11" aria-pressed={ratio === shape.ratio}
                    onClick={() => {
                      setRatio(shape.ratio);
                      if (shape.ratio && source) commit({ ...edits, crop: shaped(shape.ratio, source, edits.turns) });
                    }}>{t(shape.label)}</Button>
                ))}
                {!isVideo && <Button variant="outline" size="sm" className="rounded-full pointer-coarse:h-11" onClick={() => { setRatio(undefined); commit(turned(edits)); }}><RotateCw /> {t('Rotate')}</Button>}
                {edits.crop !== WHOLE && <Button variant="ghost" size="sm" className="rounded-full pointer-coarse:h-11" onClick={() => { setRatio(undefined); commit({ ...edits, crop: WHOLE }); }}>{t('Reset')}</Button>}
              </div>
            )}
            {(tool === 'draw' || tool === 'text') && (
              <div role="radiogroup" aria-label={t('Color')} className="flex flex-wrap gap-1">
                {COLORS.map(({ value, name }) => (
                  <button key={value} type="button" role="radio" aria-checked={color === value} aria-label={t(name)} title={t(name)} onClick={() => pickColor(value)}
                    className="grid size-10 place-items-center rounded-full focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none pointer-coarse:size-11">
                    <span className={cn('size-7 rounded-full border border-foreground/25', color === value && 'ring-2 ring-foreground ring-offset-2 ring-offset-background')} style={{ backgroundColor: value }} />
                  </button>
                ))}
              </div>
            )}
            {(tool === 'draw' || (tool === 'text' && active)) && (
              <Slider value={[tool === 'text' && active ? clamp((active.size - 0.03) / 0.17, 0, 1) : size]} min={0} max={1} step={0.02} aria-label={t('Size')}
                onValueChange={([value]) => {
                  if (tool === 'draw') setSize(value);
                  else if (active) setLive({ ...edits, captions: edits.captions.map(caption => caption.id === active.id ? { ...caption, size: 0.03 + value * 0.17 } : caption) });
                }}
                onValueCommit={() => { if (tool === 'text' && live) commit(live); }} />
            )}
            {tool === 'text' && (
              <div className="flex gap-2">
                {active && (
                  <Input value={active.text} maxLength={120} dir="auto" aria-label={t('Text')} autoFocus onFocus={(event) => event.target.select()}
                    onChange={(event) => setLive({ ...edits, captions: edits.captions.map(caption => caption.id === active.id ? { ...caption, text: event.target.value } : caption) })}
                    onBlur={() => { if (live) commit(live); }} />
                )}
                <Button variant="outline" className="shrink-0" onClick={addCaption}><Type /> {t('Add text')}</Button>
              </div>
            )}
          </div>
        </DialogBody>
        <DialogFooter className="flex-row items-center gap-2 border-t px-4 py-3 sm:px-6">
          <ScrollArea axis="x" className="min-w-0 flex-1">
            <div role="tablist" aria-label={t('Tools')} className="flex gap-1">
              {tools.map(({ id, label, icon: Icon }) => (
                <Button key={id} role="tab" aria-selected={tool === id} variant={tool === id ? 'secondary' : 'ghost'} className="shrink-0 rounded-full px-3 pointer-coarse:h-11" disabled={saving !== undefined}
                  onClick={() => { video.current?.pause(); if (id !== 'trim' && video.current) takeFrame(video.current); if (live) commit(live); setTool(id); }}>
                  <Icon /><span className="max-sm:sr-only">{label}</span>
                </Button>
              ))}
            </div>
          </ScrollArea>
          <Button className="shrink-0 rounded-full px-5" disabled={saving !== undefined || (!source && !clip)} onClick={() => void save()}>
            {saving !== undefined && <Loader2 className="motion-safe:animate-spin" />}
            {saving && isVideo ? tf('{n}%', { n: saving }) : t('Done')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** The largest crop with this shape, in the middle. */
function shaped(ratio: number, source: HTMLCanvasElement, turns: number): Box {
  const picture = turns % 2 ? source.height / source.width : source.width / source.height;
  const width = Math.min(1, ratio / picture);
  const height = Math.min(1, picture / ratio);
  return { x: (1 - width) / 2, y: (1 - height) / 2, width, height };
}

function VideoFrame({ file, element, visible, clip, onReady, onFrame, onError }: {
  file: File; element: RefObject<HTMLVideoElement | null>; visible: boolean; clip?: Clip; onReady: (clip: Clip) => void; onFrame: (video: HTMLVideoElement) => void; onError: () => void;
}) {
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    const made = URL.createObjectURL(file);
    // A file's address can only be made, and let go of, with the component on the page.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setUrl(made);
    return () => URL.revokeObjectURL(made);
  }, [file]);
  return (
    <video ref={element} src={url} controls playsInline preload="auto" muted={clip?.muted}
      className={cn('mx-auto max-h-[50dvh] w-full rounded-xl bg-black', !visible && 'hidden')}
      onLoadedData={(event) => {
        const video = event.currentTarget;
        if (!clip) {
          if (!Number.isFinite(video.duration) || !video.videoWidth) return onError();
          onReady({ duration: video.duration, start: 0, end: video.duration, muted: false });
        }
        onFrame(video);
      }}
      onTimeUpdate={(event) => { if (clip && !event.currentTarget.paused && event.currentTarget.currentTime > clip.end) event.currentTarget.pause(); }}
      onError={onError} />
  );
}

type Drag =
  | { kind: 'stroke' }
  | { kind: 'caption'; id: string; from: Point; at: Point }
  | { kind: 'crop'; corner?: Point; from: Point; box: Box };

/** The picture, with the crop frame or the pen on it. */
function Stage({ source, edits, tool, color, size, ratio, activeId, onLive, onCommit, onPick }: {
  source: HTMLCanvasElement; edits: Edits; tool: Tool; color: string; size: number; ratio?: number; activeId?: string;
  onLive: (edits: Edits) => void; onCommit: (edits: Edits) => void; onPick: (id: string | undefined) => void;
}) {
  const holder = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const drag = useRef<Drag>(undefined);
  const [room, setRoom] = useState<{ width: number; height: number }>();
  const base = useMemo(() => turnedPicture(source, edits.turns), [source, edits.turns]);
  const cropping = tool === 'crop';
  const view = cropping ? WHOLE : edits.crop;
  const shown = { width: view.width * base.width, height: view.height * base.height };
  const scale = room ? Math.min(room.width / shown.width, room.height / shown.height) : 0;
  const width = Math.round(shown.width * scale);
  const height = Math.round(shown.height * scale);

  useLayoutEffect(() => {
    const element = holder.current;
    if (!element) return;
    const measure = () => setRoom({ width: element.clientWidth, height: element.clientHeight });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  useLayoutEffect(() => {
    const element = canvas.current;
    const context = element?.getContext('2d');
    if (!element || !context || !width || !height) return;
    const density = Math.min(2, window.devicePixelRatio || 1);
    element.width = width * density;
    element.height = height * density;
    const fullWidth = (width * density) / view.width;
    const fullHeight = (height * density) / view.height;
    context.translate(-view.x * fullWidth, -view.y * fullHeight);
    context.drawImage(base, 0, 0, fullWidth, fullHeight);
    drawMarks(context, edits, fullWidth, fullHeight);
  }, [base, edits, view, width, height]);

  /** A place on the screen as a place on the whole picture. */
  const place = (event: PointerEvent): Point => {
    const rect = canvas.current?.getBoundingClientRect();
    if (!rect?.width || !rect.height) return { x: 0, y: 0 };
    return { x: view.x + ((event.clientX - rect.x) / rect.width) * view.width, y: view.y + ((event.clientY - rect.y) / rect.height) * view.height };
  };

  const cropTo = (box: Box, corner: Point | undefined, dx: number, dy: number): Box => {
    if (!corner) return { ...box, x: clamp(box.x + dx, 0, 1 - box.width), y: clamp(box.y + dy, 0, 1 - box.height) };
    // The corner across from the one that moves stays where it is.
    const fixed = { x: corner.x ? box.x : box.x + box.width, y: corner.y ? box.y : box.y + box.height };
    const most = { width: corner.x ? 1 - fixed.x : fixed.x, height: corner.y ? 1 - fixed.y : fixed.y };
    let nextWidth = clamp(box.width + (corner.x ? dx : -dx), MIN_CROP, most.width);
    let nextHeight = clamp(box.height + (corner.y ? dy : -dy), MIN_CROP, most.height);
    if (ratio) {
      const heightPerWidth = base.width / (ratio * base.height);
      nextWidth = Math.min(nextWidth, most.height / heightPerWidth);
      nextHeight = nextWidth * heightPerWidth;
    }
    return { x: corner.x ? fixed.x : fixed.x - nextWidth, y: corner.y ? fixed.y : fixed.y - nextHeight, width: nextWidth, height: nextHeight };
  };

  const start = (event: PointerEvent<HTMLElement>, corner?: Point) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    if (drag.current) return;
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    const from = place(event);
    if (cropping) drag.current = { kind: 'crop', corner, from, box: edits.crop };
    else if (tool === 'draw') {
      drag.current = { kind: 'stroke' };
      onLive({ ...edits, strokes: [...edits.strokes, { color, size: 0.005 + size * 0.05, points: [from, from] }] });
    } else {
      const context = canvas.current?.getContext('2d');
      const hit = context && captionAt(context, edits.captions, from, width / view.width, height / view.height);
      onPick(hit?.id);
      if (hit) drag.current = { kind: 'caption', id: hit.id, from, at: { x: hit.x, y: hit.y } };
    }
  };
  const move = (event: PointerEvent<HTMLElement>) => {
    const current = drag.current;
    if (!current) return;
    event.stopPropagation();
    const at = place(event);
    if (current.kind === 'crop') onLive({ ...edits, crop: cropTo(current.box, current.corner, at.x - current.from.x, at.y - current.from.y) });
    else if (current.kind === 'stroke') {
      const last = edits.strokes[edits.strokes.length - 1];
      onLive({ ...edits, strokes: [...edits.strokes.slice(0, -1), { ...last, points: [...last.points, at] }] });
    } else {
      onLive({ ...edits, captions: edits.captions.map(caption => caption.id === current.id
        ? { ...caption, x: clamp(current.at.x + at.x - current.from.x, 0, 1), y: clamp(current.at.y + at.y - current.from.y, 0, 1) } : caption) });
    }
  };
  const end = () => {
    const moved = drag.current;
    drag.current = undefined;
    if (!moved) return;
    const before = moved.kind === 'caption' ? edits.captions.find(caption => caption.id === moved.id) : undefined;
    // A tap that only picked something is not a change to undo.
    if (moved.kind === 'crop' && edits.crop === moved.box) return;
    if (moved.kind === 'caption' && before && before.x === moved.at.x && before.y === moved.at.y) return;
    onCommit(edits);
  };
  const nudge = (event: KeyboardEvent, corner?: Point) => {
    const step = event.shiftKey ? 0.1 : 0.02;
    const by = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[event.key];
    if (!by) return;
    event.preventDefault();
    event.stopPropagation();
    onCommit({ ...edits, crop: cropTo(edits.crop, corner, by[0], by[1]) });
  };

  const { crop } = edits;
  const percent = (value: number) => `${value * 100}%`;
  return (
    <div ref={holder} className="relative grid h-[50dvh] place-items-center overflow-hidden rounded-xl bg-black">
      <div dir="ltr" className="relative" style={{ width, height }}>
        <canvas ref={canvas} role="img" aria-label={t('Preview')} style={{ width, height }}
          className={cn('block touch-none select-none', tool === 'draw' ? 'cursor-crosshair' : tool === 'text' ? 'cursor-move' : '')}
          onPointerDown={cropping ? undefined : start} onPointerMove={move} onPointerUp={end} onPointerCancel={end} />
        {tool === 'text' && activeId && edits.captions.filter(caption => caption.id === activeId).map(caption => (
          <span key={caption.id} aria-hidden="true" className="pointer-events-none absolute h-0.5 w-8 -translate-x-1/2 rounded-full bg-white shadow"
            style={{ left: percent((caption.x - view.x) / view.width), top: `calc(${percent((caption.y - view.y) / view.height)} + ${(caption.size * Math.min(width / view.width, height / view.height)) / 2 + 8}px)` }} />
        ))}
        {cropping && (
          <div className="absolute inset-0 overflow-hidden">
            <div role="group" aria-label={t('Crop')} tabIndex={0} onKeyDown={(event) => nudge(event)}
              onPointerDown={(event) => start(event)} onPointerMove={move} onPointerUp={end} onPointerCancel={end}
              className="absolute cursor-move touch-none border-2 border-white shadow-[0_0_0_9999px_rgba(0,0,0,0.55)] focus-visible:outline-2 focus-visible:outline-ring"
              style={{ left: percent(crop.x), top: percent(crop.y), width: percent(crop.width), height: percent(crop.height) }} />
            {[{ x: 0, y: 0, name: 'Top left' }, { x: 1, y: 0, name: 'Top right' }, { x: 0, y: 1, name: 'Bottom left' }, { x: 1, y: 1, name: 'Bottom right' }].map(corner => (
              <button key={corner.name} type="button" aria-label={t(corner.name)} onKeyDown={(event) => nudge(event, corner)}
                onPointerDown={(event) => start(event, corner)} onPointerMove={move} onPointerUp={end} onPointerCancel={end}
                className={cn('absolute grid size-11 -translate-1/2 touch-none place-items-center rounded-full focus-visible:ring-2 focus-visible:ring-white focus-visible:outline-none', corner.x === corner.y ? 'cursor-nwse-resize' : 'cursor-nesw-resize')}
                style={{ left: percent(crop.x + corner.x * crop.width), top: percent(crop.y + corner.y * crop.height) }}>
                <span className="size-4 rounded-full border-2 border-black/40 bg-white" />
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
