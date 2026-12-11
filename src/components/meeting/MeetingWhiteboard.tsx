import { memo, useCallback, useEffect, useId, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { createPortal } from 'react-dom';
import { Eraser, Maximize2, Minimize2, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useBackDismiss } from '@/hooks/useBackDismiss';
import { cn } from '@/lib/utils';
import { BOARD_HEIGHT, BOARD_WIDTH, INKS, MAX_POINTS, MAX_STROKES, type Ink, type Stroke } from './whiteboardProtocol';

import { t, tf } from '@/lib/i18n';
type Point = [number, number];
type Draft = { pointer: number | 'keyboard'; ink: Ink; points: number[] };

/** How far (in board units) the pen moves before the next point counts: steadies a shaky hand, spares points. */
const MIN_STEP = 3;

/** A curve through the points: each corner is rounded off through the midpoints beside it, like handwriting. */
function inkPath(points: number[]): string {
  const last = points.length - 2;
  let d = `M${points[0]} ${points[1]}`;
  for (let i = 2; i < last; i += 2) {
    d += `Q${points[i]} ${points[i + 1]} ${(points[i] + points[i + 2]) / 2} ${(points[i + 1] + points[i + 3]) / 2}`;
  }
  return d + `L${points[last]} ${points[last + 1]}`;
}

function Mark({ ink, points }: Pick<Stroke, 'ink' | 'points'>) {
  if (points.length === 2) return <circle cx={points[0]} cy={points[1]} r={2} fill={INKS[ink]} />;
  return <path d={inkPath(points)} fill="none" stroke={INKS[ink]} strokeWidth={4}
    strokeLinecap="round" strokeLinejoin="round" />;
}
const Marks = memo(function Marks({ strokes }: { strokes: Stroke[] }) {
  return <g>{strokes.map(s => <Mark key={s.id} ink={s.ink} points={s.points} />)}</g>;
});

function boundedPoint(x: number, y: number): Point {
  return [Math.round(Math.min(BOARD_WIDTH, Math.max(0, x))), Math.round(Math.min(BOARD_HEIGHT, Math.max(0, y)))];
}

/** From the screen to the board's own units, wherever the board is drawn and however large. */
function toBoard(svg: SVGSVGElement) {
  const matrix = svg.getScreenCTM()?.inverse();
  return (x: number, y: number): Point | undefined => {
    if (!matrix) return;
    const p = new DOMPoint(x, y).matrixTransform(matrix);
    if (Number.isFinite(p.x) && Number.isFinite(p.y)) return boundedPoint(p.x, p.y);
  };
}

/** Stable, so it runs once as the element appears, not at every render. */
const focusOnArrival = (element: HTMLElement | null) => element?.focus({ preventScroll: true });

const PEN_LABEL: Record<Ink, string> = { Ink: t('Ink pen'), Blue: t('Blue pen'), Berry: t('Berry pen'), Green: t('Green pen') };

interface Props {
  strokes: Stroke[];
  connected: boolean;
  draw: (ink: Ink, points: number[]) => void;
  /** Clears the board for everyone. */
  clear: () => void;
  /** Who cleared the board, shown while it is still empty. */
  notice: string;
  sync: () => void;
}

export function MeetingWhiteboard({ strokes, connected, draw, clear, notice, sync }: Props) {
  const [ink, setInk] = useState<Ink>('Ink');
  const [preview, setPreview] = useState<Draft>();
  const [cursor, setCursor] = useState<Point>([BOARD_WIDTH / 2, BOARD_HEIGHT / 2]);
  const [keyboard, setKeyboard] = useState(false);
  // The whole screen for the board: on a phone, room enough to write.
  const [expanded, setExpanded] = useState(false);
  // Clearing takes a second press: it takes everyone's drawings away.
  const [confirming, setConfirming] = useState(false);
  const surface = useRef<SVGSVGElement>(null);
  const draft = useRef<Draft>(undefined);
  const overlay = useRef<HTMLDivElement>(null);
  const expandButton = useRef<HTMLButtonElement>(null);
  const wasExpanded = useRef(false);
  const hint = useId();

  useBackDismiss(expanded, () => setExpanded(false));
  useEffect(() => {
    if (expanded) overlay.current?.focus({ preventScroll: true });
    else if (wasExpanded.current) expandButton.current?.focus({ preventScroll: true });
    wasExpanded.current = expanded;
  }, [expanded]);

  // Safari ignores touch-action on the drawing itself and inside scrolling panels: the page
  // scrolled under the finger and the stroke was cancelled. Holding the touch keeps it on the board.
  const holdTouches = useCallback((element: HTMLDivElement | null) => {
    if (!element || !connected) return;
    const hold = (event: TouchEvent) => { if (event.cancelable) event.preventDefault(); };
    element.addEventListener('touchmove', hold, { passive: false });
    return () => element.removeEventListener('touchmove', hold);
  }, [connected]);

  function update(value?: Draft) {
    draft.current = value;
    setPreview(value);
  }
  function extend(p: Point) {
    const current = draft.current;
    if (!current) return;
    let points = current.points;
    const last = points.length - 2;
    if (Math.hypot(p[0] - points[last], p[1] - points[last + 1]) < MIN_STEP) return;
    // Thin the existing path when full, leaving room for the actual endpoint.
    if (points.length >= MAX_POINTS * 2) points = points.filter((_, i) => i % 4 < 2);
    update({ ...current, points: [...points, ...p] });
  }
  function finish() {
    const current = draft.current;
    update();
    if (current && connected) draw(current.ink, current.points);
  }
  function start(event: PointerEvent<SVGSVGElement>) {
    if (!connected || draft.current || event.button !== 0 || !event.isPrimary) return;
    const point = toBoard(event.currentTarget)(event.clientX, event.clientY);
    if (!point) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    setKeyboard(false);
    update({ pointer: event.pointerId, ink, points: point });
  }
  function move(event: PointerEvent<SVGSVGElement>) {
    if (event.pointerId !== draft.current?.pointer) return;
    const at = toBoard(event.currentTarget);
    // Every position since the last frame, not only the latest: quick strokes stay round.
    const native = event.nativeEvent;
    const samples = typeof native.getCoalescedEvents === 'function' ? native.getCoalescedEvents() : [];
    for (const sample of samples.length ? samples : [native]) {
      const point = at(sample.clientX, sample.clientY);
      if (point) extend(point);
    }
  }
  function keyDown(event: KeyboardEvent<SVGSVGElement>) {
    if (!connected || (draft.current && draft.current.pointer !== 'keyboard')) return;
    const step = event.shiftKey ? 25 : 5;
    const [x, y] = cursor;
    let next: Point;
    switch (event.key) {
      case 'ArrowLeft': next = boundedPoint(x - step, y); break;
      case 'ArrowRight': next = boundedPoint(x + step, y); break;
      case 'ArrowUp': next = boundedPoint(x, y - step); break;
      case 'ArrowDown': next = boundedPoint(x, y + step); break;
      case ' ':
      case 'Enter':
        event.preventDefault();
        if (event.repeat) return;
        setKeyboard(true);
        if (draft.current) finish();
        else update({ pointer: 'keyboard', ink, points: cursor });
        return;
      case 'Escape':
        // Without a stroke under way, Escape is left to close the full-screen board.
        if (!draft.current) return;
        event.preventDefault();
        update();
        return;
      default: return;
    }
    event.preventDefault();
    setKeyboard(true);
    setCursor(next);
    extend(next);
  }

  function clearAll() {
    clear();
    setConfirming(false);
    surface.current?.focus({ preventScroll: true });
  }

  const expandLabel = expanded ? t('Exit full screen') : t('Full screen');
  const toolbar = <div className="space-y-2">
  <div className="flex flex-wrap items-center justify-between gap-2">
    <div className="flex flex-wrap gap-1" role="group" aria-label={t('Pen color')}>
      {(Object.keys(INKS) as Ink[]).map(color =>
        <Button key={color} type="button" size="icon" variant={ink === color ? 'outline' : 'ghost'}
          aria-label={PEN_LABEL[color]} title={PEN_LABEL[color]} aria-pressed={ink === color}
          className="pointer-coarse:size-11" onClick={() => setInk(color)}>
          <span className="size-4 rounded-full pointer-coarse:size-5" style={{ backgroundColor: INKS[color] }} />
        </Button>)}
    </div>
    <div className="flex items-center gap-1">
      <Button type="button" size="sm" variant="ghost" className="pointer-coarse:h-11" disabled={!connected} onClick={sync}>
        <RefreshCw />{t('Sync board')}
      </Button>
      <Button type="button" size="sm" variant="ghost" className="pointer-coarse:h-11" title={t('Clear board')} aria-expanded={confirming}
        disabled={!connected || !strokes.length} onClick={() => setConfirming(open => !open)}>
        <Eraser />{t('Clear')}
      </Button>
      <Button ref={expandButton} type="button" size="icon" variant="ghost" aria-label={expandLabel} title={expandLabel}
        className="pointer-coarse:size-11" onClick={() => setExpanded(open => !open)}>
        {expanded ? <Minimize2 /> : <Maximize2 />}
      </Button>
    </div>
  </div>
  {confirming && connected && strokes.length > 0 && (
    <div role="group" aria-label={t('Clear board')} className="flex flex-wrap items-center gap-2 rounded-lg border bg-muted/40 p-2"
      onKeyDown={e => { if (e.key === 'Escape') { e.preventDefault(); setConfirming(false); } }}>
      <span className="me-auto text-sm font-medium">{t('Clear the board for everyone?')}</span>
      <div className="ms-auto flex gap-2">
        <Button ref={focusOnArrival} type="button" size="sm" variant="ghost" className="pointer-coarse:h-11" onClick={() => setConfirming(false)}>{t('Cancel')}</Button>
        <Button type="button" size="sm" variant="destructive" className="pointer-coarse:h-11" onClick={clearAll}>
          <Eraser />{t('Clear')}
        </Button>
      </div>
    </div>
  )}
  {notice && !strokes.length && <p role="status" className="text-sm text-muted-foreground">{notice}</p>}
  </div>;

  const board = <div ref={holdTouches} className={cn('overflow-hidden rounded-xl border bg-white select-none [-webkit-touch-callout:none]',
    connected && 'touch-none overscroll-contain',
    // As large as the screen allows at the board's own shape, below the toolbar.
    expanded && 'w-[min(100%,calc((100dvh-6rem)*5/3))] shadow-sm')}>
    <svg ref={surface} viewBox={`0 0 ${BOARD_WIDTH} ${BOARD_HEIGHT}`}
      className={cn('block aspect-[5/3] w-full select-none bg-white focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-blue-700',
        !expanded && 'max-h-[55dvh]', connected && 'touch-none')}
      tabIndex={connected ? 0 : -1} role="application" aria-label={t('Shared drawing surface')} aria-describedby={hint}
      onPointerDown={start} onPointerMove={move}
      onPointerUp={e => { if (draft.current?.pointer === e.pointerId) { move(e); finish(); } }}
      // The browser took the touch away (a system gesture, the palm, a scroll): keep what was drawn.
      onLostPointerCapture={e => { if (draft.current?.pointer === e.pointerId) finish(); }}
      onPointerCancel={e => { if (draft.current?.pointer === e.pointerId) finish(); }}
      onKeyDown={keyDown}
      // The keyboard pen shows for keyboard focus only, not after a finger or mouse lands.
      onFocus={e => setKeyboard(e.currentTarget.matches(':focus-visible'))}
      onBlur={() => { setKeyboard(false); if (draft.current?.pointer === 'keyboard') update(); }}>
      <Marks strokes={strokes} />
      {preview && <Mark points={preview.points} ink={preview.ink} />}
      {keyboard && <circle cx={cursor[0]} cy={cursor[1]} r={8} fill="none" stroke="#475569" strokeWidth={2} />}
    </svg>
  </div>;
  const keyboardHint = <p id={hint} className="sr-only">{t('Use arrow keys to move the pen. Hold Shift for larger steps. Press Space to start or finish a stroke, or Escape to cancel.')}</p>;

  if (expanded) return createPortal(
    <div ref={overlay} tabIndex={-1} role="dialog" aria-modal="true" aria-label={t('Whiteboard')}
      onKeyDown={e => { if (e.key === 'Escape' && !e.defaultPrevented) setExpanded(false); }}
      className="fixed inset-0 z-[90] flex touch-none flex-col gap-3 overscroll-none bg-background pt-[max(0.75rem,var(--safe-top))] pr-[max(0.75rem,env(safe-area-inset-right))] pb-[max(0.75rem,var(--safe-bottom))] pl-[max(0.75rem,env(safe-area-inset-left))] text-foreground outline-none animate-in fade-in duration-150 motion-reduce:animate-none">
      {toolbar}
      <div className="grid min-h-0 flex-1 place-items-center">{board}</div>
      <p className="hidden text-center text-sm text-muted-foreground max-sm:portrait:block">{t('Turn your phone for more room')}</p>
      {keyboardHint}
    </div>,
    document.body,
  );

  return <div className="min-w-0 space-y-3">
    {toolbar}
    {board}
    <p className="text-sm text-muted-foreground">{tf('Draw to share a stroke. The board keeps the latest {n} strokes.', { n: MAX_STROKES })}</p>
    {keyboardHint}
  </div>;
}
