import { useSeoMeta } from '@unhead/react';
import { HeartHandshake, Loader2 } from 'lucide-react';
import { nip19 } from 'nostr-tools';
import { type FormEvent, type ReactNode, useId, useState } from 'react';
import { Link } from 'react-router-dom';

import { LoginArea } from '@/components/auth/LoginArea';
import { AuthorName, UserAvatar } from '@/components/chat/UserAvatar';
import { FeedEmpty } from '@/components/social/FeedList';
import { SocialHeader } from '@/components/social/SocialLayout';
import { SubscribeDialog, TierDetails } from '@/components/social/Subscriptions';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { useChatSettings } from '@/hooks/useChatSettings';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { type MySubscription, useMySubscriptions, useRemoveTier, useSaveTier, useSubscribers, useTiers } from '@/hooks/useSubscriptions';
import { useToast } from '@/hooks/useToast';
import { useWallet } from '@/hooks/useWallet';
import { useZapIssuers } from '@/hooks/useZapIssuers';
import { nowSeconds } from '@/lib/dm/nip17';
import { locale, t, tf } from '@/lib/i18n';
import { formatDay, isActive, MAX_PRICE, MIN_PRICE, type Member, OWN_TIER_D, type Tier } from '@/lib/social/subscriptions';

function Section({ title, description, children }: { title: string; description?: string; children: ReactNode }) {
  return (
    <section className="space-y-2">
      <div className="px-1">
        <h2 className="font-display text-sm font-bold tracking-wide text-muted-foreground uppercase">{title}</h2>
        {description && <p className="mt-0.5 text-sm text-muted-foreground">{description}</p>}
      </div>
      <div className="overflow-hidden rounded-2xl border bg-card shadow-sm">{children}</div>
    </section>
  );
}

function ListSkeleton() {
  return (
    <div role="group" aria-busy="true" aria-label={t('Loading')} className="space-y-3 p-4">
      {[0, 1].map(index => (
        <div key={index} className="flex items-center gap-3">
          <Skeleton className="size-10 rounded-full" />
          <div className="flex-1 space-y-1.5"><Skeleton className="h-4 w-32" /><Skeleton className="h-3 w-24" /></div>
        </div>
      ))}
    </div>
  );
}

function Person({ pubkey, detail, action }: { pubkey: string; detail: ReactNode; action?: ReactNode }) {
  const npub = nip19.npubEncode(pubkey);
  return (
    <li className="flex items-center gap-3 border-b px-4 py-3 last:border-b-0">
      <Link to={`/${npub}`} className="shrink-0 rounded-full" tabIndex={-1} aria-hidden="true">
        <UserAvatar pubkey={pubkey} className="size-10" />
      </Link>
      <div className="min-w-0 flex-1">
        <Link to={`/${npub}`} className="block truncate rounded font-semibold hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
          <AuthorName pubkey={pubkey} />
        </Link>
        <p className="truncate text-sm text-muted-foreground">{detail}</p>
      </div>
      {action}
    </li>
  );
}

function status(member: Member, now: number): string {
  if (member.paidUntil <= 0) return t('Not paid yet');
  if (!isActive(member, now)) return tf('Ended {date}', { date: formatDay(member.paidUntil) });
  return member.stopped ? tf('Stopped. Paid until {date}', { date: formatDay(member.paidUntil) }) : tf('Paid until {date}', { date: formatDay(member.paidUntil) });
}

function subscriptionDetail(member: MySubscription, now: number): string {
  const price = tf('{sats} sats a month', { sats: member.subscription.sats.toLocaleString(locale()) });
  return `${price} · ${status(member, now)}`;
}

function MySubscriptions() {
  const mine = useMySubscriptions();
  const { settings, updateSettings } = useChatSettings();
  const wallet = useWallet();
  const [managing, setManaging] = useState<string>();
  const switchId = useId();
  const now = nowSeconds();
  // Stopped ones that ended over three months ago are history.
  const list = (mine.data ?? []).filter(member => !member.stopped || member.paidUntil > now - 90 * 86_400);
  return (
    <Section title={t('Subscribed')}>
      <div className="flex items-center justify-between gap-4 border-b px-4 py-3.5">
        <label htmlFor={switchId} className="min-w-0 cursor-pointer">
          <span className="block font-medium">{t('Renew automatically')}</span>
          <span className="mt-0.5 block text-sm text-muted-foreground">
            {wallet.configured ? t('Your wallet pays a day before each month ends, while the app is open.') : t('Connect a wallet to renew on its own.')}
          </span>
        </label>
        <Switch id={switchId} checked={settings.autoRenew} onCheckedChange={value => updateSettings({ autoRenew: value })} />
      </div>
      {mine.isPending ? <ListSkeleton /> : mine.isError ? (
        <div role="alert" className="space-y-2 p-4 text-center text-sm">
          <p>{t('Could not load it.')}</p>
          <Button variant="outline" onClick={() => void mine.refetch()}>{t('Try again')}</Button>
        </div>
      ) : list.length ? (
        <ul>
          {list.map(member => (
            <Person key={member.subscription.id} pubkey={member.creator} detail={subscriptionDetail(member, now)}
              action={<Button variant="outline" size="sm" className="shrink-0 rounded-full" onClick={() => setManaging(member.creator)}>{t('Manage')}</Button>} />
          ))}
        </ul>
      ) : <p className="px-4 py-6 text-center text-sm text-muted-foreground">{t('Subscribe to a creator from their profile.')}</p>}
      {managing && <SubscribeDialog creator={managing} open onOpenChange={open => !open && setManaging(undefined)} />}
    </Section>
  );
}

function TierForm({ tier, onDone }: { tier?: Tier; onDone: () => void }) {
  const save = useSaveTier();
  const { toast } = useToast();
  const [price, setPrice] = useState(tier ? String(tier.sats) : '');
  const [title, setTitle] = useState(tier?.title ?? '');
  const [about, setAbout] = useState(tier?.about ?? '');
  const [perks, setPerks] = useState(tier?.perks.join('\n') ?? '');
  const priceId = useId(), titleId = useId(), aboutId = useId(), perksId = useId();
  const sats = Number(price);
  const valid = price !== '' && Number.isSafeInteger(sats) && sats >= MIN_PRICE && sats <= MAX_PRICE;
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!valid || save.isPending) return;
    try {
      await save.mutateAsync({ draft: { sats, title, about, perks: perks.split('\n') }, previous: tier });
      toast({ title: t('Saved') });
      onDone();
    } catch (cause) {
      toast({ title: t('Could not save'), description: cause instanceof Error ? cause.message : undefined, variant: 'destructive' });
    }
  };
  return (
    <form onSubmit={event => void submit(event)} className="space-y-4 p-4">
      <div className="space-y-1.5">
        <Label htmlFor={priceId}>{t('Price in sats a month')}</Label>
        <Input id={priceId} inputMode="numeric" required value={price} placeholder="5000" className="tabular-nums"
          aria-invalid={price !== '' && !valid} onChange={event => setPrice(event.target.value.replace(/\D/g, '').slice(0, 7))} />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor={titleId}>{t('Name')}</Label>
        <Input id={titleId} value={title} maxLength={80} placeholder={t('Supporter')} dir="auto" onChange={event => setTitle(event.target.value)} />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor={aboutId}>{t('What subscribers get')}</Label>
        <Textarea id={aboutId} value={about} maxLength={2000} rows={3} dir="auto" onChange={event => setAbout(event.target.value)} />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor={perksId}>{t('Perks, one per line')}</Label>
        <Textarea id={perksId} value={perks} rows={3} dir="auto" placeholder={t('Posts for subscribers')} onChange={event => setPerks(event.target.value)} />
      </div>
      <div className="flex flex-wrap justify-end gap-2">
        {tier && <Button type="button" variant="ghost" onClick={onDone}>{t('Cancel')}</Button>}
        <Button type="submit" disabled={!valid || save.isPending}>
          {save.isPending && <Loader2 className="motion-safe:animate-spin" />}
          {tier ? t('Save') : t('Offer subscription')}
        </Button>
      </div>
    </form>
  );
}

function MyTier() {
  const { user } = useCurrentUser();
  const { tiers, isLoading } = useTiers(user?.pubkey);
  const issuers = useZapIssuers();
  const remove = useRemoveTier();
  const { toast } = useToast();
  const [editing, setEditing] = useState(false);
  // This app edits its own tier. Tiers made in other apps are shown, and can be turned off.
  const own = tiers.find(item => item.d === OWN_TIER_D);
  const turnOff = async (tier: Tier) => {
    try {
      await remove.mutateAsync(tier);
      toast({ title: t('Subscription turned off'), description: t('People who paid keep it until their month ends.') });
    } catch (cause) {
      toast({ title: t('Could not save'), description: cause instanceof Error ? cause.message : undefined, variant: 'destructive' });
    }
  };
  return (
    <Section title={t('Your subscription')} description={t('People pay you each month with a zap and get your posts for subscribers.')}>
      {issuers.data && !issuers.data.length && (
        <p role="alert" className="border-b bg-amber-400/10 px-4 py-3 text-sm">{t('Add a Lightning address that takes zaps to your profile to get paid.')}</p>
      )}
      {isLoading ? <ListSkeleton /> : (editing || !own) && (editing || !tiers.length)
        ? <TierForm key={own?.id ?? 'new'} tier={editing ? own : undefined} onDone={() => setEditing(false)} />
        : tiers.map(tier => (
          <div key={tier.address} className="space-y-3 border-b p-4 last:border-b-0">
            <TierDetails tier={tier} />
            <div className="flex flex-wrap justify-end gap-2">
              <Button variant="ghost" className="text-destructive hover:text-destructive" disabled={remove.isPending} onClick={() => void turnOff(tier)}>
                {t('Turn off')}
              </Button>
              {tier.d === OWN_TIER_D && <Button variant="outline" onClick={() => setEditing(true)}>{t('Edit')}</Button>}
            </div>
          </div>
        ))}
    </Section>
  );
}

function MySubscribers() {
  const { user } = useCurrentUser();
  const { tiers } = useTiers(user?.pubkey);
  const subscribers = useSubscribers(tiers.length > 0);
  const now = nowSeconds();
  if (!tiers.length) return null;
  const paid = (subscribers.data ?? []).filter(member => member.paidUntil > 0);
  const active = paid.filter(member => isActive(member, now)).length;
  return (
    <Section title={t('Subscribers')} description={subscribers.data ? tf('{n} paying now', { n: active.toLocaleString(locale()) }) : undefined}>
      {subscribers.isPending ? <ListSkeleton /> : subscribers.isError ? (
        <div role="alert" className="space-y-2 p-4 text-center text-sm">
          <p>{t('Could not load it.')}</p>
          <Button variant="outline" onClick={() => void subscribers.refetch()}>{t('Try again')}</Button>
        </div>
      ) : paid.length ? (
        <ul>{paid.slice(0, 300).map(member => <Person key={member.subscriber} pubkey={member.subscriber} detail={status(member, now)} />)}</ul>
      ) : <p className="px-4 py-6 text-center text-sm text-muted-foreground">{t('No subscribers yet.')}</p>}
    </Section>
  );
}

/** Monthly subscriptions: the creators this account supports, and its own tier and subscribers. */
export function SubscriptionsPage() {
  const { user } = useCurrentUser();
  useSeoMeta({ title: t('Subscriptions · nostr.buzz') });
  return (
    <>
      <SocialHeader>
        <div className="flex h-14 items-center gap-2 px-4 sm:px-6">
          <HeartHandshake aria-hidden="true" className="size-5 text-amber-600 dark:text-amber-400" />
          <h1 className="font-display text-xl font-bold">{t('Subscriptions')}</h1>
        </div>
      </SocialHeader>
      {!user ? (
        <FeedEmpty>
          <p>{t('Log in to support creators each month.')}</p>
          <div className="mt-4 flex justify-center"><LoginArea className="max-w-60" /></div>
        </FeedEmpty>
      ) : (
        <div className="space-y-6 px-4 py-5 sm:px-6">
          <MySubscriptions />
          <MyTier />
          <MySubscribers />
        </div>
      )}
    </>
  );
}
