import { GripVertical, X } from 'lucide-react';
import { Reorder, useDragControls } from 'motion/react';
import { type KeyboardEvent, useState } from 'react';

import { Artwork, TrackBy } from '@/components/media/TrackPlayer';
import { Button } from '@/components/ui/button';
import { t, tf } from '@/lib/i18n';
import type { Track } from '@/lib/media/player';

/** Songs one drags into another order by their handle, or moves with the arrow keys on it. */
export function SortableSongs({ tracks, label, onMove, onRemove, onPlay }: {
  tracks: readonly Track[];
  label: string;
  onMove: (from: number, to: number) => void;
  onRemove: (index: number) => void;
  onPlay?: (index: number) => void;
}) {
  // The order under the finger. It is saved once, when the song is let go.
  const [dragged, setDragged] = useState<readonly Track[]>();
  const shown = dragged ?? tracks;
  const drop = (track: Track) => {
    const from = tracks.findIndex(({ key }) => key === track.key);
    const to = shown.findIndex(({ key }) => key === track.key);
    setDragged(undefined);
    if (from >= 0 && to >= 0 && from !== to) onMove(from, to);
  };
  return (
    <Reorder.Group as="ol" axis="y" values={[...shown]} onReorder={setDragged} aria-label={label}>
      {shown.map((track, index) => (
        <Row key={track.key} track={track} onDrop={() => drop(track)} onRemove={() => onRemove(index)} onPlay={onPlay && (() => onPlay(index))}
          onStep={(by) => { if (tracks[index + by]) onMove(index, index + by); }} />
      ))}
    </Reorder.Group>
  );
}

function Row({ track, onDrop, onStep, onRemove, onPlay }: { track: Track; onDrop: () => void; onStep: (by: -1 | 1) => void; onRemove: () => void; onPlay?: () => void }) {
  const controls = useDragControls();
  const step = (event: KeyboardEvent) => {
    if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
    event.preventDefault();
    event.stopPropagation();
    onStep(event.key === 'ArrowUp' ? -1 : 1);
  };
  const face = (
    <>
      <Artwork src={track.image} seed={track.key} className="size-11" />
      <span className="min-w-0 flex-1">
        <span dir="auto" className="block truncate font-medium">{track.title}</span>
        <TrackBy track={track} className="block truncate text-sm text-muted-foreground" />
      </span>
    </>
  );
  const box = 'flex min-h-14 min-w-0 flex-1 items-center gap-3 rounded-xl py-1.5 ps-2 text-start';
  return (
    <Reorder.Item as="li" value={track} dragListener={false} dragControls={controls} onDragEnd={onDrop} className="relative flex items-center rounded-xl hover:bg-foreground/5">
      {onPlay ? <button type="button" onClick={onPlay} aria-label={tf('Play {title}', { title: track.title })} className={`${box} focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring`}>{face}</button>
        : <span className={box}>{face}</span>}
      <Button type="button" variant="ghost" size="icon" className="rounded-full text-muted-foreground pointer-coarse:size-11" aria-label={tf('Remove {name}', { name: track.title })} onClick={onRemove}><X /></Button>
      <button type="button" aria-label={tf('Move {name}', { name: track.title })} title={t('Drag to move')} onPointerDown={(event) => controls.start(event)} onKeyDown={step}
        className="grid size-9 shrink-0 cursor-grab touch-none place-items-center rounded-full text-muted-foreground focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring active:cursor-grabbing pointer-coarse:size-11">
        <GripVertical aria-hidden="true" className="size-4" />
      </button>
    </Reorder.Item>
  );
}
