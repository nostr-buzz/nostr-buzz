import { locale, t, tf } from '@/lib/i18n';

export function PaymentEstimate({ sats, fee }: { sats: number; fee?: number }) {
  return <p className="text-sm text-muted-foreground" role="status">{fee === undefined
    ? t('Fee estimate unavailable. The total may include a routing fee.')
    : tf('Estimated fee {fee} sats · Total {total} sats', { fee: fee.toLocaleString(locale()), total: (sats + fee).toLocaleString(locale()) })}</p>;
}
