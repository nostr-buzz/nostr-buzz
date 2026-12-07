import { Skeleton } from '@/components/ui/skeleton';
import { t } from '@/lib/i18n';

/** Shown while a page that loads on first visit downloads. */
export function PageLoading() {
  return <div role="status" aria-label={t('Loading')} className="mx-auto max-w-xl space-y-4 p-6">
    <Skeleton className="h-8 w-1/3" /><Skeleton className="h-40 w-full rounded-2xl" />
  </div>;
}
