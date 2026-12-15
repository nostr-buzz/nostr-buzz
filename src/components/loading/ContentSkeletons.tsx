import { Skeleton } from '@/components/ui/skeleton';
import { t } from '@/lib/i18n';
import { cn } from '@/lib/utils';

export function ChatListSkeleton() {
  return (
    <div role="group" className="space-y-1 px-1" aria-busy="true" aria-label={t('Loading chats')}>
      {Array.from({ length: 7 }, (_, index) => (
        <div key={index} className="flex items-center gap-3 px-2 py-2.5">
          <Skeleton className="size-13 rounded-full" />
          <div className="flex-1 space-y-2">
            <Skeleton className="h-4 w-2/5" />
            <Skeleton className="h-3 w-4/5" />
          </div>
        </div>
      ))}
    </div>
  );
}

export function MessagesSkeleton() {
  const rows = [
    { mine: false, width: 'w-48' },
    { mine: false, width: 'w-64' },
    { mine: true, width: 'w-40' },
    { mine: false, width: 'w-56' },
    { mine: true, width: 'w-72' },
    { mine: true, width: 'w-32' },
  ];
  return (
    <div role="group" className="space-y-2 px-4 py-4" aria-busy="true" aria-label={t('Loading messages')}>
      {rows.map((row, index) => (
        <div key={index} className={cn('flex', row.mine ? 'justify-end' : 'justify-start')}>
          <Skeleton className={cn('h-10 rounded-2xl bg-background/70', row.width)} />
        </div>
      ))}
    </div>
  );
}

export function PostSkeleton() {
  return (
    <div className="flex gap-3 border-b px-4 py-3">
      <Skeleton className="size-10 shrink-0 rounded-full" />
      <div className="flex-1 space-y-2 pt-1">
        <Skeleton className="h-4 w-40" />
        <Skeleton className="h-4 w-full" />
        <Skeleton className="h-4 w-3/4" />
      </div>
    </div>
  );
}

export function PackGridSkeleton() {
  return (
    <div role="group" aria-busy="true" aria-label={t('Loading packs')} className="grid grid-cols-1 gap-3 px-4 sm:grid-cols-2 sm:px-6 motion-reduce:[&_*]:animate-none">
      {[0, 1, 2, 3].map((index) => (
        <div key={index} aria-hidden="true" className="overflow-hidden rounded-2xl border bg-card">
          <Skeleton className="aspect-[5/2] w-full rounded-none" />
          <div className="space-y-2 p-4"><Skeleton className="h-4 w-2/3" /><Skeleton className="h-3 w-1/2" /></div>
        </div>
      ))}
    </div>
  );
}

export function PhotoSkeleton() {
  return (
    <div role="group" aria-busy="true" aria-label={t('Loading')} className="grid grid-cols-3 gap-0.5 sm:gap-1">
      {Array.from({ length: 12 }, (_, index) => <Skeleton key={index} aria-hidden="true" className="aspect-square rounded-none" />)}
    </div>
  );
}

export function VideoSkeleton() {
  return (
    <div role="group" aria-busy="true" aria-label={t('Loading')} className="grid grid-cols-2 gap-x-3 gap-y-5 p-4 sm:grid-cols-3 sm:px-6">
      {Array.from({ length: 6 }, (_, index) => (
        <div key={index} aria-hidden="true">
          <Skeleton className="aspect-[3/4] rounded-xl" />
          <Skeleton className="mt-2 h-4 w-4/5" />
          <Skeleton className="mt-1.5 h-3 w-1/2" />
        </div>
      ))}
    </div>
  );
}

export function StreamCardsSkeleton() {
  return (
    <div role="group" aria-busy="true" aria-label={t('Loading streams')} className="grid gap-6 px-4 pt-5 sm:grid-cols-2 sm:px-6 motion-reduce:[&_*]:animate-none">
      {[0, 1, 2, 3].map((index) => (
        <div key={index} aria-hidden="true">
          <Skeleton className="aspect-video rounded-2xl" />
          <div className="mt-2 flex gap-3"><Skeleton className="size-9 rounded-full" /><div className="flex-1 space-y-2"><Skeleton className="h-4 w-3/4" /><Skeleton className="h-3 w-1/3" /></div></div>
        </div>
      ))}
    </div>
  );
}

export function EventsSkeleton() {
  return (
    <div role="group" aria-busy="true" aria-label={t('Loading')} className="motion-reduce:[&_*]:animate-none">
      {[0, 1, 2, 3, 4].map((index) => (
        <div key={index} aria-hidden="true" className="flex gap-4 border-b px-4 py-4 sm:px-6">
          <Skeleton className="h-16 w-14 rounded-xl" />
          <div className="flex-1 space-y-2"><Skeleton className="h-4 w-1/3" /><Skeleton className="h-5 w-3/4" /><Skeleton className="h-4 w-1/2" /></div>
        </div>
      ))}
    </div>
  );
}

export function MarketSkeleton() {
  return (
    <div role="group" aria-busy="true" aria-label={t('Loading')} className="grid grid-cols-2 gap-x-3 gap-y-5 p-4 sm:grid-cols-3 sm:px-6 motion-reduce:[&_*]:animate-none">
      {Array.from({ length: 9 }, (_, index) => (
        <div key={index} aria-hidden="true" className="space-y-2">
          <Skeleton className="aspect-square rounded-xl" />
          <Skeleton className="h-4 w-1/3" />
          <Skeleton className="h-4 w-4/5" />
        </div>
      ))}
    </div>
  );
}

export function ReportSkeleton() {
  return (
    <div role="group" aria-busy="true" aria-label={t('Loading insights')} className="space-y-6 px-4 py-5 sm:px-6 motion-reduce:[&_*]:animate-none">
      <div aria-hidden="true" className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        {[0, 1, 2, 3, 4, 5].map((index) => <Skeleton key={index} className="h-24 rounded-2xl" />)}
      </div>
      <Skeleton aria-hidden="true" className="h-60 rounded-2xl" />
      <Skeleton aria-hidden="true" className="h-72 rounded-2xl" />
    </div>
  );
}

export function ReaderSkeleton() {
  return (
    <div role="group" aria-busy="true" aria-label={t('Loading article')} className="space-y-6 px-4 py-8 motion-reduce:[&_*]:animate-none sm:px-8">
      <div className="space-y-2"><Skeleton className="h-10 w-full" /><Skeleton className="h-10 w-3/5" /></div>
      <div className="flex items-center gap-3"><Skeleton className="size-11 rounded-full" /><Skeleton className="h-4 w-32" /></div>
      <Skeleton className="aspect-video w-full rounded-xl" />
      <div className="space-y-3"><Skeleton className="h-4 w-full" /><Skeleton className="h-4 w-5/6" /><Skeleton className="h-4 w-3/4" /></div>
    </div>
  );
}

export function SubscriptionSkeleton() {
  return (
    <div role="group" aria-busy="true" aria-label={t('Loading')} className="space-y-3 p-4">
      {[0, 1].map(index => (
        <div key={index} className="flex items-center gap-3">
          <Skeleton className="size-10 rounded-full" />
          <div className="flex-1 space-y-1.5"><Skeleton className="h-4 w-32" /><Skeleton className="h-3 w-24" /></div>
        </div>
      ))}
    </div>
  );
}

export function TransactionSkeleton() {
  return (
    <div role="status">
      <span className="sr-only">{t('Loading transactions…')}</span>
      <div aria-hidden="true" className="divide-y">
        {[0, 1, 2].map(row => (
          <div key={row} className="flex items-center gap-3 px-4 py-3">
            <Skeleton className="size-10 shrink-0 rounded-full motion-reduce:animate-none" />
            <div className="flex-1 space-y-2">
              <Skeleton className="h-3 w-24 motion-reduce:animate-none" />
              <Skeleton className="h-2 w-14 motion-reduce:animate-none" />
            </div>
            <Skeleton className="h-3 w-10 motion-reduce:animate-none" />
          </div>
        ))}
      </div>
    </div>
  );
}

export function GroupChatSkeleton() {
  return (
    <div role="group" aria-busy="true" aria-label={t('Loading messages')} className="space-y-4 px-4 py-3 motion-reduce:[&_*]:animate-none sm:px-6">
      {[0.7, 0.45, 0.6].map((width, index) => (
        <div key={index} aria-hidden="true" className="flex gap-3">
          <Skeleton className="size-9 rounded-full" />
          <div className="flex-1 space-y-2"><Skeleton className="h-3.5 w-24" /><Skeleton className="h-4" style={{ width: `${width * 100}%` }} /></div>
        </div>
      ))}
    </div>
  );
}

export function EmojiPackSkeleton() {
  return <div aria-label={t('Loading')} role="status" className="space-y-4 px-4 py-4 sm:px-6">
    <Skeleton className="h-10 w-40" /><Skeleton className="h-5 w-1/2" /><Skeleton className="h-20 w-full rounded-2xl" />
  </div>;
}

export function LoadingRows({ round = false, count = 4, label = t('Loading') }: { round?: boolean; count?: number; label?: string }) {
  return <div role="group" aria-busy="true" aria-label={label} className="divide-y">{Array.from({ length: count }, (_, index) =>
    <div key={index} className="flex items-center gap-3 px-4 py-3">
      <Skeleton className={cn('size-11 shrink-0 rounded-xl', round && 'rounded-full')} />
      <div className="min-w-0 flex-1 space-y-2"><Skeleton className="h-4 w-1/3" /><Skeleton className="h-3 w-2/3" /></div>
    </div>)}</div>;
}

export function ArticleListSkeleton() {
  return (
    <div role="group" aria-busy="true" aria-label={t('Loading articles')} className="motion-reduce:[&_*]:animate-none">
      {[0, 1, 2, 3].map((index) => (
        <div key={index} className="space-y-3 border-b px-4 py-5 sm:px-6" aria-hidden="true">
          <Skeleton className="h-5 w-1/3" />
          <Skeleton className="h-7 w-3/4" />
          <Skeleton className="h-4 w-2/3" />
          <Skeleton className="h-4 w-1/4" />
        </div>
      ))}
    </div>
  );
}

export function NotificationRowsSkeleton() {
  return <div role="group" aria-busy="true" aria-label={t('Loading')}>
    {[0, 1, 2, 3, 4].map(row => (
      <div key={row} aria-hidden="true" className="flex gap-3 border-b px-4 py-3">
        <Skeleton className="mt-1 size-7 shrink-0 rounded-lg" />
        <div className="min-w-0 flex-1 space-y-2">
          <div className="flex items-center justify-between"><Skeleton className="size-8 rounded-full" /><Skeleton className="h-3 w-16" /></div>
          <Skeleton className="h-4 w-3/4" />
        </div>
      </div>
    ))}
  </div>;
}
