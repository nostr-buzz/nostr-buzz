import { Link } from 'react-router-dom';

import { BadgeImage } from '@/components/badges/BadgeImage';
import { usePersonBadges } from '@/hooks/useBadges';
import { t, tf } from '@/lib/i18n';
import { badgeRoute } from '@/lib/social/badges';

const VISIBLE = 8;

/** The badges a person chose to show, on their profile. Nothing at all when there are none. */
export function ProfileBadges({ pubkey, mine }: { pubkey: string; mine: boolean }) {
  const { shown, pending } = usePersonBadges(pubkey);
  if (!shown.length && !(mine && pending.length)) return null;
  const rest = shown.length - VISIBLE;
  return (
    <section aria-label={t('Badges')} className="mt-3 flex flex-wrap items-center gap-2">
      {shown.slice(0, VISIBLE).map(({ badge, coordinate }) => (
        <Link key={coordinate} to={badgeRoute(badge)} title={badge.name} aria-label={badge.name}
          className="rounded-xl focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring motion-safe:transition-transform motion-safe:hover:scale-110">
          <BadgeImage badge={badge} className="size-10 rounded-xl" />
        </Link>
      ))}
      {rest > 0 && <span className="text-sm font-medium text-muted-foreground">+{rest}</span>}
      {mine && pending.length > 0 && (
        <Link to="/social/badges" className="rounded-full bg-primary px-3 py-1.5 text-sm font-semibold text-primary-foreground hover:bg-primary/90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">
          {pending.length === 1 ? t('1 new badge') : tf('{n} new badges', { n: pending.length })}
        </Link>
      )}
    </section>
  );
}
