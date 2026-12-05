import { Award } from 'lucide-react';
import { useState } from 'react';

import type { Badge } from '@/lib/social/badges';
import { cn } from '@/lib/utils';

/**
 * A badge's picture, on its own: no box, background or border behind it, so a round or cut-out
 * badge keeps its shape (a full square picture still gets soft corners). `large` asks for the full-size image (a badge's own page); everywhere
 * else the thumbnail is enough. Only a badge without a picture, or whose picture does not load,
 * gets a rounded warm tile with a medal.
 */
export function BadgeImage({ badge, large = false, className }: { badge: Pick<Badge, 'image' | 'thumb' | 'name'>; large?: boolean; className?: string }) {
  const src = large ? badge.image ?? badge.thumb : badge.thumb ?? badge.image;
  const [failed, setFailed] = useState<string>();
  const pictured = !!src && failed !== src;
  return (
    <span
      className={cn(
        'relative grid aspect-square size-14 shrink-0 place-items-center',
        !pictured && 'overflow-hidden rounded-2xl bg-gradient-to-br from-amber-100 to-amber-300 text-amber-900 ring-1 ring-black/5 dark:from-amber-900/50 dark:to-amber-700/40 dark:text-amber-200 dark:ring-white/10',
        className,
        pictured && 'bg-none shadow-none ring-0',
      )}
    >
      {pictured
        ? <img src={src} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer" onError={() => setFailed(src)}
            className={cn('size-full rounded-[inherit] object-contain', large && 'drop-shadow-xl')} />
        : <Award aria-hidden="true" className="size-1/2" />}
    </span>
  );
}
