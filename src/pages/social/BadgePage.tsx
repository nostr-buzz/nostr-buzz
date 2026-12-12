import { useSeoMeta } from '@unhead/react';
import { ArrowLeft, Award, Eye, EyeOff, Link2, Loader2, Pencil, Trash2, Users } from 'lucide-react';
import { nip19 } from 'nostr-tools';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';

import { AwardBadgeDialog } from '@/components/badges/AwardBadgeDialog';
import { BadgeEditorDialog } from '@/components/badges/BadgeEditorDialog';
import { BadgeImage } from '@/components/badges/BadgeImage';
import { AuthorName, UserAvatar } from '@/components/chat/UserAvatar';
import { RelativeTime } from '@/components/RelativeTime';
import { FeedEmpty } from '@/components/social/FeedList';
import { SocialHeader } from '@/components/social/SocialLayout';
import {
  AlertDialog, AlertDialogAction, AlertDialogBody, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { useBadge, useBadgeActions, useBadgeAwards, useBadgesBy, usePersonBadges } from '@/hooks/useBadges';
import { useIsBlocked } from '@/hooks/useBlockList';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useToast } from '@/hooks/useToast';
import { t, tf } from '@/lib/i18n';
import { type Badge, badgeCoordinate, badgeRoute } from '@/lib/social/badges';

const HOLDERS_PAGE = 30;

function Holders({ badge }: { badge: Badge }) {
  const awards = useBadgeAwards(badge);
  const [count, setCount] = useState(HOLDERS_PAGE);
  const holders = awards.data?.holders ?? [];
  return (
    <section aria-labelledby="badge-holders" className="border-t">
      <h2 id="badge-holders" className="flex items-center gap-2 px-4 pt-5 pb-2 font-display text-lg font-bold sm:px-6">
        <Users aria-hidden="true" className="size-5 text-amber-700 dark:text-amber-400" />
        {t('Holders')}
        {awards.data && <span className="text-sm font-medium tabular-nums text-muted-foreground">{holders.length.toLocaleString()}</span>}
      </h2>
      {awards.isLoading ? (
        <div aria-busy="true" className="space-y-4 px-4 py-2 sm:px-6">
          {[0, 1, 2].map(index => <div key={index} className="flex items-center gap-3"><Skeleton className="size-10 rounded-full" /><Skeleton className="h-3 w-1/3" /></div>)}
        </div>
      ) : holders.length === 0 ? (
        <p className="px-4 pb-8 text-muted-foreground sm:px-6">{t('No one has this badge yet.')}</p>
      ) : (
        <>
          <ul className="pb-2">
            {holders.slice(0, count).map(({ pubkey, award }) => (
              <li key={pubkey}>
                <Link to={`/${nip19.npubEncode(pubkey)}`} className="flex min-h-14 items-center gap-3 px-4 py-2 hover:bg-accent/40 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring sm:px-6">
                  <UserAvatar pubkey={pubkey} className="size-10 shrink-0" />
                  <AuthorName pubkey={pubkey} className="block min-w-0 flex-1 truncate font-medium" />
                  <RelativeTime seconds={award.event.created_at} className="shrink-0 text-sm text-muted-foreground" />
                </Link>
              </li>
            ))}
          </ul>
          {count < holders.length && (
            <div className="flex justify-center pb-6">
              <Button variant="outline" className="rounded-full" onClick={() => setCount(shown => shown + HOLDERS_PAGE)}>{t('Show more')}</Button>
            </div>
          )}
        </>
      )}
    </section>
  );
}

function Details({ badge }: { badge: Badge }) {
  const { user } = useCurrentUser();
  const navigate = useNavigate();
  const { toast } = useToast();
  const actions = useBadgeActions();
  const mine = user?.pubkey === badge.pubkey;
  const myBadges = useBadgesBy(mine ? user?.pubkey : undefined);
  const my = usePersonBadges(user?.pubkey);
  const [dialog, setDialog] = useState<'award' | 'edit' | 'delete'>();
  const [busy, setBusy] = useState(false);
  const coordinate = badgeCoordinate(badge.pubkey, badge.identifier);
  const shown = my.shown.find(item => item.coordinate === coordinate);
  const pending = my.pending.find(item => item.coordinate === coordinate);

  async function run(work: () => Promise<void>, failed: string) {
    if (busy) return;
    setBusy(true);
    try {
      await work();
    } catch (cause) {
      toast({ title: failed, description: cause instanceof Error ? cause.message : undefined, variant: 'destructive' });
    } finally {
      setBusy(false);
    }
  }
  const pairs = (items: typeof my.shown) => items.map(item => ({ coordinate: item.coordinate, awardId: item.award.event.id }));
  const show = () => run(async () => {
    if (pending) await actions.saveShown(pairs([...my.shown, pending]), my.list, my.legacy);
  }, t('Could not update your badges'));
  const hide = () => run(() => actions.saveShown(pairs(my.shown.filter(item => item.coordinate !== coordinate)), my.list, my.legacy), t('Could not update your badges'));
  const remove = () => run(async () => {
    await actions.remove(badge);
    toast({ title: t('Badge deleted') });
    navigate('/social/badges?view=created');
  }, t('Could not delete the badge'));

  return (
    <article aria-labelledby="badge-name" className="motion-safe:animate-in motion-safe:fade-in motion-safe:duration-200">
      <div className="flex flex-col items-center overflow-hidden px-4 pt-8 pb-6 text-center sm:px-6">
        <div className="badge-stage">
          <span aria-hidden="true" className="badge-rays" />
          <BadgeImage badge={badge} large className="relative size-40 rounded-[2rem] shadow-xl sm:size-48" />
        </div>
        <h1 id="badge-name" dir="auto" className="mt-5 max-w-full font-display text-3xl leading-tight font-bold tracking-tight text-balance wrap-anywhere sm:text-[2.5rem]">{badge.name}</h1>
        {badge.description && <p dir="auto" className="mt-2 max-w-prose text-lg leading-relaxed wrap-anywhere text-muted-foreground">{badge.description}</p>}
        <Link to={`/${nip19.npubEncode(badge.pubkey)}`} className="mt-4 flex max-w-full items-center gap-2 rounded-full bg-muted py-1 ps-1 pe-3 text-sm hover:bg-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">
          <UserAvatar pubkey={badge.pubkey} className="size-7" />
          <span className="text-muted-foreground">{t('By')}</span>
          <AuthorName pubkey={badge.pubkey} className="min-w-0 truncate font-semibold" />
        </Link>

        <div className="mt-6 flex flex-wrap justify-center gap-2">
          {mine && <Button className="rounded-full" onClick={() => setDialog('award')}><Award aria-hidden="true" /> {t('Award badge')}</Button>}
          {pending && (
            <Button className="rounded-full" disabled={busy} onClick={() => void show()}>
              {busy ? <Loader2 aria-hidden="true" className="motion-safe:animate-spin" /> : <Eye aria-hidden="true" />} {t('Show on profile')}
            </Button>
          )}
          {shown && (
            <Button variant="outline" className="rounded-full" disabled={busy} onClick={() => void hide()}>
              {busy ? <Loader2 aria-hidden="true" className="motion-safe:animate-spin" /> : <EyeOff aria-hidden="true" />} {t('Hide from profile')}
            </Button>
          )}
          {mine && <Button variant="outline" className="rounded-full" onClick={() => setDialog('edit')}><Pencil aria-hidden="true" /> {t('Edit')}</Button>}
          {mine && (
            <Button variant="outline" className="rounded-full text-destructive hover:text-destructive" onClick={() => setDialog('delete')}>
              <Trash2 aria-hidden="true" /> {t('Delete')}
            </Button>
          )}
        </div>
        {(shown || pending) && <p className="mt-3 text-sm text-muted-foreground">{shown ? t('You have this badge. It is on your profile.') : t('You were awarded this badge.')}</p>}
      </div>

      <Holders badge={badge} />

      {dialog === 'award' && <AwardBadgeDialog badge={badge} onClose={() => setDialog(undefined)} />}
      {dialog === 'edit' && <BadgeEditorDialog badge={badge} taken={myBadges.data?.map(other => other.identifier) ?? []} onClose={() => setDialog(undefined)} />}
      {dialog === 'delete' && (
        <AlertDialog open onOpenChange={open => { if (!open && !busy) setDialog(undefined); }}>
          <AlertDialogContent>
            <AlertDialogHeader><AlertDialogTitle>{t('Delete this badge?')}</AlertDialogTitle></AlertDialogHeader>
            <AlertDialogBody><AlertDialogDescription>
              {t('It is removed from your relays. People who already hold it may still see it elsewhere.')}
            </AlertDialogDescription></AlertDialogBody>
            <AlertDialogFooter>
              <AlertDialogCancel disabled={busy}>{t('Cancel')}</AlertDialogCancel>
              <AlertDialogAction disabled={busy} className="bg-destructive text-white hover:bg-destructive/90" onClick={event => { event.preventDefault(); void remove(); }}>
                {t('Delete')}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      )}
    </article>
  );
}

export function BadgePage({ pubkey, identifier, relays = [] }: { pubkey: string; identifier: string; relays?: string[] }) {
  const badge = useBadge(pubkey, identifier, relays);
  const blocked = useIsBlocked(pubkey);
  const { toast } = useToast();
  useSeoMeta({ title: tf('{name} · nostr.buzz', { name: badge.data?.name ?? t('Badge') }) });

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(new URL(badgeRoute({ pubkey, identifier }), window.location.origin).href);
      toast({ title: t('Link copied') });
    } catch {
      toast({ title: t('Could not copy the link'), description: t('You can copy the address from your browser.'), variant: 'destructive' });
    }
  };

  return (
    <>
      <SocialHeader>
        <div className="flex h-14 items-center gap-4 px-2 sm:px-4">
          <Button asChild variant="ghost" size="icon" className="rounded-full"><Link to="/social/badges" aria-label={t('Back to Badges')}><ArrowLeft /></Link></Button>
          <span className="font-display text-xl font-bold">{t('Badge')}</span>
          {badge.data && <Button variant="ghost" size="icon" className="ms-auto rounded-full" aria-label={t('Copy badge link')} title={t('Copy badge link')} onClick={() => void copyLink()}><Link2 /></Button>}
        </div>
      </SocialHeader>
      {blocked ? <FeedEmpty>{t('You blocked this person.')}</FeedEmpty>
        : badge.data ? <Details key={`${pubkey}:${identifier}`} badge={badge.data} />
        : badge.isLoading ? (
          <div role="group" aria-busy="true" aria-label={t('Loading badge')} className="flex flex-col items-center gap-4 px-4 py-8 motion-reduce:[&_*]:animate-none">
            <Skeleton className="size-40 rounded-[2rem]" /><Skeleton className="h-9 w-1/2" /><Skeleton className="h-4 w-2/3" />
          </div>
        )
        : <FeedEmpty><p className="font-semibold text-foreground">{t('Badge unavailable')}</p><p className="mt-1">{t('This badge couldn’t be found on the connected relays.')}</p></FeedEmpty>}
    </>
  );
}
