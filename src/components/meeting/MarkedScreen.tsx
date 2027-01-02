import { memo, useCallback, useContext, useEffect, useRef, useState, type PointerEvent, type ReactNode } from 'react';
import type { Track } from 'livekit-client';
import { Eraser, MousePointer2, PenLine, Undo2 } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { t } from '@/lib/i18n';
import { cn } from '@/lib/utils';
import { MeetingVideo } from './MeetingTracks';
import { MARK_COLORS, MARK_EDGE, markPath, ScreenMarksContext, SPAN, useMarksOn, type ScreenMark } from './screenMarks';

export type MarkTool = 'point' | 'draw';

const Line = memo(function Line({ points, color }: Pick<ScreenMark, 'points' | 'color'>) {
  const d = markPath(points);
  return <g fill="none" strokeLinecap="round" strokeLinejoin="round">
    <path d={d} vectorEffect="non-scaling-stroke" stroke={MARK_EDGE} strokeWidth={6} />
    <path d={d} vectorEffect="non-scaling-stroke" stroke={MARK_COLORS[color]} strokeWidth={3.5} />
  </g>;
});

/** From the page to a part of the picture. */
function place(box: DOMRect, { clientX, clientY }: { clientX: number; clientY: number }): [number, number] {
  const part = (value: number) => Math.round(Math.min(1, Math.max(0, value)) * SPAN);
  return [part((clientX - box.left) / box.width), part((clientY - box.top) / box.height)];
}

/** A shared screen with everyone's lines and pointers exactly over its picture. With a tool, this person's too. */
export function MarkedScreen({ screen, track, label, tool, className }: {
  screen: string; track: Track; label: string; tool?: MarkTool; className?: string;
}) {
  const { session, marks, pointers } = useMarksOn(screen);
  const [shape, setShape] = useState(16 / 9);
  const pen = useRef<number>(undefined);
  const seen = (video: HTMLVideoElement) => { if (video.videoWidth && video.videoHeight) setShape(video.videoWidth / video.videoHeight); };

  // Safari scrolls the page under the finger unless the touch itself is held.
  const holdTouches = useCallback((element: HTMLDivElement | null) => {
    if (!element || !tool) return;
    const hold = (event: TouchEvent) => { if (event.cancelable) event.preventDefault(); };
    element.addEventListener('touchmove', hold, { passive: false });
    return () => element.removeEventListener('touchmove', hold);
  }, [tool]);

  // The tool put away, or the share over, in the middle of it.
  useEffect(() => {
    if (!tool) return;
    return () => {
      pen.current = undefined;
      if (tool === 'point') session?.pointEnd(); else session?.end();
    };
  }, [tool, session]);

  const start = (event: PointerEvent<HTMLDivElement>) => {
    if (!tool || !session || event.button !== 0 || !event.isPrimary) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    const [x, y] = place(event.currentTarget.getBoundingClientRect(), event);
    if (tool === 'point') { session.point(screen, x, y); return; }
    pen.current = event.pointerId;
    session.begin(screen, x, y);
  };
  const move = (event: PointerEvent<HTMLDivElement>) => {
    if (!tool || !session || !event.isPrimary) return;
    const box = event.currentTarget.getBoundingClientRect();
    if (tool === 'point') { session.point(screen, ...place(box, event)); return; }
    if (pen.current !== event.pointerId) return;
    // Every position since the last frame, not only the latest: quick lines stay round.
    const native = event.nativeEvent;
    const samples = typeof native.getCoalescedEvents === 'function' ? native.getCoalescedEvents() : [];
    session.extend((samples.length ? samples : [native]).map(sample => place(box, sample)));
  };
  const finish = (event: PointerEvent<HTMLDivElement>) => {
    if (tool === 'draw' && pen.current === event.pointerId) {
      pen.current = undefined;
      session?.end();
    } else if (tool === 'point' && event.type === (event.pointerType === 'mouse' ? 'pointerleave' : 'lostpointercapture')) session?.pointEnd();
  };

  return (
    <div className={cn('absolute inset-0 grid place-items-center [container-type:size]', className)}>
      <MeetingVideo track={track} label={label} className="absolute inset-0 size-full object-contain" onShape={seen} />
      {/* As large as the picture itself, without the bars beside it. */}
      <div ref={holdTouches} dir="ltr" data-marks style={{ aspectRatio: shape, width: `min(100cqw, ${100 * shape}cqh)` }}
        className={cn('relative', tool ? 'cursor-crosshair touch-none select-none [-webkit-touch-callout:none]' : 'pointer-events-none')}
        onPointerDown={start} onPointerMove={move} onPointerUp={finish} onPointerCancel={finish} onLostPointerCapture={finish} onPointerLeave={finish}>
        <svg aria-hidden="true" viewBox={`0 0 ${SPAN} ${SPAN}`} preserveAspectRatio="none" className="absolute inset-0 size-full">
          {marks.map(mark => <Line key={mark.key} points={mark.points} color={mark.color} />)}
        </svg>
        {pointers.map(pointer => (
          <div key={pointer.from} aria-hidden="true" style={{ left: `${pointer.x / SPAN * 100}%`, top: `${pointer.y / SPAN * 100}%` }}
            className="pointer-events-none absolute motion-safe:transition-[left,top] motion-safe:duration-75 motion-safe:ease-linear">
            <span className="absolute size-3.5 -translate-1/2 rounded-full ring-2 ring-stone-950/65" style={{ backgroundColor: MARK_COLORS[pointer.color] }} />
            {/* On the side with room for it. */}
            <bdi className={cn('absolute max-w-32 truncate rounded-full px-2 py-0.5 text-xs font-semibold whitespace-nowrap text-stone-950 shadow-sm',
              pointer.x > SPAN * 0.7 ? 'right-2.5' : 'left-2.5', pointer.y > SPAN * 0.85 ? 'bottom-2.5' : 'top-2.5')}
              style={{ backgroundColor: MARK_COLORS[pointer.color] }}>{pointer.name}</bdi>
          </div>
        ))}
      </div>
    </div>
  );
}

function Tool({ label, pressed, onClick, children }: { label: string; pressed?: boolean; onClick: () => void; children: ReactNode }) {
  return <Button type="button" size="icon-sm" variant="ghost" aria-label={label} title={label} aria-pressed={pressed} onClick={onClick}
    className={cn('size-8 shrink-0 rounded-full text-stone-50 hover:bg-stone-700 hover:text-white focus-visible:ring-inset focus-visible:ring-white pointer-coarse:size-11',
      pressed && 'bg-honey text-honey-foreground hover:bg-honey hover:text-honey-foreground')}>
    {children}
  </Button>;
}

/** Under a shared screen: point, draw, and take lines away again. */
export function MarkTools({ screen, tool, onTool }: { screen: string; tool?: MarkTool; onTool: (tool?: MarkTool) => void }) {
  const session = useContext(ScreenMarksContext);
  const { marks } = useMarksOn(screen);
  useEffect(() => {
    if (!tool) return;
    const close = (event: KeyboardEvent) => { if (event.key === 'Escape' && !event.defaultPrevented) onTool(undefined); };
    window.addEventListener('keydown', close);
    return () => window.removeEventListener('keydown', close);
  }, [tool, onTool]);
  if (!session) return null;
  const mine = marks.some(mark => mark.from === session.me);
  const all = session.clearsAll(screen);
  return <div role="group" aria-label={t('Draw on the screen')} className="flex shrink-0 items-center gap-0.5">
    {mine && <Tool label={t('Undo')} onClick={() => session.undo(screen)}><Undo2 aria-hidden="true" /></Tool>}
    {(mine || (all && marks.length > 0)) && (
      <Tool label={all ? t('Clear all drawings') : t('Clear my drawings')} onClick={() => session.clear(screen)}><Eraser aria-hidden="true" /></Tool>
    )}
    <Tool label={t('Point at the screen')} pressed={tool === 'point'} onClick={() => onTool(tool === 'point' ? undefined : 'point')}><MousePointer2 aria-hidden="true" /></Tool>
    <Tool label={t('Draw on the screen')} pressed={tool === 'draw'} onClick={() => onTool(tool === 'draw' ? undefined : 'draw')}><PenLine aria-hidden="true" /></Tool>
  </div>;
}
