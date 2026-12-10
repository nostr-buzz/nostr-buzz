import { ChevronRight, X } from 'lucide-react';
import { Link } from 'react-router-dom';

import { BeeMark } from '@/components/brand/Brand';
import { useLocalStorage } from '@/hooks/useLocalStorage';
import { locale, t, tf } from '@/lib/i18n';
import { wrappedSeason } from '@/lib/social/wrapped';

/** At the top of Home in December and January: the way into the year's Wrapped. It can be hidden. */
export function WrappedCard({ pubkey }: { pubkey: string }) {
  const year = wrappedSeason();
  const [hidden, setHidden] = useLocalStorage(`nostr:wrapped-hidden:${year ?? 0}:${pubkey}`, false);
  if (!year || hidden) return null;
  const label = new Intl.NumberFormat(locale(), { useGrouping: false }).format(year);

  return (
    <div className="border-b px-4 py-3 sm:px-6">
      <div className="relative isolate flex items-center gap-3 overflow-hidden rounded-2xl bg-[radial-gradient(120%_120%_at_100%_0%,#fbbf24_0%,#d97706_40%,#451a03_100%)] p-3 pe-12 text-white shadow-sm">
        <BeeMark className="size-12 shrink-0 drop-shadow-md" />
        <Link to="/social/wrapped" className="min-w-0 flex-1 rounded-lg outline-none after:absolute after:inset-0 focus-visible:after:ring-2 focus-visible:after:ring-white focus-visible:after:ring-inset">
          <p className="font-display text-lg leading-tight font-bold">{tf('Your {year} Wrapped', { year: label })}</p>
          <p className="text-sm text-white/85">{t('Your year on Nostr, in a story')}</p>
        </Link>
        <ChevronRight aria-hidden="true" className="size-5 shrink-0 rtl:rotate-180" />
        <button type="button" onClick={() => setHidden(true)} aria-label={t('Hide')}
          className="absolute end-1 top-1 z-10 grid size-9 place-items-center rounded-full text-white/80 hover:bg-white/15 hover:text-white focus-visible:ring-2 focus-visible:ring-white focus-visible:outline-none">
          <X className="size-4" />
        </button>
      </div>
    </div>
  );
}
