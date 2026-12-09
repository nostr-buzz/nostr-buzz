import type { CSSProperties } from 'react';

import { BombMark } from '@/components/buzz/BombMark';
import { t } from '@/lib/i18n';
import { BOMB_FUSE_MS } from '@/lib/sounds';

/** How long the blast stays on screen, from the bomb landing to the last puff of smoke. */
export const BOMB_BLAST_MS = BOMB_FUSE_MS + 1900;

type Vars = CSSProperties & Record<`--${string}`, string>;

const DEBRIS_COLORS = ['#ffd43b', '#ff922b', '#f03e3e', '#fff3bf', '#495057'];

/** Hand-spread pieces: the same explosion every time, with nothing random in render. */
const DEBRIS = Array.from({ length: 18 }, (_, i) => ({
  angle: i * 20 + ((i * 7) % 11) - 5,
  distance: 30 + ((i * 17) % 23),
  size: 6 + ((i * 5) % 9),
  color: DEBRIS_COLORS[i % DEBRIS_COLORS.length],
  delay: (i % 3) * 25,
  round: i % 2 === 0,
}));

const SMOKE = [
  { x: -16, y: -4, size: 30, delay: 120 },
  { x: 13, y: -9, size: 34, delay: 180 },
  { x: -3, y: 9, size: 28, delay: 240 },
  { x: 19, y: 7, size: 24, delay: 300 },
  { x: -21, y: 11, size: 22, delay: 360 },
];

/**
 * The bomb's moment on screen, drawn with CSS: it drops in with its fuse sparking, swells, then
 * blows up in a flash, a fireball, a comic BOOM, shock rings, debris and smoke, and the bee gets
 * flung out. Shown when the 3D effects can't play (still loading, no WebGL, reduced motion).
 * Purely decorative (the toast says what happened) and never in the way of a tap.
 */
export function BombBlast() {
  return (
    <div
      className="bomb-blast pointer-events-none fixed inset-0 z-[95] overflow-hidden"
      style={{ '--fuse': `${BOMB_FUSE_MS}ms` } as Vars}
      aria-hidden="true"
    >
      <div className="bomb-dim absolute inset-0" />
      <div className="bomb-stage absolute inset-0">
        <div className="bomb-heat" />
        <div className="bomb-fireball" />
        {SMOKE.map(({ x, y, size, delay }) => (
          <span
            key={`${x}:${y}`}
            className="bomb-smoke"
            style={{ '--x': `${x}vmin`, '--y': `${y}vmin`, '--s': `${size}vmin`, '--delay': `${delay}ms` } as Vars}
          />
        ))}
        <div className="bomb-burst bomb-burst-back" />
        <div className="bomb-burst" />
        <div className="bomb-ring" />
        <div className="bomb-ring bomb-ring-late" />
        {DEBRIS.map(({ angle, distance, size, color, delay, round }) => (
          <span
            key={angle}
            className="bomb-debris"
            style={{
              '--a': `${angle}deg`, '--d': `${distance}vmin`, '--s': `${size}px`, '--c': color, '--delay': `${delay}ms`,
              borderRadius: round ? '9999px' : '2px',
            } as Vars}
          />
        ))}
        <div className="bomb-drop">
          <div className="bomb-tremble">
            <div className="bomb-pop">
              <BombMark lit className="size-full drop-shadow-2xl" />
            </div>
          </div>
        </div>
        <img src="/bee.png" alt="" className="bomb-bee" />
        <p className="bomb-word font-display">{t('BOOM!')}</p>
      </div>
      <div className="bomb-flash absolute inset-0" />
    </div>
  );
}

/** Just the comic BOOM, over the 3D blast, which draws everything else. Text stays crisp in the DOM. */
export function BombWord() {
  return (
    <div
      className="pointer-events-none fixed inset-0 z-[96] overflow-hidden"
      style={{ '--fuse': `${BOMB_FUSE_MS}ms` } as Vars}
      aria-hidden="true"
    >
      <div className="bomb-stage absolute inset-0">
        <p className="bomb-word font-display">{t('BOOM!')}</p>
      </div>
    </div>
  );
}
