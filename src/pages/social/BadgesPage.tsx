import { useSeoMeta } from '@unhead/react';
import { ArrowDown, ArrowUp, Eye, EyeOff, Loader2, Plus } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';

import { LoginArea } from '@/components/auth/LoginArea';
import { BadgeEditorDialog } from '@/components/badges/BadgeEditorDialog';
import { BadgeImage } from '@/components/badges/BadgeImage';
import { AuthorName } from '@/components/chat/UserAvatar';
import { FeedEmpty } from '@/components/social/FeedList';
import { SocialHeader } from '@/components/social/SocialLayout';
import { HeaderAction } from '@/components/HeaderAction';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { type ReceivedBadge, useBadgeActions, useBadgesBy, usePersonBadges } from '@/hooks/useBadges';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useToast } from '@/hooks/useToast';
import { t } from '@/lib/i18n';
import { type Badge, badgeRoute } from '@/lib/social/badges';

function Rows() {
  return (
    <div role="group" aria-busy="true" aria-label={t('Loading badges')} className="motion-reduce:[&_*]:animate-none">
      {[0, 1, 2].map(index => (
        <div key={index} aria-hidden="true" className="flex items-center gap-4 border-b px-4 py-4 sm:px-6">
          <Skeleton className="size-14 rounded-2xl" />
          <div className="flex-1 space-y-2"><Skeleton className="h-4 w-1/3" /><Skeleton className="h-3 w-2/3" /></div>
        </div>
      ))}
    </div>
  );
}

function BadgeSummary({ badge, by }: { badge: Badge; by?: boolean }) {
  return (
    <Link to={badgeRoute(badge)} className="group flex min-w-0 flex-1 items-center gap-4 rounded-xl focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">
      <BadgeImage badge={badge} />
      <span className="min-w-0">
        <span className="block truncate font-semibold group-hover:underline" dir="auto">{badge.name}</span>
        {by
          ? <span className="block truncate text-sm text-muted-foreground">{t('From')} <AuthorName pubkey={badge.pubkey} /></span>
          : badge.description && <span className="line-clamp-2 text-sm text-muted-foreground" dir="auto">{badge.description}</span>}
      </span>
    </Link>
  );
}

/** Badges given to me: the ones on my profile, in my order, then the ones I have not added. */
function Received({ pubkey }: { pubkey: string }) {
  const { shown, pending, list, legacy, isLoading } = usePersonBadges(pubkey);
  const actions = useBadgeActions();
  const { toast } = useToast();
  const [busy, setBusy] = useState(false);

  async function write(next: ReceivedBadge[]) {
    if (busy) return;
    setBusy(true);
    try {
      await actions.saveShown(next.map(item => ({ coordinate: item.coordinate, awardId: item.award.event.id })), list, legacy);
    } catch (cause) {
      toast({ title: t('Could not update your badges'), description: cause instanceof Error ? cause.message : undefined, variant: 'destructive' });
    } finally {
      setBusy(false);
    }
  }
  const move = (index: number, by: number) => {
    const next = [...shown];
    const [item] = next.splice(index, 1);
    next.splice(index + by, 0, item);
    return write(next);
  };

  if (isLoading) return <Rows />;
  if (!shown.length && !pending.length) return <FeedEmpty>{t('No badges yet. When someone awards you one, it shows up here.')}</FeedEmpty>;
  return (
    <>
      {pending.length > 0 && (
        <section aria-labelledby="badges-new">
          <h2 id="badges-new" className="px-4 pt-5 pb-1 text-sm font-semibold text-muted-foreground sm:px-6">{t('Awarded to you')}</h2>
          <ul>
            {pending.map(item => (
              <li key={item.coordinate} className="flex items-center gap-3 border-b px-4 py-4 sm:px-6">
                <BadgeSummary badge={item.badge} by />
                <Button className="shrink-0 rounded-full" disabled={busy} onClick={() => void write([...shown, item])}>
                  <Eye aria-hidden="true" /> {t('Show on profile')}
                </Button>
              </li>
            ))}
          </ul>
        </section>
      )}
      {shown.length > 0 && (
        <section aria-labelledby="badges-shown">
          <h2 id="badges-shown" className="flex items-center gap-2 px-4 pt-5 pb-1 text-sm font-semibold text-muted-foreground sm:px-6">
            {t('On your profile')} {busy && <Loader2 aria-hidden="true" className="size-3.5 motion-safe:animate-spin" />}
          </h2>
          <ol>
            {shown.map((item, index) => (
              <li key={item.coordinate} className="flex items-center gap-1 border-b px-4 py-4 sm:px-6">
                <BadgeSummary badge={item.badge} by />
                <Button variant="ghost" size="icon" className="shrink-0 rounded-full" disabled={busy || index === 0} aria-label={t('Move up')} title={t('Move up')} onClick={() => void move(index, -1)}>
                  <ArrowUp aria-hidden="true" />
                </Button>
                <Button variant="ghost" size="icon" className="shrink-0 rounded-full" disabled={busy || index === shown.length - 1} aria-label={t('Move down')} title={t('Move down')} onClick={() => void move(index, 1)}>
                  <ArrowDown aria-hidden="true" />
                </Button>
                <Button variant="ghost" size="icon" className="shrink-0 rounded-full" disabled={busy} aria-label={t('Hide from profile')} title={t('Hide from profile')}
                  onClick={() => void write(shown.filter(other => other.coordinate !== item.coordinate))}>
                  <EyeOff aria-hidden="true" />
                </Button>
              </li>
            ))}
          </ol>
        </section>
      )}
    </>
  );
}

/** Badges I made. */
function Created({ pubkey, onCreate }: { pubkey: string; onCreate: () => void }) {
  const badges = useBadgesBy(pubkey);
  if (badges.isLoading) return <Rows />;
  if (!badges.data?.length) {
    return (
      <FeedEmpty>
        <p className="mb-4">{t('Make a badge for your community, an event, or a thank-you.')}</p>
        <Button className="rounded-full" onClick={onCreate}><Plus aria-hidden="true" /> {t('New badge')}</Button>
      </FeedEmpty>
    );
  }
  return (
    <ul>
      {badges.data.map(badge => (
        <li key={badge.identifier} className="flex items-center gap-3 border-b px-4 py-4 sm:px-6">
          <BadgeSummary badge={badge} />
        </li>
      ))}
    </ul>
  );
}

export function BadgesPage() {
  const { user } = useCurrentUser();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const created = params.get('view') === 'created';
  const [creating, setCreating] = useState(false);
  const mine = useBadgesBy(user?.pubkey);
  useSeoMeta({ title: t('Badges · nostr.buzz'), description: t('Make badges, award them, and choose which ones your profile shows.') });

  return (
    <>
      <SocialHeader ownAction>
        <div className="flex h-14 items-center justify-between gap-3 px-4 sm:px-6">
          <h1 className="min-w-0 truncate font-display text-xl font-bold">{t('Badges')}</h1>
          {user && <HeaderAction icon={Plus} label={t('New badge')} onClick={() => setCreating(true)} />}
        </div>
        <nav aria-label={t('Badge lists')} className="page-tabs px-4 pb-2 sm:px-6">
          {[
            { label: t('Mine'), to: '/social/badges', selected: !created },
            { label: t('Made by me'), to: '/social/badges?view=created', selected: created },
          ].map(item => (
            <Link key={item.to} to={item.to} aria-current={item.selected ? 'page' : undefined}>{item.label}</Link>
          ))}
        </nav>
      </SocialHeader>
      {!user ? (
        <FeedEmpty><p className="mb-4">{t('Join to collect and make badges.')}</p><LoginArea /></FeedEmpty>
      ) : created ? (
        <Created key={user.pubkey} pubkey={user.pubkey} onCreate={() => setCreating(true)} />
      ) : (
        <Received key={user.pubkey} pubkey={user.pubkey} />
      )}
      {creating && user && (
        <BadgeEditorDialog
          taken={mine.data?.map(badge => badge.identifier) ?? []}
          onClose={() => setCreating(false)}
          onSaved={identifier => navigate(badgeRoute({ pubkey: user.pubkey, identifier }))}
        />
      )}
    </>
  );
}
