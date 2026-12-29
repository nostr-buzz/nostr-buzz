import { ChevronRight, type LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';

import { Skeleton } from '@/components/ui/skeleton';
import { t } from '@/lib/i18n';
import { cn } from '@/lib/utils';

/** One card of the side column. With `empty` it says so when it has nothing; without, it isn't there. */
export function WidgetCard({ title, icon: Icon, more, loading, empty, className, children }: {
  title: string; icon: LucideIcon; more?: string; loading?: boolean; empty?: string; className?: string; children?: ReactNode;
}) {
  if (!children && !loading && !empty) return null;
  return (
    <section aria-label={title} className={cn('rounded-2xl border bg-card p-4 text-card-foreground shadow-sm', className)}>
      <h2 className="mb-2 flex items-center gap-2.5 font-display text-base font-bold">
        <span aria-hidden="true" className="grid size-8 shrink-0 place-items-center rounded-lg bg-primary/15 text-amber-700 dark:text-amber-400"><Icon className="size-4" /></span>{title}
      </h2>
      {children || (loading ? (
        <div role="group" aria-busy="true" aria-label={t('Loading')} className="space-y-3 py-1">
          {[0, 1, 2].map((row) => <div key={row} className="space-y-1.5"><Skeleton className="h-3.5 w-1/2" /><Skeleton className="h-3 w-full" /></div>)}
        </div>
      ) : <p className="py-2 text-sm text-muted-foreground">{empty}</p>)}
      {more && (
        <Link to={more} className="group mt-2 flex min-h-9 items-center justify-center gap-1 rounded-full text-sm font-medium text-muted-foreground no-underline motion-safe:transition-colors hover:bg-accent/70 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none pointer-coarse:min-h-11">
          {t('Show more')}
          <ChevronRight aria-hidden="true" className="size-4 motion-safe:transition-transform group-hover:translate-x-0.5 rtl:rotate-180 rtl:group-hover:-translate-x-0.5" />
        </Link>
      )}
    </section>
  );
}
