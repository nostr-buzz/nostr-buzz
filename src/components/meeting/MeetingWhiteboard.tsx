import { memo, useId, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { BOARD_HEIGHT, BOARD_WIDTH, INKS, MAX_POINTS, MAX_STROKES, newStroke, type Ink, type Stroke } from './whiteboardProtocol';

import { t, tf } from '@/lib/i18n';
type Point = [number, number];
type Draft = { pointer: number | 'keyboard'; ink: Ink; points: number[] };

function Mark({ ink, points }: Pick<Stroke, 'ink' | 'points'>) {
  if (points.length === 2) return <circle cx={points[0]} cy={points[1]} r={2} fill={INKS[ink]} />;
  return <polyline points={points.join(' ')} fill="none" stroke={INKS[ink]} strokeWidth={4}
    strokeLinecap="round" strokeLinejoin="round" />;
}
const Marks = memo(function Marks({ strokes }: { strokes: Stroke[] }) {
  return <g>{strokes.map(s => <Mark key={s.id} ink={s.ink} points={s.points} />)}</g>;
});

function boundedPoint(x: number, y: number): Point {
  return [Math.round(Math.min(BOARD_WIDTH, Math.max(0, x))), Math.round(Math.min(BOARD_HEIGHT, Math.max(0, y)))];
}

function pointerPoint(event: PointerEvent<SVGSVGElement>): Point | undefined {
  const matrix = event.currentTarget.getScreenCTM();
  if (!matrix) return;
  const p = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse());
  if (Number.isFinite(p.x) && Number.isFinite(p.y)) return boundedPoint(p.x, p.y);
}

const PEN_LABEL: Record<Ink, string> = { Ink: t('Ink pen'), Blue: t('Blue pen'), Berry: t('Berry pen'), Green: t('Green pen') };

interface Props {
  strokes: Stroke[];
  connected: boolean;
  draw: (stroke: Stroke) => void;
  sync: () => void;
}

export function MeetingWhiteboard({ strokes, connected, draw, sync }: Props) {
  const [ink, setInk] = useState<Ink>('Ink');
  const [preview, setPreview] = useState<Draft>();
  const [cursor, setCursor] = useState<Point>([BOARD_WIDTH / 2, BOARD_HEIGHT / 2]);
  const [keyboard, setKeyboard] = useState(false);
  const draft = useRef<Draft>(undefined);
  const hint = useId();

  function update(value?: Draft) {
    draft.current = value;
    setPreview(value);
  }
  function extend(p: Point) {
    const current = draft.current;
    if (!current) return;
    let points = current.points;
    if (points.at(-2) === p[0] && points.at(-1) === p[1]) return;
    // Thin the existing path when full, leaving room for the actual endpoint.
    if (points.length >= MAX_POINTS * 2) points = points.filter((_, i) => i % 4 < 2);
    update({ ...current, points: [...points, ...p] });
  }
  function finish() {
    const current = draft.current;
    update();
    if (current && connected) draw(newStroke(current.ink, current.points));
  }
  function start(event: PointerEvent<SVGSVGElement>) {
    if (!connected || draft.current || event.button !== 0 || !event.isPrimary) return;
    const point = pointerPoint(event);
    if (!point) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    setKeyboard(false);
    update({ pointer: event.pointerId, ink, points: point });
  }
  function move(event: PointerEvent<SVGSVGElement>) {
    if (event.pointerId !== draft.current?.pointer) return;
    const point = pointerPoint(event);
    if (point) extend(point);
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
      case 'Escape': update(); return;
      default: return;
    }
    event.preventDefault();
    setKeyboard(true);
    setCursor(next);
    extend(next);
  }

  return <div className="min-w-0 space-y-3">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div className="flex flex-wrap gap-1" role="group" aria-label={t('Pen color')}>
        {(Object.keys(INKS) as Ink[]).map(color =>
          <Button key={color} type="button" size="icon" variant={ink === color ? 'outline' : 'ghost'}
            aria-label={PEN_LABEL[color]} title={PEN_LABEL[color]} aria-pressed={ink === color}
            onClick={() => setInk(color)}>
            <span className="size-4 rounded-full" style={{ backgroundColor: INKS[color] }} />
          </Button>)}
      </div>
      <Button type="button" size="sm" variant="ghost" disabled={!connected} onClick={sync}><RefreshCw />{t('Sync board')}</Button>
    </div>
    <div className="overflow-hidden rounded-xl border bg-white">
      <svg viewBox={`0 0 ${BOARD_WIDTH} ${BOARD_HEIGHT}`} className="block aspect-[5/3] max-h-[55dvh] w-full touch-none select-none bg-white focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-blue-700"
        tabIndex={connected ? 0 : -1} role="application" aria-label={t('Shared drawing surface')} aria-describedby={hint}
        onPointerDown={start} onPointerMove={move}
        onPointerUp={e => { if (draft.current?.pointer === e.pointerId) { move(e); finish(); } }}
        onLostPointerCapture={e => { if (draft.current?.pointer === e.pointerId) update(); }}
        onPointerCancel={e => { if (draft.current?.pointer === e.pointerId) update(); }}
        onKeyDown={keyDown} onFocus={() => setKeyboard(true)}
        onBlur={() => { setKeyboard(false); if (draft.current?.pointer === 'keyboard') update(); }}>
        <Marks strokes={strokes} />
        {preview && <Mark points={preview.points} ink={preview.ink} />}
        {keyboard && <circle cx={cursor[0]} cy={cursor[1]} r={8} fill="none" stroke="#475569" strokeWidth={2} />}
      </svg>
    </div>
    <p className="text-sm text-muted-foreground">{tf('Draw to share a stroke. The board keeps the latest {n} strokes.', { n: MAX_STROKES })}</p>
    <p id={hint} className="sr-only">{t('Use arrow keys to move the pen. Hold Shift for larger steps. Press Space to start or finish a stroke, or Escape to cancel.')}</p>
  </div>;
}
