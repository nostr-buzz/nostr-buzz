import { Shield, ShieldCheck } from 'lucide-react';
import { Link } from 'react-router-dom';

import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useTrustScore } from '@/hooks/useTrustScore';
import { t, tf } from '@/lib/i18n';
import type { TrustScore } from '@/lib/social/trustScore';
import { cn } from '@/lib/utils';

function band(rank: number) {
  if (rank >= 60) return 'bg-emerald-500/15 text-emerald-800 dark:text-emerald-300';
  if (rank >= 25) return 'bg-sky-500/15 text-sky-800 dark:text-sky-300';
  return 'bg-muted text-muted-foreground';
}

function Row({ label, value }: { label: string; value: number | undefined }) {
  if (value === undefined) return null;
  return (
    <div className="flex items-center justify-between gap-4 py-1">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="font-medium tabular-nums">{value.toLocaleString()}</dd>
    </div>
  );
}

function Details({ score, own, mine }: { score: TrustScore; own: boolean; mine: boolean }) {
  return (
    <>
      <div className="flex items-baseline gap-1">
        <span className="font-display text-3xl font-extrabold tabular-nums">{score.rank}</span>
        <span className="text-sm text-muted-foreground">/ 100</span>
      </div>
      <p className="mt-0.5 text-sm font-medium">{t('Trust score')}</p>
      <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-muted" aria-hidden="true">
        <div className={cn('h-full rounded-full', score.rank >= 60 ? 'bg-emerald-600 dark:bg-emerald-400' : score.rank >= 25 ? 'bg-sky-600 dark:bg-sky-400' : 'bg-muted-foreground')}
          style={{ width: `${score.rank}%` }} />
      </div>
      <dl className="mt-3 text-sm">
        <Row label={t('Followers')} value={score.followers} />
        <Row label={t('Reported by')} value={score.reporters} />
        <Row label={t('Muted by')} value={score.muters} />
        {/* Hops count from the provider's owner: only the user's own provider measures them from the user. */}
        {own && <Row label={t('Follow distance')} value={score.hops} />}
      </dl>
      {mine && (
        <Link to="/social/standing" className="mt-2 inline-block text-sm font-medium text-amber-700 underline-offset-2 hover:underline dark:text-amber-400">{t('See who')}</Link>
      )}
      <p className="mt-3 border-t pt-2 text-xs text-muted-foreground">
        {own ? t('From your NIP-85 provider') : t('From Brainstorm (NIP-85)')} ·{' '}
        <Link to="/settings" className="underline underline-offset-2 hover:text-foreground">{t('Settings')}</Link>
      </p>
    </>
  );
}

/** A small shield with someone's NIP-85 rank. Shows nothing when there is no score or it's turned off. */
export function TrustBadge({ pubkey, className }: { pubkey: string | undefined; className?: string }) {
  const { score, provider } = useTrustScore(pubkey);
  const me = useCurrentUser().user?.pubkey;
  if (!score) return null;
  const Icon = score.rank >= 25 ? ShieldCheck : Shield;
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          onClick={(event) => event.stopPropagation()}
          aria-label={tf('Trust score {rank} of 100', { rank: score.rank })}
          className={cn(
            'inline-flex shrink-0 items-center gap-0.5 rounded-md px-1.5 py-0.5 text-xs font-semibold tabular-nums transition-opacity hover:opacity-80 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
            band(score.rank),
            className,
          )}
        >
          <Icon className="size-3.5" aria-hidden="true" />
          {score.rank}
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-60" onClick={(event) => event.stopPropagation()}>
        <Details score={score} own={provider.own} mine={!!me && me === pubkey} />
      </PopoverContent>
    </Popover>
  );
}
