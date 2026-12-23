import type { NostrEvent } from '@nostrify/nostrify';
import { useQueryClient } from '@tanstack/react-query';
import { Check, HeartHandshake, Loader2, Lock } from 'lucide-react';
import { nip19 } from 'nostr-tools';
import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';

import { LoginArea } from '@/components/auth/LoginArea';
import { RelativeTime } from '@/components/RelativeTime';
import { MessageText } from '@/components/chat/MessageText';
import { ProfileEmojiText, UserAvatar } from '@/components/chat/UserAvatar';
import { FeedEmpty } from '@/components/social/FeedList';
import { PostSkeleton, QuoteCard } from '@/components/social/PostCard';
import { ZapDialog } from '@/components/social/ZapDialog';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Skeleton } from '@/components/ui/skeleton';
import { useAuthor } from '@/hooks/useAuthor';
import { useChatSettings } from '@/hooks/useChatSettings';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import {
  rememberPayment, useMySubscription, useStopSubscription, useSubscribe, useSubscriberPosts, useTiers,
} from '@/hooks/useSubscriptions';
import { useToast } from '@/hooks/useToast';
import { useWallet } from '@/hooks/useWallet';
import { nowSeconds } from '@/lib/dm/nip17';
import type { Rumor } from '@/lib/dm/types';
import { displayName } from '@/lib/format';
import { locale, t, tf } from '@/lib/i18n';
import { imetaMedia } from '@/lib/social/media';
import { formatDay, isActive, isDue, type Tier } from '@/lib/social/subscriptions';
import { cn } from '@/lib/utils';

function price(sats: number): string {
  return tf('{sats} sats a month', { sats: sats.toLocaleString(locale()) });
}

/** A tier's name, price, description and perks. */
export function TierDetails({ tier, className }: { tier: Tier; className?: string }) {
  return (
    <div className={cn('min-w-0 space-y-2', className)}>
      <div className="flex min-w-0 items-baseline justify-between gap-3">
        <p className="min-w-0 truncate font-semibold" dir="auto">{tier.title || t('Monthly')}</p>
        <p className="shrink-0 text-sm font-semibold text-amber-700 tabular-nums dark:text-amber-400">{price(tier.sats)}</p>
      </div>
      {tier.about && <p className="line-clamp-4 text-sm whitespace-pre-line text-muted-foreground" dir="auto">{tier.about}</p>}
      {tier.perks.length > 0 && (
        <ul className="space-y-1 text-sm">
          {tier.perks.map((perk, index) => (
            <li key={index} className="flex gap-2" dir="auto">
              <Check aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-amber-600 dark:text-amber-400" />
              <span className="min-w-0 break-words">{perk}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Subscribe to a creator, pay the next month, or stop. */
export function SubscribeDialog({ creator, open, onOpenChange }: { creator: string; open: boolean; onOpenChange: (open: boolean) => void }) {
  const { user } = useCurrentUser();
  const { tiers, isLoading, error, refetch } = useTiers(open ? creator : undefined);
  const mine = useMySubscription(open && user ? creator : undefined);
  const author = useAuthor(creator);
  const name = displayName(creator, author.data?.metadata);
  const { settings } = useChatSettings();
  const wallet = useWallet();
  const subscribe = useSubscribe();
  const stop = useStopSubscription();
  const client = useQueryClient();
  const { toast } = useToast();
  const [chosen, setChosen] = useState<string>();
  const [paying, setPaying] = useState<{ event: NostrEvent; sats: number }>();

  const now = nowSeconds();
  const member = mine.data;
  const tier = tiers.find(item => item.address === chosen) ?? tiers.find(item => item.address === member?.subscription.address) ?? tiers[0];
  // A subscription still going (or never paid) is paid with its own event; otherwise a new one starts.
  const current = member && !member.stopped && member.subscription.address === tier?.address ? member : undefined;
  const active = !!member && isActive(member, now);
  const busy = subscribe.isPending || stop.isPending;
  const refresh = () => void client.invalidateQueries({ queryKey: ['subscriptions', 'mine'] });

  const pay = async () => {
    if (!tier || busy) return;
    try {
      if (current) setPaying({ event: current.subscription.event, sats: current.subscription.sats });
      else setPaying({ event: await subscribe.mutateAsync(tier), sats: tier.sats });
    } catch (cause) {
      toast({ title: t('Could not subscribe'), description: cause instanceof Error ? cause.message : undefined, variant: 'destructive' });
    }
  };
  const stopNow = async () => {
    if (!member || busy) return;
    try {
      await stop.mutateAsync(member);
      toast({ title: t('Subscription stopped'), description: member.paidUntil > now ? tf('Paid until {date}', { date: formatDay(member.paidUntil) }) : undefined });
    } catch (cause) {
      toast({ title: t('Could not stop it'), description: cause instanceof Error ? cause.message : undefined, variant: 'destructive' });
    }
  };

  if (paying) {
    return (
      <ZapDialog pubkey={creator} event={paying.event} initialSats={paying.sats} open
        onOpenChange={value => { if (!value) { setPaying(undefined); refresh(); } }}
        onPaid={sats => { rememberPayment(paying.event.id, sats); refresh(); }} />
    );
  }

  const status = !member ? undefined
    : member.stopped ? (active ? tf('Stopped. Paid until {date}', { date: formatDay(member.paidUntil) }) : undefined)
    : active ? (settings.autoRenew && wallet.configured
      ? tf('Subscribed. Renews {date}', { date: formatDay(member.paidUntil) })
      : tf('Subscribed until {date}', { date: formatDay(member.paidUntil) }))
    : member.paidUntil > 0 ? tf('Ended {date}', { date: formatDay(member.paidUntil) }) : undefined;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader className="items-center text-center">
          <UserAvatar pubkey={creator} className="size-14" />
          <DialogTitle className="flex max-w-full min-w-0 items-center justify-center gap-1.5 font-display text-xl">
            <span className="shrink-0 whitespace-nowrap">{t('Subscribe to')}</span>
            <bdi dir="auto" className="min-w-0 truncate"><ProfileEmojiText text={name} tags={author.data?.event?.tags} /></bdi>
          </DialogTitle>
          <DialogDescription>{t('Paid with a zap each month. Stop any time.')}</DialogDescription>
        </DialogHeader>
        <DialogBody className="space-y-3">
          {!user ? (
            <div className="flex justify-center py-2"><LoginArea className="max-w-60" /></div>
          ) : isLoading ? (
            <div role="group" aria-busy="true" aria-label={t('Loading')} className="space-y-2">
              <Skeleton className="h-5 w-2/3" />
              <Skeleton className="h-4 w-full" />
              <Skeleton className="h-4 w-4/5" />
            </div>
          ) : error ? (
            <div role="alert" className="space-y-2 text-center text-sm">
              <p>{t('Could not load it.')}</p>
              <Button variant="outline" onClick={() => void refetch()}>{t('Try again')}</Button>
            </div>
          ) : !tiers.length ? (
            <p className="text-center text-sm text-muted-foreground">{tf('{name} has no subscription right now.', { name })}</p>
          ) : tiers.length === 1 ? (
            <TierDetails tier={tiers[0]} className="rounded-2xl border p-4" />
          ) : (
            <div role="radiogroup" aria-label={t('Tiers')} className="space-y-2">
              {tiers.map(item => (
                <button key={item.address} type="button" role="radio" aria-checked={item.address === tier?.address}
                  onClick={() => setChosen(item.address)}
                  className={cn('w-full rounded-2xl border p-4 text-start transition-colors hover:bg-accent/40 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                    item.address === tier?.address && 'border-amber-500 bg-amber-500/5 ring-1 ring-amber-500')}>
                  <TierDetails tier={item} />
                </button>
              ))}
            </div>
          )}
          {status && <p role="status" className="text-center text-sm font-medium">{status}</p>}
        </DialogBody>
        {user && tier && (
          <DialogFooter className="flex-col sm:flex-col">
            {!(current && active && !isDue(current, now)) && (
              <Button className="h-11 w-full rounded-xl" disabled={busy} onClick={() => void pay()}>
                {subscribe.isPending ? <Loader2 className="motion-safe:animate-spin" /> : <HeartHandshake />}
                {current ? tf('Pay {sats} sats', { sats: current.subscription.sats.toLocaleString(locale()) })
                  : tf('Subscribe for {sats} sats', { sats: tier.sats.toLocaleString(locale()) })}
              </Button>
            )}
            {member && !member.stopped && active && (
              <Button variant="ghost" className="w-full text-destructive hover:text-destructive" disabled={busy} onClick={() => void stopNow()}>
                {stop.isPending && <Loader2 className="motion-safe:animate-spin" />}
                {t('Stop subscription')}
              </Button>
            )}
          </DialogFooter>
        )}
      </DialogContent>
    </Dialog>
  );
}

/** Under a profile's actions: the creator's monthly subscription, if they offer one. */
export function ProfileSubscription({ pubkey, mine }: { pubkey: string; mine: boolean }) {
  const { user } = useCurrentUser();
  const { tiers } = useTiers(pubkey);
  const subscription = useMySubscription(user && !mine && tiers.length ? pubkey : undefined);
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  if (!tiers.length) return null;
  const member = subscription.data;
  const active = !!member && isActive(member, nowSeconds());
  const cheapest = tiers[0].sats.toLocaleString(locale());
  return (
    <div className="mt-4 flex items-center gap-3 rounded-2xl border bg-gradient-to-br from-amber-400/10 to-transparent p-3">
      <span aria-hidden="true" className="grid size-10 shrink-0 place-items-center rounded-xl bg-amber-400/20 text-amber-700 dark:text-amber-300">
        <HeartHandshake className="size-5" />
      </span>
      <div className="min-w-0 flex-1">
        <p className="truncate font-semibold">{mine ? t('Your subscription') : active ? t('Subscribed') : t('Monthly subscription')}</p>
        <p className="truncate text-sm text-muted-foreground">
          {active && member ? tf('Until {date}', { date: formatDay(member.paidUntil) })
            : tiers.length > 1 ? tf('From {sats} sats a month', { sats: cheapest }) : price(tiers[0].sats)}
        </p>
      </div>
      {mine ? (
        <Button variant="outline" className="shrink-0 rounded-full" onClick={() => navigate('/social/subscriptions')}>{t('Manage')}</Button>
      ) : user ? (
        <Button variant={active ? 'outline' : 'default'} className="shrink-0 rounded-full" onClick={() => setOpen(true)}>
          {active ? t('Manage') : t('Subscribe')}
        </Button>
      ) : null}
      {open && <SubscribeDialog creator={pubkey} open onOpenChange={setOpen} />}
    </div>
  );
}

/** A post only subscribers got. It stays private: no replies, reposts or quotes, which would make it public. */
export function SubscriberPostCard({ rumor }: { rumor: Rumor }) {
  const author = useAuthor(rumor.pubkey);
  const media = useMemo(() => imetaMedia(rumor), [rumor]);
  const name = displayName(rumor.pubkey, author.data?.metadata);
  return (
    <article className="flex gap-3 border-b px-4 py-3">
      <Link to={`/${nip19.npubEncode(rumor.pubkey)}`} aria-label={name} className="shrink-0 rounded-full focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
        <UserAvatar pubkey={rumor.pubkey} className="size-10" />
      </Link>
      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 items-center gap-1 text-[15px] leading-5">
          <Link to={`/${nip19.npubEncode(rumor.pubkey)}`} className="min-w-0 truncate font-bold hover:underline" dir="auto">
            <ProfileEmojiText text={name} tags={author.data?.event?.tags ?? []} />
          </Link>
          <span aria-hidden="true" className="shrink-0 text-muted-foreground">·</span>
          <RelativeTime seconds={rumor.created_at} short className="shrink-0 text-muted-foreground" />
        </div>
        <p className="mt-1 inline-flex items-center gap-1 rounded-full bg-amber-400/15 px-2 py-0.5 text-xs font-medium text-amber-800 dark:text-amber-300">
          <Lock aria-hidden="true" className="size-3" /> {t('Subscribers only')}
        </p>
        <MessageText content={rumor.content} emojiTags={rumor.tags} imageUrls={media.images} videoUrls={media.videos}
          posters={media.posters} mediaSizes={media.sizes} mediaAlts={media.alts} mediaLayout="grid" hashtags
          renderQuote={quote => <QuoteCard quote={quote} />} className="mt-1 text-[15px] leading-normal" />
      </div>
    </article>
  );
}

/** A profile's "Exclusive" tab: the posts for subscribers this account has. */
export function SubscriberPosts({ pubkey }: { pubkey: string }) {
  const { user } = useCurrentUser();
  const isMe = user?.pubkey === pubkey;
  const { tiers } = useTiers(pubkey);
  const { posts, isLoading, supported } = useSubscriberPosts(pubkey, !!user);
  const subscription = useMySubscription(user && !isMe ? pubkey : undefined);
  const [open, setOpen] = useState(false);
  const active = !!subscription.data && isActive(subscription.data, nowSeconds());

  if (!user) {
    return (
      <FeedEmpty>
        <p>{t('Log in to see posts for subscribers.')}</p>
        <div className="mt-4 flex justify-center"><LoginArea className="max-w-60" /></div>
      </FeedEmpty>
    );
  }
  if (!supported) return <FeedEmpty><p>{t('Your signer can’t open private posts.')}</p></FeedEmpty>;
  return (
    <>
      {!isMe && !active && tiers.length > 0 && (
        <div className="m-4 flex flex-col items-center gap-3 rounded-2xl border border-dashed px-6 py-8 text-center">
          <Lock aria-hidden="true" className="size-6 text-amber-600 dark:text-amber-400" />
          <p className="text-muted-foreground">{t('Subscribe to get their posts for subscribers.')}</p>
          <Button className="rounded-full" onClick={() => setOpen(true)}><HeartHandshake /> {t('Subscribe')}</Button>
        </div>
      )}
      {posts.map(rumor => <SubscriberPostCard key={rumor.id} rumor={rumor} />)}
      {isLoading && !posts.length && <PostSkeleton />}
      {!isLoading && !posts.length && (isMe || active || !tiers.length) && (
        <FeedEmpty>
          <p>{isMe ? t('Posts only your subscribers see show here. Choose “Subscribers only” when you post.') : t('No posts for subscribers yet.')}</p>
        </FeedEmpty>
      )}
      {open && <SubscribeDialog creator={pubkey} open onOpenChange={setOpen} />}
    </>
  );
}
