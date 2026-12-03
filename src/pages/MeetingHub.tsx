import { ArrowRight, Eye, EyeOff, Link2, MessageSquare, MonitorUp, PenLine, ShieldCheck, Video } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { useSeoMeta } from '@unhead/react';

import { LoginArea } from '@/components/auth/LoginArea';
import { SectionHeader } from '@/components/SectionHeader';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { createMeeting, meetingError, meetingPath, roomFromInvite, roomSlug, validSlug } from '@/lib/meetings/api';

const FEATURES = [
  { icon: MonitorUp, label: 'Screen sharing' },
  { icon: MessageSquare, label: 'Chat' },
  { icon: PenLine, label: 'Whiteboard' },
  { icon: ShieldCheck, label: 'Waiting room' },
];

/** Start a meeting or open one from a link. */
export default function MeetingHub() {
  const { user } = useCurrentUser();
  useSeoMeta({ title: 'Meeting · nostr.buzz' });
  return (
    <div className="min-h-dvh bg-muted/30 text-foreground">
      <SectionHeader section="meeting" />
      <main className="safe-sides">
        {/* The side padding is on this inner element: .safe-sides sets its own (for the notch) and would replace it. */}
        <div className="mx-auto max-w-xl px-4 pt-6 pb-[max(2rem,var(--safe-bottom))] sm:px-6 sm:pt-10">
        <header className="mb-6 sm:mb-8">
          <div className="flex items-center gap-4">
            <span className="grid size-14 shrink-0 place-items-center rounded-2xl bg-primary text-primary-foreground shadow-sm"><Video aria-hidden="true" className="size-7" /></span>
            <div className="min-w-0">
              <h2 className="font-display text-3xl leading-tight font-bold">Video meetings</h2>
              <p className="mt-1 text-muted-foreground">Meet by link. Guests join without an account.</p>
            </div>
          </div>
          <ul className="mt-5 flex flex-wrap gap-2" aria-label="Included">
            {FEATURES.map(({ icon: Icon, label }) => (
              <li key={label} className="flex items-center gap-1.5 rounded-full border bg-card px-3 py-1.5 text-sm text-muted-foreground">
                <Icon aria-hidden="true" className="size-4 text-amber-600 dark:text-amber-400" />{label}
              </li>
            ))}
          </ul>
        </header>

        {/* Two tabs, as before: one thing to do at a time. */}
        <Tabs defaultValue={user ? 'create' : 'join'}>
          {/* The list is sized by its tabs (44px, a full touch target) plus even padding, so a tab never stands taller than the bar around it. */}
          <TabsList className="grid w-full grid-cols-2 gap-1 rounded-full p-1.5 group-data-[orientation=horizontal]/tabs:h-auto">
            <TabsTrigger value="create" className="h-11 rounded-full text-base data-[state=active]:shadow-sm"><Video aria-hidden="true" className="size-4" />New meeting</TabsTrigger>
            <TabsTrigger value="join" className="h-11 rounded-full text-base data-[state=active]:shadow-sm"><Link2 aria-hidden="true" className="size-4" />Join a meeting</TabsTrigger>
          </TabsList>
          <TabsContent value="create" className="pt-4">
            <section aria-label="New meeting" className="rounded-2xl border bg-card p-5 shadow-sm sm:p-6">
              <p className="mb-5 text-sm text-muted-foreground">Name it, then share the link.</p>
              {user ? <CreateRoom key={user.pubkey} user={user} /> : (
                <div className="space-y-4 rounded-xl border border-dashed p-5 text-center">
                  <p className="text-muted-foreground">Sign in to host a meeting.</p>
                  <LoginArea className="mx-auto max-w-40" />
                </div>
              )}
            </section>
          </TabsContent>
          <TabsContent value="join" className="pt-4">
            <section aria-label="Join a meeting" className="rounded-2xl border bg-card p-5 shadow-sm sm:p-6">
              <p className="mb-5 text-sm text-muted-foreground">Paste a link or type the room name.</p>
              <FindRoom />
            </section>
          </TabsContent>
        </Tabs>
        </div>
      </main>
    </div>
  );
}

function CreateRoom({ user }: { user: NonNullable<ReturnType<typeof useCurrentUser>['user']> }) {
  const navigate = useNavigate();
  const [title, setTitle] = useState('');
  const [customSlug, setCustomSlug] = useState<string>();
  const [password, setPassword] = useState('');
  const [waitingRoom, setWaitingRoom] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => pending.current?.abort(), []);
  const slug = customSlug ?? roomSlug(title);
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (pending.current) return;
    if (!validSlug(slug)) {
      setError('Use up to 60 letters, numbers or hyphens for the room link.');
      return;
    }
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    setError('');
    try {
      const info = await createMeeting(slug, title.trim(), password, user, controller.signal, waitingRoom);
      if (!controller.signal.aborted) void navigate(meetingPath(info.slug));
    } catch (reason) {
      if (!controller.signal.aborted) setError(meetingError(reason));
    } finally {
      pending.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  };
  return (
    <form onSubmit={submit} className="space-y-5">
      <div className="space-y-2"><Label htmlFor="meeting-title">Room name</Label>
        <Input id="meeting-title" required maxLength={80} value={title} disabled={busy} onChange={e => setTitle(e.target.value)} placeholder="Design review" dir="auto" className="h-11" />
      </div>
      <div className="space-y-2"><Label htmlFor="meeting-slug">Room link</Label>
        <div className="flex h-11 min-w-0 items-center rounded-md border border-input bg-transparent pl-3 shadow-xs transition-[color,box-shadow] focus-within:border-ring focus-within:ring-[3px] focus-within:ring-ring/50">
          <Link2 aria-hidden="true" className="mr-2 size-4 shrink-0 text-muted-foreground" />
          <span dir="ltr" className="shrink-0 text-sm text-muted-foreground">{location.host}/meeting/</span>
          <input id="meeting-slug" className="h-full min-w-0 flex-1 bg-transparent pr-3 text-base font-medium outline-none" value={slug} disabled={busy} dir="auto"
            maxLength={120} autoCapitalize="none" autoComplete="off" spellCheck={false} onChange={e => setCustomSlug(e.target.value)} />
        </div>
      </div>
      {/* Who can get in: both are optional, so they sit together and apart from the basics. */}
      <div className="divide-y rounded-xl border">
        <div className="space-y-2 p-4"><Label htmlFor="meeting-password">Password <span className="font-normal text-muted-foreground">(optional)</span></Label>
          <div className="relative">
            <Input id="meeting-password" type={showPassword ? 'text' : 'password'} autoComplete="new-password" value={password} disabled={busy} maxLength={128}
              onChange={e => setPassword(e.target.value)} className="h-11 pr-11" />
            <button type="button" aria-label={showPassword ? 'Hide password' : 'Show password'} aria-pressed={showPassword} onClick={() => setShowPassword(!showPassword)}
              className="absolute inset-y-0 right-0 grid w-11 place-items-center rounded-md text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
              {showPassword ? <EyeOff aria-hidden="true" className="size-4" /> : <Eye aria-hidden="true" className="size-4" />}
            </button>
          </div>
        </div>
        <div className="flex items-center justify-between gap-4 p-4">
          <div className="flex min-w-0 items-start gap-3">
            <ShieldCheck aria-hidden="true" className="mt-0.5 size-5 shrink-0 text-amber-600 dark:text-amber-400" />
            <div><Label htmlFor="waiting-room">Waiting room</Label>
              <p id="waiting-description" className="mt-1 text-sm text-muted-foreground">You let each person in.</p></div>
          </div>
          <Switch id="waiting-room" aria-describedby="waiting-description" checked={waitingRoom} onCheckedChange={setWaitingRoom} disabled={busy} />
        </div>
      </div>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <Button disabled={busy || !title.trim() || !slug} className="h-12 w-full rounded-full text-base"><Video />{busy ? 'Creating room…' : 'Create meeting'}</Button>
    </form>
  );
}

function FindRoom() {
  const navigate = useNavigate();
  const [input, setInput] = useState('');
  const [error, setError] = useState('');
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const slug = roomFromInvite(input);
    if (slug) void navigate(meetingPath(slug));
    else setError('Enter a nostr.buzz meeting link or room name.');
  };
  return (
    <form onSubmit={submit} className="space-y-4">
      <div className="space-y-2"><Label htmlFor="meeting-invite">Link or room name</Label>
        <div className="relative">
          <Link2 aria-hidden="true" className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input id="meeting-invite" value={input} onChange={e => { setInput(e.target.value); setError(''); }} placeholder="nostr.buzz/meeting/design-review"
            autoCapitalize="none" autoComplete="off" spellCheck={false} dir="auto" className="h-11 pl-9" />
        </div>
      </div>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <Button variant="secondary" className="h-12 w-full rounded-full text-base" disabled={!input.trim()}>Join <ArrowRight /></Button>
    </form>
  );
}
