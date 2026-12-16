import { Check, UsersRound } from 'lucide-react';

import { t } from '@/lib/i18n';
import { cn } from '@/lib/utils';

/** "People I follow" in a page's top bar. On phones a round icon alone, filled while on. */
export function FollowsOnlyToggle({ pressed, onPressedChange }: { pressed: boolean; onPressedChange: (pressed: boolean) => void }) {
  return (
    <button type="button" aria-pressed={pressed} onClick={() => onPressedChange(!pressed)}
      className={cn('inline-flex h-9 min-w-0 items-center gap-1.5 rounded-full border px-3.5 text-sm font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring motion-safe:transition-colors pointer-coarse:h-11 max-sm:size-11 max-sm:shrink-0 max-sm:justify-center max-sm:px-0',
        pressed ? 'border-primary bg-primary text-primary-foreground' : 'text-muted-foreground hover:bg-accent hover:text-foreground')}>
      {pressed && <Check aria-hidden="true" className="size-4 shrink-0 max-sm:hidden" />}
      <UsersRound aria-hidden="true" className={cn('size-4 shrink-0 max-sm:size-5', pressed && 'sm:hidden')} />
      <span className="truncate max-sm:sr-only">{t('People I follow')}</span>
    </button>
  );
}
