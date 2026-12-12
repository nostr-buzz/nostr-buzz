import { useSeoMeta } from '@unhead/react';
import { Heart, type LucideIcon, MessageCircle, PenLine, Repeat2, UserPlus, Zap } from 'lucide-react';
import { nip19 } from 'nostr-tools';
import { useId, useState } from 'react';
import { Link } from 'react-router-dom';

import { LoginArea } from '@/components/auth/LoginArea';
import { AuthorName, UserAvatar } from '@/components/chat/UserAvatar';
import { FeedEmpty } from '@/components/social/FeedList';
import { SocialHeader } from '@/components/social/SocialLayout';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useInsights } from '@/hooks/useInsights';
import { type SocialNotification, useNewFollowers, useSocialRelays } from '@/hooks/useSocial';
import { locale, t, tf } from '@/lib/i18n';
import { INSIGHT_PERIODS, type InsightBucket, type InsightPeriod, type Insights, type TopPost } from '@/lib/social/insights';
import { compactCount, contentWarning, postRoute } from '@/lib/social/notes';
import { cn } from '@/lib/utils';
import { formatSats } from '@/lib/zap';

const dayFormat = new Intl.DateTimeFormat(locale(), { month: 'short', day: 'numeric' });
const dayOf = (seconds: number) => dayFormat.format(new Date(seconds * 1000));

/** How your posts did lately: what came back, the posts that did best, and who followed. */
export function InsightsPage() {
  const { user } = useCurrentUser();
  const [days, setDays] = useState<InsightPeriod>(30);
  const insights = useInsights(user?.pubkey, days);
  const relays = useSocialRelays();
  // The same list Notifications keeps: followers this device saw arrive.
  const followers = useNewFollowers(user?.pubkey, relays);
  useSeoMeta({ title: t('Insights · nostr.buzz') });

  return (
    <>
      <SocialHeader>
        <div className="flex h-14 items-center px-4 sm:px-6">
          <h1 className="font-display text-xl font-bold">{t('Insights')}</h1>
        </div>
        {user && (
          <div className="px-4 pb-3 sm:px-6">
            <ToggleGroup type="single" variant="outline" value={String(days)} aria-label={t('Period')} className="w-full sm:w-auto"
              onValueChange={(value) => value && setDays(Number(value) as InsightPeriod)}>
              {INSIGHT_PERIODS.map((period) => (
                <ToggleGroupItem key={period} value={String(period)} className="h-9 flex-1 px-4 sm:flex-none">
                  {tf('{count} days', { count: period })}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
          </div>
        )}
      </SocialHeader>

      {!user ? (
        <FeedEmpty>
          <p>{t('Log in to see how your posts are doing.')}</p>
          <div className="mt-4 flex justify-center"><LoginArea className="max-w-60" /></div>
        </FeedEmpty>
      ) : insights.data ? (
        <Report insights={insights.data} followers={(followers.data ?? []).filter((item) => item.event.created_at >= insights.data.since)} />
      ) : insights.isError ? (
        <FeedEmpty>
          <p>{t("Couldn't load insights.")}</p>
          <Button variant="outline" className="mt-4 rounded-full" onClick={() => void insights.refetch()}>{t('Try again')}</Button>
        </FeedEmpty>
      ) : <ReportSkeleton />}
    </>
  );
}

function ReportSkeleton() {
  return (
    <div role="group" aria-busy="true" aria-label={t('Loading insights')} className="space-y-6 px-4 py-5 sm:px-6 motion-reduce:[&_*]:animate-none">
      <div aria-hidden="true" className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        {[0, 1, 2, 3, 4, 5].map((index) => <Skeleton key={index} className="h-24 rounded-2xl" />)}
      </div>
      <Skeleton aria-hidden="true" className="h-60 rounded-2xl" />
      <Skeleton aria-hidden="true" className="h-72 rounded-2xl" />
    </div>
  );
}

function Report({ insights, followers }: { insights: Insights; followers: SocialNotification[] }) {
  const { totals } = insights;
  const zapsId = useId();
  const topId = useId();
  const followersId = useId();
  return (
    <div className="space-y-6 px-4 py-5 pb-10 sm:px-6">
      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        <Figure icon={Heart} label={t('Likes')} value={compactCount(totals.likes)} />
        <Figure icon={Repeat2} label={t('Reposts')} value={compactCount(totals.reposts)} />
        <Figure icon={MessageCircle} label={t('Replies')} value={compactCount(totals.replies)} />
        <Figure icon={Zap} label={t('Sats')} value={formatSats(totals.sats)} hint={tf('{count} zaps', { count: compactCount(totals.zaps) })} />
        <Figure icon={UserPlus} label={t('New followers')} value={compactCount(followers.length)} />
        <Figure icon={PenLine} label={t('Posts')} value={compactCount(insights.posts)} hint={tf('{count} replies', { count: compactCount(insights.replies) })} />
      </dl>

      <section aria-labelledby={zapsId} className="rounded-2xl border bg-card p-4 text-card-foreground sm:p-5">
        <div className="flex items-baseline justify-between gap-3">
          <h2 id={zapsId} className="font-semibold">{t('Zaps over time')}</h2>
          <p className="text-sm text-muted-foreground tabular-nums">{tf('{sats} sats', { sats: formatSats(totals.sats) })}</p>
        </div>
        {totals.zaps ? <ZapChart buckets={insights.buckets} bucketDays={insights.bucketDays} /> : (
          <p className="mt-4 rounded-xl border border-dashed py-10 text-center text-sm text-muted-foreground">{t('No zaps in this period.')}</p>
        )}
      </section>

      <section aria-labelledby={topId} className="rounded-2xl border bg-card text-card-foreground">
        <h2 id={topId} className="px-4 pt-4 font-semibold sm:px-5 sm:pt-5">{t('Top posts')}</h2>
        {insights.top.length ? (
          <ol className="mt-2 divide-y">
            {insights.top.map((item, index) => <TopPostLine key={item.event.id} item={item} rank={index + 1} />)}
          </ol>
        ) : (
          <p className="m-4 rounded-xl border border-dashed py-10 text-center text-sm text-muted-foreground sm:m-5">
            {t('Nothing on your posts from this period yet.')}
          </p>
        )}
      </section>

      {followers.length > 0 && (
        <section aria-labelledby={followersId} className="rounded-2xl border bg-card p-4 text-card-foreground sm:p-5">
          <h2 id={followersId} className="font-semibold">{t('New followers')}</h2>
          <ul className="mt-3 flex flex-wrap gap-2">
            {followers.slice(0, 30).map((item) => (
              <li key={item.actor}>
                <Link to={'/' + nip19.npubEncode(item.actor)} className="block rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2">
                  <UserAvatar pubkey={item.actor} className="size-10" />
                  <AuthorName pubkey={item.actor} className="sr-only" />
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      <p className="text-center text-sm text-muted-foreground">{t('From public activity on your relays. New followers are counted on this device.')}</p>
    </div>
  );
}

function Figure({ icon: Icon, label, value, hint }: { icon: LucideIcon; label: string; value: string; hint?: string }) {
  return (
    <div className="rounded-2xl border bg-card p-4 text-card-foreground">
      <dt className="flex items-center gap-2 text-sm text-muted-foreground"><Icon aria-hidden="true" className="size-4" />{label}</dt>
      <dd className="mt-2 text-2xl font-semibold tabular-nums">{value}</dd>
      {hint && <dd className="text-sm text-muted-foreground tabular-nums">{hint}</dd>}
    </div>
  );
}

/** What the post says, as one short line of plain text. */
function snippet(item: TopPost) {
  if (contentWarning(item.event)) return t('Sensitive post');
  const text = item.event.content.replace(/(?:https?:\/\/|nostr:)\S+/gi, ' ').replace(/\s+/g, ' ').trim();
  return text ? text.slice(0, 280) : t('Photo or link');
}

function TopPostLine({ item, rank }: { item: TopPost; rank: number }) {
  const { stats } = item;
  return (
    <li>
      <Link to={postRoute(item.event)} className="flex gap-3 px-4 py-3 outline-none hover:bg-muted/50 focus-visible:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset sm:px-5">
        <span aria-hidden="true" className="w-5 shrink-0 font-semibold text-muted-foreground tabular-nums">{rank}</span>
        <span className="min-w-0 flex-1">
          <span dir="auto" className="line-clamp-2 wrap-anywhere">{snippet(item)}</span>
          <span className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-muted-foreground tabular-nums">
            <Count icon={Heart} value={stats.likes} label={t('Likes')} />
            <Count icon={Repeat2} value={stats.reposts} label={t('Reposts')} />
            <Count icon={MessageCircle} value={stats.replies} label={t('Replies')} />
            {stats.sats > 0 && <Count icon={Zap} value={stats.sats} label={t('Sats')} sats />}
            <span>{dayOf(item.event.created_at)}</span>
          </span>
        </span>
      </Link>
    </li>
  );
}

function Count({ icon: Icon, value, label, sats = false }: { icon: LucideIcon; value: number; label: string; sats?: boolean }) {
  return (
    <span className="inline-flex items-center gap-1">
      <Icon aria-hidden="true" className="size-4" />{sats ? formatSats(value) : compactCount(value)}<span className="sr-only">{label}</span>
    </span>
  );
}

/** A clean number at or above `value` for the top of the scale: 1, 2, 2.5 or 5 times a power of ten. */
function scaleTop(value: number) {
  const power = 10 ** Math.floor(Math.log10(Math.max(1, value)));
  return ([1, 2, 2.5, 5, 10].find((step) => step * power >= value) ?? 10) * power;
}

/** Sats zapped per day (or week): one bar each, with the numbers on hover and in a table for screen readers. */
function ZapChart({ buckets, bucketDays }: { buckets: InsightBucket[]; bucketDays: number }) {
  const [active, setActive] = useState<number>();
  const top = scaleTop(Math.max(...buckets.map((bucket) => bucket.sats)));
  const label = (bucket: InsightBucket) => (bucketDays === 1 ? dayOf(bucket.start) : tf('Week of {date}', { date: dayOf(bucket.start) }));
  const shown = active === undefined ? undefined : buckets[active];

  return (
    <figure className="mt-5">
      <div className="relative h-40" onPointerLeave={() => setActive(undefined)}>
        {/* A hairline at the top of the scale, with its value, and the baseline below. */}
        <div aria-hidden="true" className="absolute inset-x-0 top-0 border-t" />
        <span aria-hidden="true" className="absolute -top-2.5 start-0 bg-card pe-1.5 text-xs text-muted-foreground tabular-nums">{formatSats(top)}</span>
        <div aria-hidden="true" className="absolute inset-0 flex items-end gap-0.5 border-b">
          {buckets.map((bucket, index) => (
            <div key={bucket.start} className="flex h-full flex-1 items-end justify-center"
              onPointerEnter={() => setActive(index)} onPointerDown={() => setActive(index)}>
              {bucket.sats > 0 && (
                <div className={cn('w-full max-w-6 rounded-t-[4px] motion-safe:transition-colors',
                  active === index ? 'bg-amber-800 dark:bg-amber-300' : 'bg-amber-600 dark:bg-amber-400')}
                  style={{ height: `${Math.max(2, (bucket.sats / top) * 100)}%` }} />
              )}
            </div>
          ))}
        </div>
        {shown && active !== undefined && (
          <div aria-hidden="true" className="pointer-events-none absolute top-2 z-[1] -translate-x-1/2 rounded-lg border bg-popover px-3 py-2 text-sm whitespace-nowrap text-popover-foreground shadow-md rtl:translate-x-1/2"
            style={{ insetInlineStart: `clamp(4.5rem, ${((active + 0.5) / buckets.length) * 100}%, calc(100% - 4.5rem))` }}>
            <p className="font-medium">{label(shown)}</p>
            <p className="text-muted-foreground tabular-nums">
              {tf('{sats} sats', { sats: formatSats(shown.sats) })} · {tf('{count} zaps', { count: compactCount(shown.zaps) })}
            </p>
          </div>
        )}
      </div>
      <div aria-hidden="true" className="mt-2 flex justify-between text-xs text-muted-foreground">
        <span>{dayOf(buckets[0].start)}</span>
        <span>{dayOf(buckets[buckets.length - 1].start)}</span>
      </div>
      <table className="sr-only">
        <caption>{t('Zaps over time')}</caption>
        <thead><tr><th scope="col">{t('Date')}</th><th scope="col">{t('Sats')}</th><th scope="col">{t('Zaps')}</th></tr></thead>
        <tbody>
          {buckets.map((bucket) => (
            <tr key={bucket.start}><th scope="row">{label(bucket)}</th><td>{bucket.sats}</td><td>{bucket.zaps}</td></tr>
          ))}
        </tbody>
      </table>
    </figure>
  );
}
