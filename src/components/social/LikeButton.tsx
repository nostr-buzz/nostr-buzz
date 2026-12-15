import { Heart } from 'lucide-react';
import type { ComponentProps } from 'react';

import { cn } from '@/lib/utils';

type LikeButtonProps = ComponentProps<'button'> & { liked: boolean; signedIn: boolean };

export function LikeButton({ liked, signedIn, onClick, children, ...props }: LikeButtonProps) {
  return (
    <button {...props} type="button" aria-pressed={liked} onClick={event => {
      const heart = event.currentTarget.firstElementChild;
      if (signedIn && heart instanceof SVGElement && typeof heart.animate === 'function' && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
        for (const animation of heart.getAnimations?.() ?? []) animation.cancel();
        if (!liked) heart.animate([
          { transform: 'translateY(0) scale(1)' },
          { offset: 0.2, transform: 'translateY(2px) scale(1.16, .84)' },
          { offset: 0.44, transform: 'translateY(-4px) scale(.91, 1.19)' },
          { offset: 0.72, transform: 'translateY(1px) scale(1.07, .94)' },
          { transform: 'translateY(0) scale(1)' },
        ], { duration: 430, easing: 'ease-in-out' });
      }
      onClick?.(event);
    }}>
      <Heart aria-hidden="true" className={cn('size-[18px] shrink-0 origin-center', liked && 'fill-current')} />
      {children}
    </button>
  );
}
