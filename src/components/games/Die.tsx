import { tf } from '@/lib/i18n';
import { cn } from '@/lib/utils';

const PIPS: Record<number, [number, number][]> = {
  1: [[12, 12]],
  2: [[7, 7], [17, 17]],
  3: [[7, 7], [12, 12], [17, 17]],
  4: [[7, 7], [17, 7], [7, 17], [17, 17]],
  5: [[7, 7], [17, 7], [12, 12], [7, 17], [17, 17]],
  6: [[7, 6], [17, 6], [7, 12], [17, 12], [7, 18], [17, 18]],
};

/** One die showing `value` (1 to 6). `used` greys it out. */
export function Die({ value, used, className }: { value: number; used?: boolean; className?: string }) {
  return (
    <svg viewBox="0 0 24 24" role="img" aria-label={tf('Die: {n}', { n: value })}
      className={cn('size-11 shrink-0 drop-shadow-md motion-safe:animate-[die-roll_0.45s_ease-out] motion-safe:transition-opacity', used && 'opacity-35', className)}>
      <rect x="1.5" y="1.5" width="21" height="21" rx="5" className="fill-white stroke-stone-400" strokeWidth="1" />
      {(PIPS[value] ?? []).map(([x, y], index) => <circle key={index} cx={x} cy={y} r="2.1" className="fill-stone-900" />)}
    </svg>
  );
}
