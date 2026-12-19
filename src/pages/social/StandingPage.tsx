import { useSeoMeta } from '@unhead/react';
import { ArrowLeft } from 'lucide-react';
import { nip19 } from 'nostr-tools';
import type { ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router-dom';

import { LoginArea } from '@/components/auth/LoginArea';
import { RelativeTime } from '@/components/RelativeTime';
import { LoadingRows } from '@/components/loading/ContentSkeletons';
import { ProfileSearchLink } from '@/components/social/Discovery';
import { FeedEmpty, RetryButton } from '@/components/social/FeedList';
import { SocialHeader } from '@/components/social/SocialLayout';
import { TrustBadge } from '@/components/social/TrustBadge';
import { Button } from '@/components/ui/button';
import { useBack } from '@/hooks/useBack';
import { useContactProfiles } from '@/hooks/useContactProfiles';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useMutedBy, useMyReports, useReportsAboutMe, useWithdrawReport } from '@/hooks/useReports';
import { useToast } from '@/hooks/useToast';
import { useTrustScore } from '@/hooks/useTrustScore';
import { locale, t, tf } from '@/lib/i18n';
import { REASON_LABEL, type Report } from '@/lib/social/reports';

const VIEWS = ['reported', 'muted', 'sent'] as const;
type View = (typeof VIEWS)[number];
const VIEW_LABEL: Record<View, string> = { reported: 'Reported by', muted: 'Muted by', sent: 'Your reports' };

/** One report: who (or about whom), why, when, the note, and the post when it names one. */
function ReportRow({ report, person, action }: { report: Report; person: string; action?: ReactNode }) {
  const profiles = useContactProfiles([person]);
  const profile = profiles.data?.find(item => item.pubkey === person) ?? { pubkey: person };
  return (
    <li className="px-4 py-3 sm:px-6">
      <div className="flex items-center gap-3">
        <ProfileSearchLink {...profile} />
        <TrustBadge pubkey={person} />
      </div>
      <p className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
        <span className="rounded-full bg-destructive/10 px-2.5 py-0.5 font-medium text-destructive">{t(REASON_LABEL[report.reason])}</span>
        <RelativeTime seconds={report.at} className="text-muted-foreground" />
        {report.eventId && (
          <Link to={`/${nip19.neventEncode({ id: report.eventId })}`} className="font-medium text-amber-700 underline-offset-2 hover:underline dark:text-amber-400">{t('See the post')}</Link>
        )}
      </p>
      {report.text && <p dir="auto" className="mt-1.5 text-[15px] whitespace-pre-wrap wrap-anywhere">{report.text}</p>}
      {action}
    </li>
  );
}

function ReportedBy() {
  const query = useReportsAboutMe();
  if (query.reports.length) {
    return <ul className="divide-y">{query.reports.map(report => <ReportRow key={report.id} report={report} person={report.reporter} />)}</ul>;
  }
  if (query.isLoading) return <LoadingRows round label={t('Loading')} />;
  return <FeedEmpty><p>{t('No public reports about you.')}</p><RetryButton onRetry={() => query.refetch()} /></FeedEmpty>;
}

function MutedBy() {
  const query = useMutedBy();
  const profiles = useContactProfiles(query.data);
  const note = <p className="border-b px-4 py-3 text-sm text-muted-foreground sm:px-6">{t('Only public mutes can be seen. Private ones stay hidden.')}</p>;
  if (query.data?.length) {
    const known = new Map(profiles.data?.map(profile => [profile.pubkey, profile]));
    return <>
      {note}
      <ul className="divide-y">{query.data.map(pubkey => (
        <li key={pubkey} className="flex items-center gap-3 px-4 py-3 sm:px-6">
          <ProfileSearchLink {...(known.get(pubkey) ?? { pubkey })} />
          <TrustBadge pubkey={pubkey} />
        </li>
      ))}</ul>
    </>;
  }
  if (query.isLoading) return <LoadingRows round label={t('Loading')} />;
  return <>{note}<FeedEmpty><p>{t('No one muted you in public.')}</p><RetryButton onRetry={() => query.refetch()} /></FeedEmpty></>;
}

function Sent() {
  const query = useMyReports();
  const withdraw = useWithdrawReport();
  const { toast } = useToast();
  if (query.reports.length) {
    return <ul className="divide-y">{query.reports.map(report => (
      <ReportRow key={report.id} report={report} person={report.subject} action={
        <Button variant="outline" size="sm" className="mt-3 rounded-full pointer-coarse:h-11" disabled={withdraw.isPending}
          onClick={() => withdraw.mutate(report, {
            onSuccess: () => toast({ title: t('Report withdrawn') }),
            onError: error => toast({ title: t('Could not withdraw'), description: error instanceof Error ? error.message : undefined, variant: 'destructive' }),
          })}>
          {t('Withdraw')}
        </Button>
      } />
    ))}</ul>;
  }
  if (query.isLoading) return <LoadingRows round label={t('Loading')} />;
  return <FeedEmpty>{t('You have not reported anyone.')}</FeedEmpty>;
}

/** What the trust provider says about the account, beside what the relays actually show. */
function Summary({ pubkey }: { pubkey: string }) {
  const { score } = useTrustScore(pubkey);
  const reports = useReportsAboutMe().reports;
  const muted = useMutedBy().data;
  const number = (value: number | undefined) => value === undefined ? '·' : value.toLocaleString(locale());
  const cells: [string, string][] = [
    [t('Trust score'), score ? tf('{n} / 100', { n: score.rank.toLocaleString(locale()) }) : '·'],
    [t('Reported by'), number(new Set(reports.map(report => report.reporter)).size)],
    [t('Muted by'), number(muted?.length)],
  ];
  return (
    <dl className="grid grid-cols-3 gap-2 border-b px-4 py-4 sm:px-6">
      {cells.map(([label, value]) => (
        <div key={label} className="rounded-2xl border bg-card px-3 py-2.5 text-center">
          <dd className="font-display text-xl font-extrabold tabular-nums">{value}</dd>
          <dt className="mt-0.5 text-xs text-muted-foreground">{label}</dt>
        </div>
      ))}
    </dl>
  );
}

/** Who reported or muted the account in public, and the reports it sent itself. */
export function StandingPage() {
  useSeoMeta({ title: t('Reports and mutes · nostr.buzz') });
  const { user } = useCurrentUser();
  const back = useBack('/settings');
  const [params] = useSearchParams();
  const chosen = params.get('view');
  const view: View = VIEWS.find(item => item === chosen) ?? 'reported';
  return (
    <>
      <SocialHeader>
        <div className="flex h-14 items-center gap-2 px-2">
          <Button variant="ghost" size="icon" className="shrink-0 rounded-full pointer-coarse:size-11" aria-label={t('Back')} onClick={back}>
            <ArrowLeft className="size-5 rtl:rotate-180" />
          </Button>
          <h1 className="min-w-0 truncate font-display text-xl font-bold">{t('Reports and mutes')}</h1>
        </div>
        {user && (
          <nav aria-label={t('Reports and mutes')} className="page-tabs px-4 pb-2 sm:px-6">
            {VIEWS.map(item => (
              <Link key={item} to={{ search: item === 'reported' ? '' : `?view=${item}` }} replace aria-current={item === view ? 'page' : undefined}>{t(VIEW_LABEL[item])}</Link>
            ))}
          </nav>
        )}
      </SocialHeader>
      {!user ? (
        <FeedEmpty><p className="mb-3">{t('Join to see who reported or muted you.')}</p><LoginArea /></FeedEmpty>
      ) : (
        <section key={user.pubkey + view} aria-label={t(VIEW_LABEL[view])}>
          <Summary pubkey={user.pubkey} />
          {view === 'reported' ? <ReportedBy /> : view === 'muted' ? <MutedBy /> : <Sent />}
        </section>
      )}
    </>
  );
}
