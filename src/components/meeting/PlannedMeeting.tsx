import { ArrowLeft, Video } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Link } from 'react-router-dom';

import { PageHeader } from '@/components/PageHeader';
import { MeetingCalendar } from '@/components/meeting/MeetingSchedule';
import { MeetingInvitation } from '@/components/meeting/MeetingInvitation';
import { MeetingTitle } from '@/components/meeting/MeetingTitle';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { t } from '@/lib/i18n';
import { createMeeting, getMeeting, meetingError, MeetingServiceError, verifyPlannedRoom,
  type MeetingAuthor, type MeetingInfo } from '@/lib/meetings/api';
import { getLocalPlan, planPath, readPlanInvite, type LocalMeetingPlan } from '@/lib/meetings/localSchedule';

export interface ActivatedPlan {
  plan: LocalMeetingPlan;
  link: string;
  room: MeetingInfo;
}

export function PlannedMeeting({ slug, hash, user, renderLobby }: {
  slug: string; hash: string; user?: MeetingAuthor; renderLobby: (session?: ActivatedPlan) => ReactNode;
}) {
  const [plan] = useState(() => hash ? readPlanInvite(slug, hash) : user && getLocalPlan(user.pubkey, slug));
  const [room, setRoom] = useState<MeetingInfo>();
  const [needsPassword, setNeedsPassword] = useState(false);
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const pending = useRef<AbortController | null>(null);
  const host = !!user && user.pubkey === plan?.owner;
  const link = plan ? new URL(planPath(plan), location.origin).href : '';

  useEffect(() => {
    const hide = () => {
      pending.current?.abort();
      setPassword('');
      setBusy(false);
    };
    window.addEventListener('pagehide', hide);
    return () => { window.removeEventListener('pagehide', hide); pending.current?.abort(); };
  }, []);

  async function activate(event: FormEvent) {
    event.preventDefault();
    if (!plan || pending.current) return;
    const controller = new AbortController();
    const { signal } = controller;
    pending.current = controller;
    setBusy(true);
    setError('');
    try {
      let live: MeetingInfo;
      try {
        live = await getMeeting(slug, signal);
      } catch (reason) {
        if (!(reason instanceof MeetingServiceError && reason.status === 404 && reason.code === 'not_found')) throw reason;
        signal.throwIfAborted();
        if (!host || !user) throw new Error(t('The host hasn’t started this meeting yet.'), { cause: reason });
        if (plan.locked && !password) {
          setNeedsPassword(true);
          return;
        }
        try {
          live = await createMeeting(slug, plan.title, plan.locked ? password : '', user, signal, plan.waitingRoom);
        } catch (cause) {
          // Two host tabs can both observe a missing room. Verify the winning reservation.
          if (!(cause instanceof MeetingServiceError && cause.status === 409 && cause.code === 'slug_taken')) throw cause;
          live = await getMeeting(slug, signal);
        }
      }
      signal.throwIfAborted();
      setRoom(verifyPlannedRoom(live, plan));
      setPassword('');
    } catch (reason) {
      if (!signal.aborted) setError(meetingError(reason));
    } finally {
      if (pending.current === controller) pending.current = null;
      if (!signal.aborted) setBusy(false);
    }
  }

  if (room && plan) return renderLobby({ room, plan, link });
  // A plain slug in this range may be an ordinary room created by an older client.
  if (!plan && !hash) return renderLobby();
  return <main className="safe-sides min-h-dvh bg-muted/30 text-foreground">
    <MeetingTitle title={plan?.title ?? t('Meeting unavailable')} />
    <div className="mx-auto max-w-xl space-y-4 px-4 pt-4 md:pt-[max(1rem,env(safe-area-inset-top))] pb-[max(2rem,var(--safe-bottom))]">
      <PageHeader className="max-md:px-4 max-md:pt-[max(0.5rem,var(--safe-top))] max-md:pb-2">
        <Button asChild variant="ghost" className="rounded-full"><Link to="/meeting"><ArrowLeft />{t('Meeting')}</Link></Button>
      </PageHeader>
      <section className="space-y-5 rounded-2xl border bg-card p-5 shadow-sm sm:p-6">
        <h1 dir="auto" className="font-display text-3xl font-bold wrap-anywhere">{plan?.title ?? t('Meeting unavailable')}</h1>
        {plan ? <>
          <MeetingCalendar title={plan.title} slug={slug} schedule={plan.schedule} link={link} />
          <form className="space-y-3" onSubmit={activate}>
            {needsPassword && host && <div className="space-y-2">
              <Label htmlFor="planned-password">{t('Choose a room password')}</Label>
              <Input id="planned-password" type="password" autoComplete="new-password" required maxLength={128}
                className="h-11" value={password} disabled={busy} onChange={e => setPassword(e.target.value)} />
            </div>}
            {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
            <Button type="submit" className="h-12 w-full rounded-full text-base" disabled={busy || (needsPassword && !password)}>
              <Video />{busy ? t('Opening meeting') : host ? t('Start meeting') : t('Join meeting')}
            </Button>
          </form>
          <MeetingInvitation link={link} canSend={!!user} shareToSocial={!!user} />
        </> : <p role="alert" className="text-muted-foreground">{t('This room link is invalid.')}</p>}
      </section>
    </div>
  </main>;
}
