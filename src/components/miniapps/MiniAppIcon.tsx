import { Puzzle } from 'lucide-react';
import { useState } from 'react';

import { cn } from '@/lib/utils';

/** A mini app's icon, or a puzzle piece when it has none or it fails to load. */
export function MiniAppIcon({ icon, className }: { icon?: string; className?: string }) {
  const [failed, setFailed] = useState(false);
  return (
    <span className={cn('flex size-10 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-amber-100 text-amber-700 dark:bg-amber-400/15 dark:text-amber-300', className)} aria-hidden="true">
      {icon && !failed
        ? <img src={icon} alt="" loading="lazy" referrerPolicy="no-referrer" className="size-full object-cover" onError={() => setFailed(true)} />
        : <Puzzle className="size-1/2" />}
    </span>
  );
}
