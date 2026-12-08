import { ShieldCheck } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { locale, t, tf } from '@/lib/i18n';
import { cn } from '@/lib/utils';

/**
 * What the spam filter folded away (people outside your network), with a way to see it. Shown
 * only when something was folded.
 */
export function SpamFold({ count, open, checking = false, onToggle, className }: {
  count: number;
  open: boolean;
  /** Some people are still being checked: the count can still go down. */
  checking?: boolean;
  onToggle: () => void;
  className?: string;
}) {
  if (!count) return null;
  return (
    <div className={cn('flex items-center gap-3 border-b px-4 py-3 sm:px-6', className)}>
      <span aria-hidden="true" className="grid size-10 shrink-0 place-items-center rounded-full bg-muted text-muted-foreground">
        <ShieldCheck className="size-5" />
      </span>
      <span className="min-w-0 flex-1" aria-live="polite">
        <span className="block font-medium">{count === 1 ? t('1 hidden') : tf('{n} hidden', { n: new Intl.NumberFormat(locale()).format(count) })}</span>
        <span className="block truncate text-sm text-muted-foreground">{checking && !open ? t('Checking…') : t('From outside your network')}</span>
      </span>
      <Button variant="outline" size="sm" className="shrink-0 rounded-full pointer-coarse:h-10" aria-expanded={open} onClick={onToggle}>
        {open ? t('Hide') : t('Show')}
      </Button>
    </div>
  );
}
