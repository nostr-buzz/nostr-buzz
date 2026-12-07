import { Maximize2 } from 'lucide-react';
import type { ComponentProps, ReactNode } from 'react';

import { cn } from '@/lib/utils';

/**
 * What sits on top of a call in its small floating window: the whole window returns to the
 * call, with the time or state at the top and the name and a couple of controls below.
 */
export function PipOverlay({ status, name, expandLabel, onExpand, children }: {
  status?: ReactNode;
  name: string;
  expandLabel: string;
  onExpand: () => void;
  children: ReactNode;
}) {
  return (
    <>
      <button type="button" aria-label={expandLabel} title={expandLabel} onClick={onExpand}
        className="absolute inset-0 z-10 rounded-2xl focus-visible:ring-2 focus-visible:ring-white focus-visible:outline-none focus-visible:ring-inset" />
      <div className="pointer-events-none absolute inset-x-0 top-0 z-10 flex items-center justify-between gap-2 bg-gradient-to-b from-black/60 to-transparent p-2 pb-5">
        {status ? <span className="min-w-0 truncate rounded-full bg-black/45 px-2 py-0.5 text-xs font-medium tabular-nums backdrop-blur-sm">{status}</span> : <span />}
        <Maximize2 aria-hidden="true" className="size-4 shrink-0 opacity-85 drop-shadow" />
      </div>
      <div className="pointer-events-none absolute inset-x-0 bottom-0 z-20 flex flex-col items-center gap-1.5 bg-gradient-to-t from-black/85 via-black/45 to-transparent px-2 pt-8 pb-2 sm:flex-row sm:justify-between sm:gap-2 sm:pt-6">
        <bdi className="max-w-full min-w-0 truncate text-xs font-semibold drop-shadow sm:text-sm">{name}</bdi>
        <div className="pointer-events-auto flex shrink-0 gap-2">{children}</div>
      </div>
    </>
  );
}

export function PipButton({ label, tone = 'neutral', className, children, ...props }: ComponentProps<'button'> & {
  label: string;
  tone?: 'neutral' | 'danger';
}) {
  return (
    <button type="button" aria-label={label} title={label} {...props}
      className={cn(
        'grid size-10 place-items-center rounded-full shadow-md backdrop-blur-md active:scale-95 disabled:opacity-50 focus-visible:ring-2 focus-visible:ring-white focus-visible:outline-none motion-safe:transition-transform [&_svg]:size-5',
        tone === 'danger' ? 'bg-red-600 hover:bg-red-500' : 'bg-white/20 hover:bg-white/30',
        className,
      )}>
      {children}
    </button>
  );
}
