import { ArrowRight, Link2, Video } from 'lucide-react';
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

export default function MeetingHub() {
  const { user } = useCurrentUser();
  useSeoMeta({ title: 'Meeting · nostr.buzz' });
  return (
    <div className="min-h-dvh bg-muted/30 text-foreground">
      <SectionHeader section="meeting" />
      <main className="safe-sides mx-auto max-w-xl px-4 pt-6 pb-[max(2rem,var(--safe-bottom))] sm:pt-10">
        <div className="mb-6 flex items-start gap-4">
          <span className="grid size-14 shrink-0 place-items-center rounded-2xl bg-primary text-primary-foreground"><Video aria-hidden="true" /></span>
          <div><h2 className="font-display text-2xl font-bold">Video meetings</h2>
            <p className="mt-1 text-sm leading-relaxed text-muted-foreground">Invite people to a video call with screen sharing, chat and a shared whiteboard.</p>
          </div>
        </div>
        <Tabs defaultValue={user ? 'create' : 'join'}>
          <TabsList className="grid h-11 w-full grid-cols-2"><TabsTrigger value="create">Create a room</TabsTrigger><TabsTrigger value="join">Join a room</TabsTrigger></TabsList>
          <TabsContent value="create" className="py-4">
            {user ? <CreateRoom key={user.pubkey} user={user} /> : (
              <div className="space-y-4 rounded-2xl border p-5"><p>Sign in to host a meeting.</p><LoginArea /></div>
            )}
          </TabsContent>
          <TabsContent value="join" className="py-4"><FindRoom /></TabsContent>
        </Tabs>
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
    <form onSubmit={submit} className="space-y-5 rounded-2xl border bg-card p-5 sm:p-6">
      <div className="space-y-2"><Label htmlFor="meeting-title">Room name</Label>
        <Input id="meeting-title" required maxLength={80} value={title} disabled={busy} onChange={e => setTitle(e.target.value)} placeholder="Design review" dir="auto" />
      </div>
      <div className="space-y-2"><Label htmlFor="meeting-slug">Room link</Label>
        <div className="flex min-w-0 items-center gap-2 rounded-md border border-input px-3 focus-within:border-ring">
          <span dir="ltr" className="shrink-0 text-xs text-muted-foreground">{location.host}/meeting/</span>
          <input id="meeting-slug" className="h-10 min-w-0 flex-1 bg-transparent text-base outline-none" value={slug} disabled={busy} dir="auto"
            maxLength={120} autoCapitalize="none" autoComplete="off" spellCheck={false} onChange={e => setCustomSlug(e.target.value)} />
        </div>
      </div>
      <div className="space-y-2"><Label htmlFor="meeting-password">Room password <span className="font-normal text-muted-foreground">(optional)</span></Label>
        <Input id="meeting-password" type="password" autoComplete="new-password" value={password} disabled={busy} maxLength={128} onChange={e => setPassword(e.target.value)} />
      </div>
      <div className="flex items-center justify-between gap-4">
        <div><Label htmlFor="waiting-room">Waiting room</Label>
          <p id="waiting-description" className="mt-1 text-sm text-muted-foreground">Choose who enters the meeting.</p></div>
        <Switch id="waiting-room" aria-describedby="waiting-description" checked={waitingRoom} onCheckedChange={setWaitingRoom} disabled={busy} />
      </div>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <Button disabled={busy || !title.trim() || !slug} className="h-11 w-full rounded-full"><Video />{busy ? 'Creating room…' : 'Create meeting'}</Button>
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
    <form onSubmit={submit} className="space-y-4 rounded-2xl border bg-card p-5 sm:p-6">
      <div className="space-y-2"><Label htmlFor="meeting-invite"><Link2 className="size-4" /> Meeting link or room name</Label>
        <Input id="meeting-invite" value={input} onChange={e => { setInput(e.target.value); setError(''); }} placeholder="nostr.buzz/meeting/design-review" autoCapitalize="none" spellCheck={false} />
      </div>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <Button className="h-11 w-full rounded-full" disabled={!input.trim()}>Open room <ArrowRight /></Button>
    </form>
  );
}
