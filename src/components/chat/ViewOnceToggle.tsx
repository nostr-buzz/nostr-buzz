import { ViewOnceIcon } from '@/components/chat/ViewOnceIcon';
import { Button } from '@/components/ui/button';
import { t } from '@/lib/i18n';
import { cn } from '@/lib/utils';

/** Turns "View once" on for what is about to be sent. `label`: with its name beside it. */
export function ViewOnceToggle({ on, onChange, label = false, className }: { on: boolean; onChange: (on: boolean) => void; label?: boolean; className?: string }) {
  return (
    <Button type="button" variant={on ? 'default' : label ? 'secondary' : 'ghost'} size={label ? 'sm' : 'icon'} aria-pressed={on}
      aria-label={t('View once')} title={t('View once')} onClick={() => onChange(!on)}
      className={cn('shrink-0 rounded-full', label ? 'pointer-coarse:h-11 pointer-coarse:px-4' : 'size-9 pointer-coarse:size-11', className)}>
      <ViewOnceIcon className="size-5" />{label && t('View once')}
    </Button>
  );
}
