import type { CSSProperties } from 'react';

import { type ChatEffect, effectMark } from '@/lib/dm/conversation';

type Vars = CSSProperties & Record<`--${string}`, string>;

const MARKS: Partial<Record<ChatEffect['name'], string[]>> = {
  fireworks: ['🎆', '✨', '🎇', '✨'],
  hearts: ['💖', '💗', '💕', '❤️'],
};

/** Hand-spread pieces: the same show every time, with nothing random in render. */
const PIECES = Array.from({ length: 26 }, (_, i) => ({
  x: (i * 37 + 7) % 94,
  y: 8 + ((i * 23) % 44),
  delay: (i * 89) % 1100,
  size: 28 + ((i * 13) % 5) * 7,
  sway: ((i * 29) % 9) - 4,
  spin: ((i * 53) % 70) - 35,
}));

/**
 * Fireworks, hearts or emoji rain drawn with CSS, for when the 3D effects can't play (still
 * loading, no WebGL, reduced motion). Sent ones float up from the bottom. Purely decorative and
 * never in the way of a tap.
 */
export function EffectShower({ effect, outgoing }: { effect: ChatEffect; outgoing: boolean }) {
  const marks = MARKS[effect.name] ?? [effectMark(effect)];
  const pieces = outgoing ? PIECES.slice(0, 12) : PIECES;
  return (
    <div
      className="effect-shower pointer-events-none fixed inset-0 z-[95] overflow-hidden"
      data-kind={effect.name}
      data-rise={outgoing || effect.name === 'hearts' ? '' : undefined}
      aria-hidden="true"
    >
      {effect.name === 'fireworks' && !outgoing && <div className="effect-night absolute inset-0" />}
      {pieces.map(({ x, y, delay, size, sway, spin }, i) => (
        <span
          key={i}
          className="effect-piece"
          style={{
            '--x': `${x}%`, '--y': `${y}%`, '--delay': `${delay}ms`, '--s': `${size}px`, '--sway': `${sway}vw`, '--spin': `${spin}deg`,
          } as Vars}
        >
          {marks[i % marks.length]}
        </span>
      ))}
      <div className="effect-center absolute inset-0">{effectMark(effect)}</div>
    </div>
  );
}
