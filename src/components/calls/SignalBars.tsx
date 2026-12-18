import { qualityRank, type LinkQuality } from '@/lib/calls/linkQuality';
import { t } from '@/lib/i18n';
import { cn } from '@/lib/utils';

/** Four bars for a connection, like a phone's signal. Drawn for a dark background. */
export function SignalBars({ quality, side }: { quality: LinkQuality; side?: 'local' | 'remote' }) {
  const filled = qualityRank[quality] + 1;
  const label = quality === 'excellent' ? t('Excellent connection') : quality === 'good' ? t('Good connection')
    : side === 'remote' ? t('Their network is weak') : t('Your network is weak');
  const tone = quality === 'lost' ? 'bg-red-400' : quality === 'poor' ? 'bg-amber-300' : 'bg-emerald-300';
  return (
    <span role="img" aria-label={label} title={label} dir="ltr" className="flex h-3.5 items-end gap-0.5 drop-shadow">
      {['h-1/4', 'h-2/4', 'h-3/4', 'h-full'].map((height, bar) => (
        <span key={height} className={cn('w-1 rounded-sm', height, bar < filled ? tone : 'bg-white/30')} />
      ))}
    </span>
  );
}
