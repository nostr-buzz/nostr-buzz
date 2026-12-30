import { Download, Maximize2, Pause, Play, X } from 'lucide-react';
import { type KeyboardEvent, type PointerEvent, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';

import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Skeleton } from '@/components/ui/skeleton';
import { useObjectLibrary } from '@/hooks/useObjectLibrary';
import { useToast } from '@/hooks/useToast';
import { t } from '@/lib/i18n';
import { saveBlobUrl } from '@/lib/media/blobs';
import type { Object3D } from '@/lib/social/object3d';
import { buildObject, objectFile, type ObjectLibrary } from '@/lib/social/objectScene';
import { type ObjectView as Shown, showObject } from '@/lib/social/objectStage';
import { cn } from '@/lib/utils';

/** In a list it makes one round, and then waits to be touched. */
const ONE_ROUND = 16;
const TAP = 6;
const lessMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

interface StageProps {
  object: Object3D;
  author: string;
  name: string;
  library: ObjectLibrary;
  size: 'list' | 'page' | 'whole';
  spinning: boolean;
  onGrab?: () => void;
  onOpen?: () => void;
  className?: string;
}

function Stage({ object, author, name, library, size, spinning, onGrab, onOpen, className }: StageProps) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const view = useRef<Shown>(null);
  const grabbed = useRef(onGrab);
  const pressed = useRef<{ x: number; y: number }>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'failed'>('loading');
  const [dark, setDark] = useState(false);
  useEffect(() => { grabbed.current = onGrab; });

  useEffect(() => {
    const target = canvas.current;
    if (!target) return;
    let stop = () => {};
    try {
      const built = buildObject(object, author, library);
      stop = built.dispose;
      const shown = showObject(target, built, {
        whole: size === 'whole', still: lessMotion(), turning: size === 'list' ? ONE_ROUND : Infinity,
        onDrawn: () => setState('ready'), onGrab: () => grabbed.current?.(),
      });
      view.current = shown;
      stop = () => { shown.dispose(); built.dispose(); view.current = null; };
      setDark(built.dark);
    } catch {
      // No WebGL here.
      setState('failed');
    }
    return () => stop();
  }, [object, author, library, size]);
  useEffect(() => { if (size !== 'list') view.current?.spin(spinning); }, [spinning, size, object, author, library]);

  const keys = (event: KeyboardEvent) => {
    const turn = { ArrowLeft: [-0.2, 0], ArrowRight: [0.2, 0], ArrowUp: [0, -0.2], ArrowDown: [0, 0.2] }[event.key];
    if (turn) view.current?.turn(turn[0], turn[1]);
    else if (size === 'whole' && (event.key === '+' || event.key === '=')) view.current?.zoom(0.85);
    else if (size === 'whole' && event.key === '-') view.current?.zoom(1.18);
    else return;
    event.preventDefault();
    onGrab?.();
  };
  const release = (event: PointerEvent) => {
    const from = pressed.current;
    pressed.current = null;
    if (from && Math.hypot(event.clientX - from.x, event.clientY - from.y) < TAP) onOpen?.();
  };
  return (
    // A dark object stands on light ground and a bright one on dark, in either theme.
    <div className={cn('relative overflow-hidden', dark ? 'bg-zinc-200' : 'bg-zinc-900', className)}>
      <canvas ref={canvas} role="img" aria-label={`${t('3D object')}: ${name}`} tabIndex={size === 'list' ? undefined : 0} onKeyDown={size === 'list' ? undefined : keys}
        // The card around it opens on a click; here a press turns the object, and only a tap opens it.
        onClick={(event) => event.stopPropagation()} onPointerDown={(event) => { pressed.current = { x: event.clientX, y: event.clientY }; }} onPointerUp={release} onPointerCancel={() => { pressed.current = null; }}
        className="pointer-events-auto absolute inset-0 block size-full cursor-grab outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset active:cursor-grabbing" />
      {state === 'loading' && <Skeleton className="pointer-events-none absolute inset-0 rounded-none" />}
      {state === 'failed' && <p className="absolute inset-0 grid place-items-center bg-muted p-6 text-center text-muted-foreground">{t("3D can't be shown in this browser.")}</p>}
    </div>
  );
}

/** A 3D object to turn with a finger or the mouse. `focus` is its own page, with its buttons. */
export function ObjectView({ object, author, name, focus, to, className }: { object: Object3D; author: string; name: string; focus?: boolean; to: string; className?: string }) {
  const navigate = useNavigate();
  const { toast } = useToast();
  const library = useObjectLibrary(object, author);
  const [spinning, setSpinning] = useState(() => !lessMotion());
  const [whole, setWhole] = useState(false);
  const [saving, setSaving] = useState(false);
  const shape = focus ? 'aspect-square max-h-[70vh] w-full' : 'aspect-[4/3] w-full';
  if (!library) return <Skeleton className={cn('rounded-2xl', shape, className)} />;

  const save = async () => {
    setSaving(true);
    const built = buildObject(object, author, library);
    try {
      const url = URL.createObjectURL(await objectFile(built));
      saveBlobUrl(url, `${name.replace(/[\\/:*?"<>|]/g, '-').slice(0, 100)}.glb`);
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch {
      toast({ title: t('Could not save the file'), variant: 'destructive' });
    }
    built.dispose();
    setSaving(false);
  };
  const stage = { object, author, name, library, spinning, onGrab: () => setSpinning(false) };
  const spin = (
    <Button type="button" variant="secondary" size="icon" className="rounded-full pointer-coarse:size-11" aria-label={spinning ? t('Stop turning') : t('Turn it')} onClick={() => setSpinning(!spinning)}>
      {spinning ? <Pause /> : <Play />}
    </Button>
  );
  if (!focus) return <Stage {...stage} size="list" onOpen={() => navigate(to)} className={cn('rounded-2xl', shape, className)} />;
  return (
    <div className={cn('relative', className)}>
      {/* One at a time: the whole screen takes over from the page. */}
      {whole ? <div className={cn('rounded-2xl bg-muted', shape)} /> : <Stage {...stage} size="page" className={cn('rounded-2xl', shape)} />}
      {/* At the two corners: the middle is where an object stands. */}
      <div className="pointer-events-none absolute inset-x-3 bottom-3 flex gap-2 [&>button]:pointer-events-auto">
        {spin}
        <span className="flex-1" />
        <Button type="button" variant="secondary" size="icon" className="rounded-full pointer-coarse:size-11" aria-label={t('Save as a 3D file')} disabled={saving} onClick={() => void save()}><Download /></Button>
        <Button type="button" variant="secondary" size="icon" className="rounded-full pointer-coarse:size-11" aria-label={t('Full screen')} onClick={() => setWhole(true)}><Maximize2 /></Button>
      </div>
      <Dialog open={whole} onOpenChange={setWhole}>
        <DialogContent flush showCloseButton={false} onOpenAutoFocus={(event) => event.preventDefault()} className="flex h-[100dvh] max-h-[100dvh] flex-col gap-0 overflow-hidden sm:h-[92dvh] sm:max-w-5xl">
          <header className="flex h-14 shrink-0 items-center gap-2 border-b px-2 sm:px-3">
            <Button type="button" variant="ghost" size="icon" className="rounded-full pointer-coarse:size-11" aria-label={t('Close')} onClick={() => setWhole(false)}><X className="size-5" /></Button>
            <DialogTitle dir="auto" className="min-w-0 flex-1 truncate font-display text-lg font-bold">{name}</DialogTitle>
            <DialogDescription className="sr-only">{t('3D object')}</DialogDescription>
            {spin}
          </header>
          <Stage {...stage} size="whole" className="min-h-0 flex-1" />
        </DialogContent>
      </Dialog>
    </div>
  );
}
