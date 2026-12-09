import { useId } from 'react';

import { cn } from '@/lib/utils';

/** A cheeky cartoon bomb. `lit` adds a sparking fuse that flickers (unless motion is reduced). */
export function BombMark({ className, lit = false }: { className?: string; lit?: boolean }) {
  // Gradient ids must be unique per bomb on the page and safe inside url(#…).
  const id = useId().replace(/[^\w-]/g, '');
  const body = `bomb-body-${id}`;
  const glow = `bomb-glow-${id}`;

  return (
    <svg viewBox="0 0 120 120" className={cn('overflow-visible', className)} aria-hidden="true" focusable="false">
      <defs>
        <radialGradient id={body} cx="36%" cy="32%" r="74%">
          <stop offset="0" stopColor="#6b7385" />
          <stop offset="0.38" stopColor="#2b303b" />
          <stop offset="1" stopColor="#0a0c10" />
        </radialGradient>
        <radialGradient id={glow}>
          <stop offset="0" stopColor="#fffbe6" />
          <stop offset="0.4" stopColor="#ffd43b" stopOpacity="0.9" />
          <stop offset="1" stopColor="#ff6b00" stopOpacity="0" />
        </radialGradient>
      </defs>
      <path d="M89 35c6-8 14-6 17-13s6-11 2-14" fill="none" stroke="#a47148" strokeWidth="4.5" strokeLinecap="round" />
      <rect x="73" y="33" width="22" height="14" rx="4" transform="rotate(45 84 40)" fill="#fbbf24" stroke="#0a0c10" strokeWidth="3" />
      <circle cx="54" cy="70" r="40" fill={`url(#${body})`} stroke="#050608" strokeWidth="3" />
      <ellipse cx="37" cy="51" rx="12" ry="6.5" transform="rotate(-40 37 51)" fill="#fff" opacity="0.3" />
      <ellipse cx="42" cy="70" rx="7" ry="8.5" fill="#fff" />
      <ellipse cx="64" cy="70" rx="7" ry="8.5" fill="#fff" />
      <circle cx="44.5" cy="72.5" r="3.6" fill="#0a0c10" />
      <circle cx="66.5" cy="72.5" r="3.6" fill="#0a0c10" />
      <path d="M33 59l14 5M73 59l-14 5" stroke="#fbbf24" strokeWidth="3.5" strokeLinecap="round" />
      <path d="M43 88q11 9 22 0" fill="none" stroke="#fff" strokeWidth="3.5" strokeLinecap="round" />
      {lit && (
        <g className="bomb-spark">
          <circle cx="108" cy="8" r="15" fill={`url(#${glow})`} />
          <path
            d="M108-4l2.6 7.4 7.6-3.2-3.8 7.2 7.6 2.6-7.6 2.6 3.8 7.2-7.6-3.2L108 20l-2.6-7.4-7.6 3.2 3.8-7.2L94 6l7.6-2.6-3.8-7.2 7.6 3.2z"
            fill="#ffe066"
          />
          <circle cx="108" cy="8" r="3" fill="#fff" />
        </g>
      )}
    </svg>
  );
}
