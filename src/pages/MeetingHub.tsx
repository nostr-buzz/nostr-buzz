import { ScrollArea } from '@/components/ui/scroll-area';
import { ArrowRight, CalendarClock, ChevronDown, Eye, EyeOff, Link2, MessageSquare, MonitorUp, PenLine, ShieldCheck, Video } from 'lucide-react';
import { useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { useSeoMeta } from '@unhead/react';

import meetingCamera from '@/assets/meeting-camera.webp';
import { LoginArea } from '@/components/auth/LoginArea';
import { CalendarReminder, HostSchedules, RepeatChoice } from '@/components/meeting/MeetingSchedule';
import { SectionHeader } from '@/components/SectionHeader';
import { Button } from '@/components/ui/button';
import { Combobox } from '@/components/ui/combobox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { createMeeting, meetingError, meetingPath, roomFromInvite, roomSlug, validSlug } from '@/lib/meetings/api';
import { formatStart, localStartChoices, type ReminderMinutes } from '@/lib/meetings/calendar';
import { createLocalPlan, planPath, readPlanInvite } from '@/lib/meetings/localSchedule';
import type { Repeat } from '@/lib/meetings/repeat';

import { direction, locale, t, tf } from '@/lib/i18n';
const FEATURES = [
  { icon: MonitorUp, label: t('Screen sharing') },
  { icon: MessageSquare, label: t('Chat') },
  { icon: PenLine, label: t('Whiteboard') },
  { icon: ShieldCheck, label: t('Waiting room') },
];

const modeTab = 'h-full min-w-0 gap-2 rounded-xl px-2 text-sm font-semibold data-[state=active]:bg-card data-[state=active]:text-foreground dark:data-[state=active]:border-white/10 dark:data-[state=active]:bg-neutral-700 sm:text-base';

/** The meeting lobby, shared by hosts and guests. */
export default function MeetingHub() {
  const { user } = useCurrentUser();
  const [mode, setMode] = useState(user ? 'create' : 'join');
  useSeoMeta({ title: t('Meeting · nostr.buzz') });

  return (
    <div className="min-h-dvh bg-background text-foreground">
      <SectionHeader section="meeting" />
      <main className="safe-sides">
        <div className="mx-auto grid w-full max-w-2xl gap-5 px-4 pb-8 sm:gap-6 sm:px-6 sm:pb-12">
          <header className="grid justify-items-center gap-2 pt-5 text-center sm:pt-8">
            <img alt="" width={360} height={270} src={meetingCamera}
              className="mb-1 h-[4.5rem] w-28 object-contain sm:h-[5.25rem] sm:w-32" />
            <h2 className="font-display text-4xl leading-tight font-bold tracking-tight text-balance sm:text-5xl">{t('Video meetings')}</h2>
            <p className="max-w-md text-base leading-relaxed text-pretty text-muted-foreground sm:text-lg">{t('Guests can join with just a link.')}</p>
          </header>

          <div className="overflow-hidden rounded-3xl border border-border bg-card shadow-sm dark:border-white/10">
            <Tabs value={mode} onValueChange={setMode} dir={direction()} className="gap-0 p-4 sm:p-6">
              <TabsList aria-label={t('Video meetings')} className="grid w-full grid-cols-2 gap-1 rounded-2xl bg-muted p-1 group-data-[orientation=horizontal]/tabs:h-14 dark:bg-black/45">
                <TabsTrigger value="create" className={modeTab}><Video aria-hidden="true" />{t('New meeting')}</TabsTrigger>
                <TabsTrigger value="join" className={modeTab}><Link2 aria-hidden="true" />{t('Join a meeting')}</TabsTrigger>
              </TabsList>
              <TabsContent value="create" forceMount hidden={mode !== 'create'} inert={mode !== 'create'} className="mt-5 min-w-0 sm:mt-6">
                {user ? <CreateRoom key={user.pubkey} user={user} active={mode === 'create'} /> : (
                  <div className="grid justify-items-center gap-4 py-4 text-center">
                    <p className="text-base text-muted-foreground">{t('Sign in to host a meeting.')}</p>
                    <LoginArea className="max-w-48" />
                  </div>
                )}
              </TabsContent>
              <TabsContent value="join" forceMount hidden={mode !== 'join'} inert={mode !== 'join'} className="mt-5 min-w-0 sm:mt-6"><FindRoom /></TabsContent>
            </Tabs>
            <ScrollArea asChild axis="x">
              <ul aria-label={t('Meeting tools')} className="flex items-center justify-between gap-1 border-t bg-muted/35 px-2 py-4 min-[360px]:gap-2 min-[360px]:px-3 sm:px-6 dark:bg-black/15">
                {FEATURES.map(({ icon: Icon, label }) => (
                  <li key={label} className="flex shrink-0 items-center gap-1.5 text-xs leading-snug font-medium whitespace-nowrap text-muted-foreground">
                    <Icon aria-hidden="true" className="hidden size-4 shrink-0 text-amber-700 min-[440px]:block dark:text-amber-400" />{label}
                  </li>
                ))}
              </ul>
            </ScrollArea>
          </div>
          {user && <HostSchedules key={user.pubkey} owner={user.pubkey} />}
        </div>
      </main>
    </div>
  );
}

function CreateRoom({ user, active }: { user: NonNullable<ReturnType<typeof useCurrentUser>['user']>; active: boolean }) {
  const navigate = useNavigate();
  const [title, setTitle] = useState('');
  const [customSlug, setCustomSlug] = useState<string>();
  const [password, setPassword] = useState('');
  const [waitingRoom, setWaitingRoom] = useState(false);
  const [scheduled, setScheduled] = useState(false);
  const [requirePassword, setRequirePassword] = useState(false);
  const [wallTime, setWallTime] = useState('');
  const [laterStart, setLaterStart] = useState(false);
  const [reminderMinutes, setReminder] = useState<ReminderMinutes>(15);
  const [repeat, setRepeat] = useState<Repeat | null>(null);
  const starts = localStartChoices(wallTime);
  const startsAt = (laterStart && starts[1]) || starts[0];
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<{ message: string; field?: string }>();
  const options = useRef<HTMLDetailsElement>(null);
  const [busy, setBusy] = useState(false);
  const pending = useRef<AbortController | null>(null);
  useLayoutEffect(() => {
    if (!active) return;
    return () => {
      if (!pending.current) return;
      pending.current.abort();
      pending.current = null;
      setBusy(false);
    };
  }, [active]);
  const slug = customSlug ?? roomSlug(title);
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!active || pending.current) return;
    const invalid = (field: string, message: string) => {
      setError({ field, message });
      const input = event.currentTarget.elements.namedItem(field);
      if (input instanceof HTMLInputElement) input.focus();
    };
    if (!title.trim()) {
      invalid('meeting-title', t('Enter a room name.'));
      return;
    }
    if (scheduled) {
      if (!startsAt || startsAt <= Date.now() / 1000) {
        invalid('meeting-start', t('Choose a valid future start time.'));
        return;
      }
      try {
        const plan = createLocalPlan({
          owner: user.pubkey, title: title.trim(), waitingRoom, locked: requirePassword,
          schedule: {
            startsAt, reminderMinutes,
            ...(repeat && { repeat: { every: repeat, zone: Intl.DateTimeFormat().resolvedOptions().timeZone } }),
          },
        });
        void navigate(planPath(plan));
      } catch (reason) {
        setError({ message: reason instanceof Error ? reason.message : t('This device could not save the meeting.') });
      }
      return;
    }
    if (!validSlug(slug)) {
      if (options.current) options.current.open = true;
      invalid('meeting-slug', t('Use up to 60 letters, numbers or hyphens for the room link.'));
      return;
    }
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    setError(undefined);
    try {
      const info = await createMeeting(slug, title.trim(), password, user, controller.signal, waitingRoom);
      if (!controller.signal.aborted) void navigate(meetingPath(info.slug));
    } catch (reason) {
      if (!controller.signal.aborted) setError({ message: meetingError(reason) });
    } finally {
      if (pending.current === controller) {
        pending.current = null;
        setBusy(false);
      }
    }
  };
  return (
    <form noValidate onSubmit={submit} onChange={() => error && setError(undefined)} className="space-y-4">
      <div className="space-y-2">
        <Label htmlFor="meeting-title">{t('Room name')}</Label>
        <Input id="meeting-title" required maxLength={80} dir="auto" enterKeyHint="go" className="h-12 rounded-xl px-4 text-base md:text-base"
          value={title} disabled={busy} onChange={e => setTitle(e.target.value)} placeholder={t('Design review')}
          aria-invalid={error?.field === 'meeting-title'} aria-describedby={error?.field === 'meeting-title' ? 'meeting-create-error' : undefined} />
      </div>

      <div className="divide-y overflow-hidden rounded-2xl border bg-muted/30">
        <div>
          <div className="flex min-h-14 items-center gap-3 px-4">
            <CalendarClock aria-hidden="true" className="size-5 shrink-0 text-muted-foreground" />
            <Label htmlFor="meeting-later" className="min-h-14 flex-1 cursor-pointer">{t('Schedule for later')}</Label>
            <Switch id="meeting-later" checked={scheduled} disabled={busy} onCheckedChange={value => { setScheduled(value); setError(undefined); }} />
          </div>
          {scheduled && <div className="grid min-w-0 gap-4 px-4 pt-1 pb-4">
            <div className="min-w-0 space-y-2">
              <Label htmlFor="meeting-start">{t('Start time')}</Label>
              <Input id="meeting-start" required type="datetime-local" className="h-12 w-full min-w-0 rounded-xl bg-background" disabled={busy}
                aria-invalid={error?.field === 'meeting-start'}
                aria-describedby={error?.field === 'meeting-start' ? 'meeting-timezone meeting-create-error' : 'meeting-timezone'} value={wallTime}
                onChange={e => { setWallTime(e.target.value); setLaterStart(false); }} />
              <p id="meeting-timezone" className="text-sm text-muted-foreground">
                {tf('Your time zone is {zone}.', { zone: Intl.DateTimeFormat().resolvedOptions().timeZone })}
              </p>
            </div>
            {starts.length > 1 && <div className="space-y-2">
              <Label htmlFor="meeting-offset">{t('Choose which occurrence')}</Label>
              <Combobox id="meeting-offset" value={String(startsAt)} disabled={busy} size="lg"
                options={starts.map(start => ({ value: String(start), label: formatStart(start, locale()) }))}
                onValueChange={value => { setLaterStart(Number(value) === starts[1]); setError(undefined); }} />
            </div>}
            {/* Lists don't send the form a change event, so they clear its error themselves. */}
            <RepeatChoice value={repeat} onChange={value => { setRepeat(value); setError(undefined); }} disabled={busy} />
            <CalendarReminder value={reminderMinutes} onChange={value => { setReminder(value); setError(undefined); }} disabled={busy} />
          </div>}
        </div>

        <details ref={options} className="group/options">
          <summary className="flex min-h-14 cursor-pointer list-none items-center gap-3 px-4 text-sm font-medium focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring [&::-webkit-details-marker]:hidden">
            <ShieldCheck aria-hidden="true" className="size-5 shrink-0 text-muted-foreground" />
            <span className="flex-1">{t('Room options')}</span>
            <ChevronDown aria-hidden="true" className="size-4 text-muted-foreground group-open/options:rotate-180 motion-safe:transition-transform" />
          </summary>
          <div className="grid min-w-0 gap-4 px-4 pt-1 pb-4">
            {!scheduled && <div className="space-y-2">
              <Label htmlFor="meeting-slug">{t('Room link')}</Label>
              <div dir="ltr" className="flex h-12 min-w-0 items-center rounded-xl border border-input bg-background ps-3 focus-within:ring-2 focus-within:ring-ring">
                <span className="max-w-[55%] truncate text-sm text-muted-foreground">{location.host}/meeting/</span>
                <input id="meeting-slug" className="h-full min-w-0 flex-1 bg-transparent pe-3 text-base outline-none" value={slug}
                  disabled={busy} maxLength={120} autoCapitalize="none" autoComplete="off" spellCheck={false}
                  aria-invalid={error?.field === 'meeting-slug'} aria-describedby={error?.field === 'meeting-slug' ? 'meeting-create-error' : undefined}
                  onChange={e => setCustomSlug(e.target.value)} />
              </div>
            </div>}
            {scheduled ? <div className="flex items-center justify-between gap-4">
              <div>
                <Label htmlFor="meeting-require-password">{t('Require password')}</Label>
                <p id="meeting-password-hint" className="mt-1 text-sm text-muted-foreground">{t('Choose the password when you start the meeting.')}</p>
              </div>
              <Switch id="meeting-require-password" aria-describedby="meeting-password-hint" checked={requirePassword} onCheckedChange={setRequirePassword} disabled={busy} />
            </div> : <div className="space-y-2">
              <Label htmlFor="meeting-password">{t('Password')} <span className="font-normal text-muted-foreground">{t('(optional)')}</span></Label>
              <div className="relative">
                <Input id="meeting-password" type={showPassword ? 'text' : 'password'} autoComplete="new-password" value={password}
                  disabled={busy} maxLength={128} onChange={e => setPassword(e.target.value)} className="h-12 rounded-xl bg-background pe-12" />
                <button type="button" disabled={busy} aria-label={showPassword ? t('Hide password') : t('Show password')} aria-pressed={showPassword}
                  onClick={() => setShowPassword(!showPassword)}
                  className="absolute inset-y-0 end-0 grid w-12 place-items-center rounded-xl text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring">
                  {showPassword ? <EyeOff aria-hidden="true" className="size-4" /> : <Eye aria-hidden="true" className="size-4" />}
                </button>
              </div>
            </div>}
            <div className="flex items-center justify-between gap-4 border-t pt-4">
              <div>
                <Label htmlFor="waiting-room">{t('Waiting room')}</Label>
                <p id="waiting-description" className="mt-1 text-sm text-muted-foreground">{t('You let each person in.')}</p>
              </div>
              <Switch id="waiting-room" aria-describedby="waiting-description" checked={waitingRoom} onCheckedChange={setWaitingRoom} disabled={busy} />
            </div>
          </div>
        </details>
      </div>

      {error && <p id="meeting-create-error" role="alert" className="text-sm font-medium text-destructive">{error.message}</p>}
      <Button type="submit" disabled={busy} className="h-12 w-full rounded-xl text-base font-semibold">
        {scheduled ? <CalendarClock aria-hidden="true" /> : <Video aria-hidden="true" />}
        {busy ? t('Creating room…') : scheduled ? t('Schedule meeting') : t('Create meeting')}
      </Button>
    </form>
  );
}

function pathFromInvite(input: string): string | undefined {
  let source = input.trim();
  let hash = '';
  if (source.includes('#')) {
    try {
      const url = new URL(source.startsWith('nostr.buzz/') ? 'https://' + source : source, location.origin);
      hash = url.hash;
      url.hash = '';
      source = url.href;
    } catch {
      return;
    }
  }
  const slug = roomFromInvite(source);
  if (!slug) return;
  if (hash && /^p-[0-9a-f]{32}$/.test(slug)) {
    return readPlanInvite(slug, hash) ? meetingPath(slug) + hash : undefined;
  }
  return meetingPath(slug);
}

function FindRoom() {
  const navigate = useNavigate();
  const [input, setInput] = useState('');
  const [error, setError] = useState('');
  const invite = useRef<HTMLInputElement>(null);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const path = pathFromInvite(input);
    if (path) void navigate(path);
    else {
      setError(t('Enter a nostr.buzz meeting link or room name.'));
      invite.current?.focus();
    }
  };
  return (
    <form noValidate onSubmit={submit} className="space-y-4">
      <div className="space-y-2">
        <Label htmlFor="meeting-invite">{t('Link or room name')}</Label>
        <div className="flex min-w-0 items-center gap-3 rounded-xl border border-input bg-transparent px-4 shadow-xs focus-within:ring-2 focus-within:ring-ring has-[input[aria-invalid=true]]:border-destructive dark:bg-input/30">
          <Link2 aria-hidden="true" className="size-5 shrink-0 text-muted-foreground" />
          <input id="meeting-invite" ref={invite} required value={input} onChange={e => { setInput(e.target.value); setError(''); }}
            placeholder="nostr.buzz/meeting/…" dir="auto" enterKeyHint="go" autoCapitalize="none" autoComplete="off" spellCheck={false}
            aria-invalid={Boolean(error)} aria-describedby={error ? 'meeting-join-error' : undefined}
            className="h-12 min-w-0 flex-1 bg-transparent text-base outline-none placeholder:text-muted-foreground" />
        </div>
      </div>
      {error && <p id="meeting-join-error" role="alert" className="text-sm font-medium text-destructive">{error}</p>}
      <Button type="submit" className="h-12 w-full rounded-xl text-base font-semibold">
        {t('Join a meeting')} <ArrowRight aria-hidden="true" />
      </Button>
    </form>
  );
}
