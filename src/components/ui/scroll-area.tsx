import { useLayoutEffect, useState, type ComponentProps } from 'react';
import { Slot } from 'radix-ui';

import { attachScrollbars, type ScrollAxis } from '@/lib/scrollbars';
import { cn } from '@/lib/utils';

interface ScrollAreaProps extends ComponentProps<'div'> {
  axis?: ScrollAxis;
  asChild?: boolean;
  viewportClassName?: string;
}

/** The viewport and its scrollbar rails are siblings, so a rail never covers a control. */
export function ScrollArea({ axis = 'y', asChild, className, viewportClassName, children, ...props }: ScrollAreaProps) {
  const Viewport = asChild ? Slot.Root : 'div';
  const [viewport, setViewport] = useState<HTMLElement | null>(null);
  useLayoutEffect(() => {
    if (viewport?.parentElement) return attachScrollbars(viewport, viewport.parentElement, axis);
  }, [viewport, axis]);

  return (
    <div data-slot="scroll-area" className={cn('relative flex min-h-0 min-w-0 flex-col', className)} {...props}>
      <Viewport
        ref={setViewport}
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
