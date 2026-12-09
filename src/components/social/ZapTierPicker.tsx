import type { CSSProperties, Ref } from 'react';
import { Coffee, Crown, Flame, Gem, HandHeart, type LucideIcon, Rocket, Zap } from 'lucide-react';

import { hapticTick } from '@/lib/haptics';
import { locale, t, tf } from '@/lib/i18n';
import { cn } from '@/lib/utils';
import { ZAP_TIERS, type ZapTier, type ZapTierId, zapTier } from '@/lib/zapTiers';

interface Look {
  icon: LucideIcon;
  /** The symbol's tile. */
  tile: string;
  /** The card when it is the chosen one. */
  chosen: string;
  /** How the symbol moves when chosen (a keyframes name in index.css). */
  motion: string;
}

/** Each tier's symbol, colours and motion. */
const LOOK: Record<ZapTierId, Look> = {
  thanks: { icon: HandHeart, tile: 'from-pink-400 to-rose-600 shadow-rose-500/40', chosen: 'bg-rose-500/10 ring-rose-500/50', motion: 'zap-icon-beat' },
  coffee: { icon: Coffee, tile: 'from-amber-500 to-orange-800 shadow-orange-700/40', chosen: 'bg-orange-500/10 ring-orange-500/50', motion: 'zap-icon-tilt' },
  fire: { icon: Flame, tile: 'from-amber-400 via-orange-500 to-red-600 shadow-red-500/40', chosen: 'bg-red-500/10 ring-red-500/50', motion: 'zap-icon-flicker' },
  rocket: { icon: Rocket, tile: 'from-sky-400 to-indigo-600 shadow-indigo-500/40', chosen: 'bg-indigo-500/10 ring-indigo-500/50', motion: 'zap-icon-lift' },
  gem: { icon: Gem, tile: 'from-fuchsia-400 to-violet-700 shadow-violet-500/40', chosen: 'bg-violet-500/10 ring-violet-500/50', motion: 'zap-icon-turn' },
  legend: { icon: Crown, tile: 'from-yellow-300 via-amber-400 to-amber-600 shadow-amber-500/50', chosen: 'bg-amber-500/10 ring-amber-500/55', motion: 'zap-icon-crown' },
};
/** Any other amount. */
const PLAIN: Look = { icon: Zap, tile: 'from-amber-300 to-amber-500 shadow-amber-500/40', chosen: 'bg-amber-500/10 ring-amber-500/55', motion: 'zap-icon-beat' };

const format = (sats: number) => sats.toLocaleString(locale());

/**
 * A zap amount's symbol: its tier's icon on a glossy tile of the tier's colours (a bolt for
 * other amounts). Decorative. `live` plays its motion once and keeps a sweep of light going.
 */
export function ZapTierMark({ sats, live, className, iconClassName, ref }: {
  sats?: number;
  live?: boolean;
  className?: string;
  iconClassName?: string;
  ref?: Ref<HTMLSpanElement>;
}) {
  const tier = sats === undefined ? undefined : zapTier(sats);
  const look = tier ? LOOK[tier.id] : PLAIN;
  const Icon = look.icon;
  return (
    <span
      ref={ref}
      aria-hidden="true"
      className={cn(
        'relative inline-flex size-12 shrink-0 items-center justify-center overflow-hidden rounded-2xl bg-gradient-to-br text-white shadow-lg ring-1 ring-white/25 ring-inset',
        look.tile,
        live && 'zap-tier-live',
        className,
      )}
    >
      <span className="absolute inset-x-0 top-0 h-1/2 bg-gradient-to-b from-white/35 to-transparent" />
      <span className="zap-tier-shine absolute inset-0" />
      <Icon
        strokeWidth={2.25}
        style={{ '--zap-motion': look.motion } as CSSProperties}
        className={cn('zap-tier-icon relative size-6 fill-white/20 drop-shadow-[0_1px_1px_rgb(0_0_0/0.3)]', iconClassName)}
      />
    </span>
  );
}

/** The ready zaps, each a symbol, an amount and a name. `selected` is the chosen amount, if it is one of them. */
export function ZapTierPicker({ selected, onPick, className }: { selected?: number; onPick: (tier: ZapTier) => void; className?: string }) {
  return (
    <div role="group" aria-label={t('Amount')} className={cn('grid grid-cols-3 gap-1.5', className)}>
      {ZAP_TIERS.map((tier) => {
        const on = selected === tier.sats;
        const look = LOOK[tier.id];
        return (
          <button
            key={tier.id}
            type="button"
            aria-pressed={on}
            aria-label={tf('{name}, {sats} sats', { name: tier.name, sats: format(tier.sats) })}
            onClick={() => {
              hapticTick();
              onPick(tier);
            }}
            className={cn(
              'zap-tier group flex min-w-0 flex-col items-center gap-1.5 rounded-2xl px-1 py-2.5 transition-[background-color,box-shadow,scale] duration-200 select-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none motion-safe:active:scale-95',
              on ? cn('ring-1 ring-inset', look.chosen) : 'bg-muted/50 hover:bg-muted',
            )}
          >
            <ZapTierMark
              sats={tier.sats}
              className={cn(
                'size-9 rounded-xl shadow-md transition-[scale,box-shadow] duration-300 ease-[cubic-bezier(0.3,1.6,0.5,1)]',
                on ? 'shadow-lg motion-safe:scale-110' : 'motion-safe:group-hover:scale-105',
              )}
              iconClassName="size-[18px]"
            />
            <span className="flex flex-col items-center gap-1">
              <span className="text-sm leading-none font-semibold tabular-nums">{format(tier.sats)}</span>
              <span className={cn('max-w-full truncate text-[11px] leading-none', on ? 'text-foreground/80' : 'text-muted-foreground')}>{tier.name}</span>
            </span>
          </button>
        );
      })}
    </div>
  );
}
