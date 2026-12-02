import { useQuery } from '@tanstack/react-query';
import { useSeoMeta } from '@unhead/react';
import { ArrowLeft, Check, Copy, Link2, LockKeyhole, Video } from 'lucide-react';
import { DisconnectReason, Room, RoomEvent } from 'livekit-client';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';

import { MeetingRoom } from '@/components/meeting/MeetingRoom';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { useCalls } from '@/hooks/useCalls';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { displayName } from '@/lib/format';
import { endMeeting, getMeeting, hasHostRole, joinMeeting, meetingError, meetingPath, validSlug } from '@/lib/meetings/api';

export default function MeetingPage() {
  const { slug = '' } = useParams();
  const { user } = useCurrentUser();
  return <Lobby key={slug + ':' + (user?.pubkey ?? 'guest')} slug={slug} />;
}

function Lobby({ slug }: { slug: string }) {
  const { user, metadata } = useCurrentUser();
  const { phase } = useCalls();
  const navigate = useNavigate();
  const info = useQuery({
    queryKey: ['meeting', slug],
    queryFn: ({ signal }) => getMeeting(slug, signal),
    enabled: validSlug(slug), staleTime: 0, gcTime: 0, retry: false,
  });
  const [enteredName, setEnteredName] = useState<string>();
  const name = enteredName ?? (user ? displayName(user.pubkey, metadata).slice(0, 60) : '');
  const [password, setPassword] = useState('');
  const [connecting, setConnecting] = useState(false);
  const [active, setActive] = useState<Room | null>(null);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);
  const linkInput = useRef<HTMLInputElement>(null);
  const session = useRef<Room | null>(null);
  const attempt = useRef<AbortController | null>(null);
  const life = useRef<AbortController | null>(null);
  const host = !!user && user.pubkey === info.data?.owner;
  const canJoin = phase === 'idle' || phase === 'ended';
  const link = location.origin + meetingPath(slug);
  useSeoMeta({ title: (info.data?.title ?? 'Meeting') + ' · nostr.buzz' });

  useEffect(() => {
    const controller = new AbortController();
    life.current = controller;
    const disconnect = () => {
      attempt.current?.abort();
      const room = session.current;
      session.current = null;
      if (room) void room.disconnect();
    };
    const hide = () => { disconnect(); setConnecting(false); setActive(null); };
    window.addEventListener('pagehide', hide);
    return () => {
      window.removeEventListener('pagehide', hide);
      controller.abort();
      disconnect();
    };
  }, []);

  const enter = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!info.data || !canJoin || attempt.current || session.current || !name.trim()) return;
    const controller = new AbortController();
    attempt.current = controller;
    setError('');
    setConnecting(true);
    let room: Room | undefined;
    try {
      const grant = await joinMeeting(slug, name.trim(), host ? '' : password, controller.signal, host ? user : undefined);
      controller.signal.throwIfAborted();
      room = new Room({
        adaptiveStream: true, dynacast: true, singlePeerConnection: false,
        videoCaptureDefaults: { resolution: { width: 1280, height: 720, frameRate: 24 } },
      });
      session.current = room;
      const joined = room;
      room.on(RoomEvent.Disconnected, reason => {
        if (session.current !== joined) return;
        session.current = null;
        setActive(null);
        setError(reason === DisconnectReason.ROOM_DELETED ? 'The host ended this meeting.' : 'You were disconnected. You can join again.');
        void info.refetch();
      });
      await room.connect(grant.url, grant.token);
      controller.signal.throwIfAborted();
      if (session.current !== room) return;
      setPassword('');
      setActive(room);
    } catch (reason) {
      if (session.current === room) session.current = null;
      if (room) void room.disconnect();
      if (!controller.signal.aborted) setError(meetingError(reason));
    } finally {
      if (attempt.current === controller) attempt.current = null;
      if (!controller.signal.aborted) setConnecting(false);
    }
  };
  const leave = () => {
    const room = session.current;
    session.current = null;
    if (room) void room.disconnect();
    void navigate('/meeting', { replace: true });
  };
  const end = async () => {
    if (!host || !user || !life.current) throw new Error('Only the host can end this meeting.');
    const signal = life.current.signal;
    await endMeeting(slug, user, signal);
    if (!signal.aborted) leave();
  };
  const copy = async () => {
    try { await navigator.clipboard.writeText(link); setCopied(true); }
    catch { linkInput.current?.focus(); linkInput.current?.select(); }
  };

  if (active && info.data) return <MeetingRoom room={active} title={info.data.title} link={link} isHost={host && hasHostRole(active.localParticipant.metadata)} onLeave={leave} onEnd={end} />;
  return (
    <main className="safe-sides min-h-dvh bg-muted/30 text-foreground">
      <div className="mx-auto max-w-xl px-4 pt-[max(1rem,env(safe-area-inset-top))] pb-[max(2rem,var(--safe-bottom))]">
        <Button variant="ghost" asChild className="rounded-full"><Link to="/meeting"><ArrowLeft />Meeting</Link></Button>
        <section className="mt-6 space-y-6 rounded-3xl border bg-card p-6 text-card-foreground shadow-sm sm:mt-12 sm:p-8">
          {!validSlug(slug) || info.isError ? (
            <>
              <h1 className="font-display text-2xl font-bold">Meeting unavailable</h1>
              <p role="alert" className="text-sm text-muted-foreground">{!validSlug(slug) ? 'This room link is invalid.' : meetingError(info.error)}</p>
              {validSlug(slug) && <Button variant="outline" disabled={info.isFetching} onClick={() => void info.refetch()}>Try again</Button>}
            </>
          ) : !info.data ? (
            <div role="status" aria-label="Opening meeting" className="space-y-4"><Skeleton className="size-14 rounded-2xl" /><Skeleton className="h-8 w-2/3" /><Skeleton className="h-11 w-full" /></div>
          ) : (
            <>
              <div className="flex items-center gap-4">
                <span className="grid size-14 shrink-0 place-items-center rounded-2xl bg-primary text-primary-foreground"><Video aria-hidden="true" /></span>
                <div className="min-w-0"><h1 dir="auto" className="font-display text-2xl font-bold wrap-anywhere">{info.data.title}</h1>
                  <p className="mt-1 flex items-center gap-1.5 text-sm text-muted-foreground">{info.data.locked ? <LockKeyhole className="size-4" /> : <Link2 className="size-4" />}{info.data.locked ? 'Password-protected meeting' : 'Anyone with the link can join'}</p></div>
              </div>
              <div className="space-y-2"><Label htmlFor="invite-link">Invite link</Label>
                <div className="flex gap-2"><Input id="invite-link" ref={linkInput} readOnly dir="ltr" value={link} onFocus={event => event.currentTarget.select()} />
                  <Button variant="outline" type="button" onClick={() => void copy()} aria-label="Copy invite link">{copied ? <Check /> : <Copy />}<span aria-live="polite">{copied ? 'Copied' : 'Copy'}</span></Button></div>
              </div>
              <form onSubmit={enter} className="space-y-4 border-t pt-5">
                <div className="space-y-2"><Label htmlFor="guest-name">Your name</Label>
                  <Input id="guest-name" value={name} disabled={connecting} maxLength={60} dir="auto" required autoComplete="nickname" onChange={event => setEnteredName(event.target.value)} /></div>
                {info.data.locked && !host && <div className="space-y-2"><Label htmlFor="guest-password">Room password</Label>
                  <Input id="guest-password" required value={password} disabled={connecting} maxLength={128} autoComplete="current-password" type="password" onChange={event => setPassword(event.target.value)} /></div>}
                <p className="text-sm text-muted-foreground">{canJoin ? 'Your camera and microphone start off.' : 'Finish your current call before joining.'}</p>
                {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
                <Button className="h-12 w-full rounded-full" disabled={connecting || !canJoin || !name.trim()}><Video />{connecting ? 'Joining…' : 'Join meeting'}</Button>
              </form>
            </>
          )}
        </section>
      </div>
    </main>
  );
}
