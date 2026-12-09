import { BombMark } from '@/components/buzz/BombMark';
import { type ChatEffect, effectMark } from '@/lib/dm/conversation';
import { cn } from '@/lib/utils';

const BURST_COLORS = ['#f472b6', '#facc15', '#a78bfa', '#38bdf8'];

/** A firework burst: rays of alternating length with a spark at each tip. Worked out once, nothing random. */
const RAYS = Array.from({ length: 12 }, (_, i) => {
  const angle = (i * Math.PI) / 6 - Math.PI / 2;
  const reach = i % 2 ? 15 : 19;
  const at = (distance: number) => [24 + Math.cos(angle) * distance, 24 + Math.sin(angle) * distance].map((n) => +n.toFixed(2));
  const [x1, y1] = at(6.5);
  const [x2, y2] = at(reach);
  const [cx, cy] = at(reach + 3.5);
  return { x1, y1, x2, y2, cx, cy, color: BURST_COLORS[i % BURST_COLORS.length] };
});

/**
 * An effect's picture: the cartoon bomb, a drawn firework burst (the 🎆 emoji is a framed
 * picture on Apple devices), or the effect's emoji. All in SVG so they scale with the size
 * classes alike. Decorative: say what it is in nearby text.
 */
export function EffectMark({ effect, lit = false, className }: { effect: ChatEffect; lit?: boolean; className?: string }) {
  if (effect.name === 'bomb') return <BombMark lit={lit} className={className} />;
  return (
    <svg viewBox="0 0 48 48" className={cn('overflow-visible', className)} aria-hidden="true" focusable="false">
      {effect.name === 'fireworks' ? (
        <>
          {RAYS.map(({ x1, y1, x2, y2, cx, cy, color }) => (
            <g key={`${x2}:${y2}`}>
              <line x1={x1} y1={y1} x2={x2} y2={y2} stroke={color} strokeWidth="3" strokeLinecap="round" />
              <circle cx={cx} cy={cy} r="2" fill={color} />
            </g>
          ))}
          <circle cx="24" cy="24" r="4" fill="#fff7d6" />
        </>
      ) : (
        <text x="24" y="25" textAnchor="middle" dominantBaseline="central" fontSize="38">
          {effectMark(effect)}
        </text>
      )}
    </svg>
  );
}
