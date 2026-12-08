import { useLayoutEffect, useRef, type ComponentProps } from 'react';
import { Slot } from 'radix-ui';

import { keepScrollbars, type ScrollAxis } from '@/lib/scrollbars';
import { cn } from '@/lib/utils';

interface ScrollAreaProps extends ComponentProps<'div'> {
  axis?: ScrollAxis;
  asChild?: boolean;
  viewportClassName?: string;
}

/** The viewport and its scrollbar rails are siblings, so a rail never covers a control. */
export function ScrollArea({ axis = 'y', asChild, className, viewportClassName, children, ...props }: ScrollAreaProps) {
  const Viewport = asChild ? Slot.Root : 'div';
  // A plain ref, not state: a page shown again (kept mounted while away) gets its ref back,
  // and state set then would make React run every effect of the page before it can paint.
  const viewportRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const viewport = viewportRef.current;
    if (viewport?.parentElement) return keepScrollbars(viewport, viewport.parentElement, axis);
  }, [axis]);

  return (
    <div data-slot="scroll-area" className={cn('relative flex min-h-0 min-w-0 flex-col', className)} {...props}>
      <Viewport
        ref={viewportRef}
        data-scroll-viewport=""
        className={cn(
          'min-h-0 min-w-0 flex-auto',
          axis === 'y' && 'overflow-x-hidden overflow-y-auto',
          axis === 'x' && 'overflow-x-auto overflow-y-hidden',
          axis === 'both' && 'overflow-auto',
          viewportClassName,
        )}
      >
        {children}
      </Viewport>
    </div>
  );
}
