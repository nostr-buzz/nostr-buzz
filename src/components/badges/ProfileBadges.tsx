import { Award, Settings2 } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';

import { BadgeImage } from '@/components/badges/BadgeImage';
import { AuthorName } from '@/components/chat/UserAvatar';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { type ReceivedBadge, usePersonBadges } from '@/hooks/useBadges';
import { locale, t, tf } from '@/lib/i18n';
import { badgeRoute } from '@/lib/social/badges';

const VISIBLE = 6;
const number = (value: number) => new Intl.NumberFormat(locale()).format(value);
const badgeCount = (n: number) => n === 1 ? t('1 badge') : tf('{n} badges', { n: number(n) });

/** The badges a person chose to show, on their profile. Nothing at all when there are none. */
export function ProfileBadges({ pubkey, mine }: { pubkey: string; mine: boolean }) {
  const { shown, pending } = usePersonBadges(pubkey);
  const [showcase, setShowcase] = useState(false);
  if (!shown.length && !(mine && pending.length)) return null;
  return (
    <section aria-label={t('Badges')} className="mt-3 flex flex-wrap items-center gap-2">
      {shown.slice(0, VISIBLE).map(({ badge, coordinate }) => (
        <Link key={coordinate} to={badgeRoute(badge)} title={badge.name} aria-label={badge.name}
          className="rounded-xl focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring motion-safe:transition-transform motion-safe:hover:scale-110">
          <BadgeImage badge={badge} className="size-10 rounded-xl" />
        </Link>
      ))}
      {shown.length > 0 && (
        <button type="button" onClick={() => setShowcase(true)} aria-haspopup="dialog"
          className="inline-flex h-10 items-center gap-1.5 rounded-full border px-3 text-sm font-medium text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring motion-safe:transition-colors">
          <Award aria-hidden="true" className="size-4 text-amber-500" />
          {badgeCount(shown.length)}
        </button>
      )}
      {mine && pending.length > 0 && (
        <Link to="/social/badges" className="rounded-full bg-primary px-3 py-1.5 text-sm font-semibold text-primary-foreground hover:bg-primary/90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">
          {pending.length === 1 ? t('1 new badge') : tf('{n} new badges', { n: pending.length })}
        </Link>
      )}
      {showcase && <BadgeShowcase pubkey={pubkey} badges={shown} mine={mine} onOpenChange={setShowcase} />}
    </section>
  );
}

/** All the badges a person shows, large and in their order: what each one is and who gave it. */
function BadgeShowcase({ pubkey, badges, mine, onOpenChange }: { pubkey: string; badges: ReceivedBadge[]; mine: boolean; onOpenChange: (open: boolean) => void }) {
  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex min-w-0 items-center gap-2">
            <Award aria-hidden="true" className="size-5 shrink-0 text-amber-500" />
            {mine ? t('Your badges') : <span className="min-w-0 truncate"><AuthorName pubkey={pubkey} /></span>}
          </DialogTitle>
          <DialogDescription>{badgeCount(badges.length)}</DialogDescription>
        </DialogHeader>
        <DialogBody>
          <ul className="grid grid-cols-2 gap-3 min-[420px]:grid-cols-3">
            {badges.map(({ badge, coordinate }, index) => (
              <li key={coordinate} className="motion-safe:animate-in motion-safe:fade-in motion-safe:zoom-in-95 motion-safe:fill-mode-both"
                style={{ animationDelay: `${Math.min(index, 12) * 40}ms` }}>
                <Link to={badgeRoute(badge)} onClick={() => onOpenChange(false)}
                  className="group flex h-full flex-col items-center gap-2 rounded-2xl border bg-gradient-to-b from-amber-500/10 to-transparent p-3 text-center hover:border-amber-500/40 hover:bg-amber-500/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring motion-safe:transition-colors">
                  <BadgeImage badge={badge} className="size-20 rounded-2xl motion-safe:transition-transform motion-safe:group-hover:scale-105" />
                  <span dir="auto" className="line-clamp-2 text-sm leading-snug font-semibold">{badge.name}</span>
                  <span className="mt-auto max-w-full truncate text-xs text-muted-foreground">
                    {t('From')} <AuthorName pubkey={badge.pubkey} />
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </DialogBody>
        {mine && (
          <DialogFooter>
            <Button asChild variant="outline" className="rounded-full">
              <Link to="/social/badges" onClick={() => onOpenChange(false)}><Settings2 aria-hidden="true" /> {t('Manage badges')}</Link>
            </Button>
          </DialogFooter>
        )}
      </DialogContent>
    </Dialog>
  );
}
