import type { NostrEvent } from '@nostrify/nostrify';
import type { CSSProperties } from 'react';

import { type ColorLayout, type ColorMoment, readColorMoment } from '@/lib/social/colorMoment';
import { t } from '@/lib/i18n';
import { cn } from '@/lib/utils';

const COLUMNS = 6;

/** How each arrangement lays its colours out. Colours are plain hex, checked when read. */
function Plan({ colors, layout }: { colors: string[]; layout: ColorLayout }) {
  if (layout === 'horizontal' || layout === 'vertical') {
    return <div className={cn('flex size-full', layout === 'horizontal' && 'flex-col')}>{colors.map((color, index) => <span key={index} className="flex-1" style={{ backgroundColor: color }} />)}</div>;
  }
  if (layout === 'grid') {
    const columns = colors.length === 4 ? 2 : colors.length > 4 ? 3 : colors.length;
    return <div className="grid size-full" style={{ gridTemplateColumns: `repeat(${columns}, 1fr)` }}>{colors.map((color, index) => <span key={index} style={{ backgroundColor: color, gridColumn: index === colors.length - 1 ? 'auto / -1' : undefined }} />)}</div>;
  }
  if (layout === 'checkerboard') {
    return <div className="grid size-full" style={{ gridTemplateColumns: `repeat(${COLUMNS}, 1fr)` }}>{Array.from({ length: COLUMNS * 4 }, (_, index) => <span key={index} style={{ backgroundColor: colors[(index + Math.floor(index / COLUMNS)) % colors.length] }} />)}</div>;
  }
  const step = layout === 'star' ? 360 / colors.length : 100 / colors.length;
  const unit = layout === 'star' ? 'deg' : '%';
  const stops = colors.map((color, index) => `${color} ${index * step}${unit} ${(index + 1) * step}${unit}`).join(', ');
  const style: CSSProperties = { backgroundImage: layout === 'star' ? `conic-gradient(${stops})` : `linear-gradient(135deg, ${stops})` };
  return <div className="size-full" style={style} />;
}

export function ColorPlate({ moment, className }: { moment: ColorMoment; className?: string }) {
  return (
    <div role="img" aria-label={`${t('Color moment')}: ${moment.name ?? moment.colors.join(', ')}`} className={cn('relative overflow-hidden rounded-2xl border', className)}>
      <Plan colors={moment.colors} layout={moment.layout} />
      {moment.emoji && <span aria-hidden="true" className="absolute inset-0 grid place-items-center text-6xl drop-shadow-md">{moment.emoji}</span>}
    </div>
  );
}

/** A mood in colours (kind 3367). */
export function ColorMomentView({ event, focus, className }: { event: NostrEvent; focus?: boolean; className?: string }) {
  const moment = readColorMoment(event);
  if (!moment) return null;
  return (
    <figure className={cn('mt-2', className)}>
      <ColorPlate moment={moment} className={focus ? 'aspect-[4/3]' : 'aspect-[2/1]'} />
      {moment.name && <figcaption dir="auto" className={cn('mt-2 font-display font-bold', focus ? 'text-xl' : 'text-base')}>{moment.name}</figcaption>}
      {focus && <ul dir="ltr" className="mt-3 flex flex-wrap gap-2">{moment.colors.map((color, index) => (
        <li key={index} className="flex items-center gap-2 rounded-full border py-1 ps-1 pe-3 font-mono text-xs"><span aria-hidden="true" className="size-5 rounded-full border" style={{ backgroundColor: color }} />{color}</li>
      ))}</ul>}
    </figure>
  );
}
