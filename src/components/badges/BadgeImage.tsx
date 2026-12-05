import { Award } from 'lucide-react';
import { useState } from 'react';

import type { Badge } from '@/lib/social/badges';
import { cn } from '@/lib/utils';

/**
 * A badge's picture in a rounded square. `large` asks for the full-size image (a badge's own
 * page); everywhere else the thumbnail is enough. A badge without a picture, or whose picture
 * does not load, shows a medal on a warm background.
 */
export function BadgeImage({ badge, large = false, className }: { badge: Pick<Badge, 'image' | 'thumb' | 'name'>; large?: boolean; className?: string }) {
  const src = large ? badge.image ?? badge.thumb : badge.thumb ?? badge.image;
  const [failed, setFailed] = useState<string>();
  return (
    <span
      className={cn(
        'relative grid aspect-square size-14 shrink-0 place-items-center overflow-hidden rounded-2xl bg-gradient-to-br from-amber-100 to-amber-300 text-amber-900 ring-1 ring-black/5 dark:from-amber-900/50 dark:to-amber-700/40 dark:text-amber-200 dark:ring-white/10',
        className,
      )}
    >
      {src && failed !== src
        ? <img src={src} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer" onError={() => setFailed(src)} className="size-full object-cover" />
        : <Award aria-hidden="true" className="size-1/2" />}
    </span>
  );
}
