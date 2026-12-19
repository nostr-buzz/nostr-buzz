import { RelativeTime } from '@/components/RelativeTime';
import { Skeleton } from '@/components/ui/skeleton';
import type { useBitcoinPrice } from '@/hooks/useBitcoinPrice';
import { t } from '@/lib/i18n';
import { fiatFormat } from '@/lib/wallet/usd';

/** The bitcoin price line at the foot of a wallet card, in the chosen currency. */
export function BitcoinRate({ price }: { price: ReturnType<typeof useBitcoinPrice> }) {
  const quote = price.data;
  return (
    <div role="group" aria-label={t('Bitcoin price')} className="mt-4 flex min-h-8 flex-wrap items-baseline justify-between gap-x-3 gap-y-1 border-t border-current/15 pt-3 text-sm">
      {quote ? (
        <>
          <span className="font-semibold tabular-nums">1 BTC = {fiatFormat(quote.currency).format(quote.rate)}</span>
          <span className="text-xs">
            {price.isError || price.isPaused ? t('Last known · ') : ''}Mempool · <RelativeTime seconds={quote.time} />
          </span>
        </>
      ) : price.isPending && !price.isPaused ? (
        <Skeleton role="status" aria-label={t('Loading Bitcoin price')} className="h-4 w-32 bg-current/15 motion-reduce:animate-none" />
      ) : (
        <>
          <span>{t('Bitcoin price unavailable')}</span>
          <button type="button" disabled={price.isFetching || price.isPaused} onClick={() => void price.refetch()}
            className="rounded font-semibold focus-visible:outline-2 focus-visible:outline-ring">{price.isPaused ? t('Offline') : t('Retry')}</button>
        </>
      )}
    </div>
  );
}
