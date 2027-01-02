import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, Link2, LockKeyhole, Video } from 'lucide-react';
import { AudioPresets, DisconnectReason, Room, RoomEvent, Track, VideoPresets } from 'livekit-client';
import { useEffect, useEffectEvent, useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';

import { PageHeader } from '@/components/PageHeader';
import { MeetingCalendar } from '@/components/meeting/MeetingSchedule';
import { MeetingInvitation } from '@/components/meeting/MeetingInvitation';
import { MeetingRoom } from '@/components/meeting/MeetingRoom';
import { MeetingHostControls } from '@/components/meeting/MeetingHostControls';
import { MeetingPreflight } from '@/components/meeting/MeetingPreflight';
import { MeetingTitle } from '@/components/meeting/MeetingTitle';
import { KeptTranscript } from '@/components/meeting/MeetingTranscript';
import { PlannedMeeting, type ActivatedPlan } from '@/components/meeting/PlannedMeeting';
import { publishMeetingDevices, type MeetingDeviceChoice } from '@/components/meeting/meetingPreflightMedia';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { useCalls } from '@/hooks/useCalls';
import { useChatSettings } from '@/hooks/useChatSettings';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { toast } from '@/hooks/useToast';
import { groupCallPlace, leaveGroupRing, takeEntry } from '@/lib/calls/groupCall';
import { closeGroupRoom } from '@/lib/calls/groupRooms';
import { iceServers, mediaRelay } from '@/lib/calls/ice';
import { applyVideoEffects, followRoomCamera, warmVideoEffects } from '@/lib/calls/effects/attach';
import { filterMicrophone, filterRoomMicrophone, warmNoiseFilter } from '@/lib/calls/noiseFilter';
import { isGroupRoom } from '@/lib/calls/protocol';
import { patientReconnect } from '@/lib/calls/reconnect';
import { voiceCapture } from '@/lib/calls/voiceCapture';
import { conversationRoute } from '@/lib/dm/conversation';
import { displayName } from '@/lib/format';
import { cancelAdmission, checkAdmission, endMeeting, getMeeting, hasHostRole, joinMeeting, meetingError, meetingPath,
  retryAdmission, temporaryMeetingIdentity, validSlug, verifyPlannedRoom } from '@/lib/meetings/api';
import { removeLocalPlan } from '@/lib/meetings/localSchedule';
import { meetingCameraCodec } from '@/lib/meetings/videoCodec';

import { t } from '@/lib/i18n';
function pause(ms: number, signal: AbortSignal) {
  signal.throwIfAborted();
  return new Promise<void>((resolve, reject) => {
    const stop = () => { clearTimeout(timer); reject(signal.reason); };
    const timer = setTimeout(() => { signal.removeEventListener('abort', stop); resolve(); }, ms);
    signal.addEventListener('abort', stop, { once: true });
  });
}

interface MeetingPageProps {
  slug: string;
  hash: string;
  /** Joined, while the person is elsewhere in the app: shown as a small window. */
  minimized: boolean;
  /** Another meeting is under way: this one can't be joined until that one ends. */
  busyElsewhere: boolean;
  /** Joined or left, so the dock keeps a meeting under way when its page closes. */
  onLive: (joined: boolean) => void;
}

/** Rendered by MeetingDock, which keeps a joined meeting going away from its page. */
export default function MeetingPage({ slug, hash, ...lobby }: MeetingPageProps) {
  const { user } = useCurrentUser();
  const key = slug + ':' + (user?.pubkey ?? 'guest');
  const path = meetingPath(slug) + hash;
  if (/^p-[0-9a-f]{32}$/.test(slug) || hash.startsWith('#plan=')) {
    return <PlannedMeeting key={key + hash} slug={slug} hash={hash} user={user}
      renderLobby={planned => <Lobby slug={slug} path={path} planned={planned} {...lobby} />} />;
  }
  return <Lobby key={key} slug={slug} path={path} {...lobby} />;
}

function Lobby({ slug, path, planned, minimized, busyElsewhere, onLive }: {
  slug: string; path: string; planned?: ActivatedPlan;
} & Omit<MeetingPageProps, 'slug' | 'hash'>) {
  const { user, metadata } = useCurrentUser();
  const { phase } = useCalls();
  const { settings: { callDataSaver, noiseRemoval, videoEffects } } = useChatSettings();
  // Read by the room's events, which outlive the render that set them up.
  const noiseFilter = useRef(noiseRemoval);
  const cameraEffects = useRef(videoEffects);
  const navigate = useNavigate();
  const lookup = async (signal: AbortSignal) => {
    const found = await getMeeting(slug, signal);
    return planned ? verifyPlannedRoom(found, planned.plan) : found;
  };
  const info = useQuery({
    queryKey: planned ? ['planned-meeting', slug, planned.plan.owner, planned.plan.locked, planned.plan.waitingRoom] : ['meeting', slug],
    queryFn: ({ signal }) => lookup(signal),
    initialData: planned?.room,
    enabled: !planned && validSlug(slug), staleTime: 0, gcTime: 0, retry: false,
  });
  const [enteredName, setEnteredName] = useState<string>();
  const name = enteredName ?? (user ? displayName(user.pubkey, metadata).slice(0, 60) : '');
  const [password, setPassword] = useState('');
  const [connecting, setConnecting] = useState(false);
  const [waiting, setWaiting] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [devices, setDevices] = useState<MeetingDeviceChoice>({ microphone: false, camera: false });
  const [sessionAuthor] = useState(temporaryMeetingIdentity);
  const [active, setActive] = useState<Room | null>(null);
  const [error, setError] = useState('');
  const session = useRef<Room | null>(null);
  const attempt = useRef<AbortController | null>(null);
  const life = useRef<AbortController | null>(null);
  // Whether others are in the meeting. Kept apart: a room that disconnected lists nobody.
  const company = useRef(false);
  const host = !!user && user.pubkey === info.data?.owner;
  const canJoin = (phase === 'idle' || phase === 'ended') && !busyElsewhere;
  const link = planned?.link ?? location.origin + meetingPath(slug);
  const groupCall = isGroupRoom(slug);
  const place = groupCallPlace(slug);
  const title = groupCall ? place?.title || t('Group call') : planned?.plan.title ?? info.data?.title ?? t('Meeting');
  const schedule = planned?.plan.schedule ?? info.data?.schedule;
  // Read by the room's events, which outlive the render that set them up.
  const shrunk = useRef(minimized);
  useEffect(() => { shrunk.current = minimized; }, [minimized]);
  const reportLive = useEffectEvent(onLive);
  useEffect(() => { reportLive(!!active); }, [active]);
  // Switched in the meeting's Devices panel or in Settings: the microphone follows at once.
  useEffect(() => {
    noiseFilter.current = noiseRemoval;
    if (active) void filterMicrophone(active.localParticipant.getTrackPublication(Track.Source.Microphone)?.track, noiseRemoval).catch(() => undefined);
  }, [active, noiseRemoval]);
  // Effects picked in the meeting's Effects panel go on the camera at once.
  const { background, touchUp, look, face } = videoEffects;
  useEffect(() => {
    const next = { background, touchUp, look, face };
    cameraEffects.current = next;
    const camera = active?.localParticipant.getTrackPublication(Track.Source.Camera);
    if (camera?.track && !camera.isMuted) void applyVideoEffects(camera.track, next).catch(() => undefined);
  }, [active, background, touchUp, look, face]);

  useEffect(() => {
    const controller = new AbortController();
    life.current = controller;
    const disconnect = () => {
      attempt.current?.abort();
      const room = session.current;
      session.current = null;
      if (room) void room.disconnect();
    };
    const hide = () => { leaveGroupRing(slug, company.current); disconnect(); setWaiting(false); setRetrying(false); setConnecting(false); setActive(null); setDevices({ microphone: false, camera: false }); };
    window.addEventListener('pagehide', hide);
    return () => {
      window.removeEventListener('pagehide', hide);
      controller.abort();
      disconnect();
    };
  }, [slug]);

  const join = async (choice: MeetingDeviceChoice) => {
    if (!info.data || !canJoin || attempt.current || session.current || !name.trim()) return;
    const controller = new AbortController();
    attempt.current = controller;
    setError('');
    setConnecting(true);
    void iceServers();
    if (noiseRemoval) warmNoiseFilter();
    warmVideoEffects(videoEffects);
    let room: Room | undefined;
    let pendingTicket: string | undefined;
    const guest = host ? sessionAuthor : temporaryMeetingIdentity();
    try {
      // A slug can be released and reused while the participant is in preflight.
      if (planned) await lookup(controller.signal);
      let grant = await joinMeeting(slug, name.trim(), host ? '' : password, controller.signal,
        host ? user : guest, host ? sessionAuthor.pubkey : undefined);
      let failures = 0;
      while ('waiting' in grant) {
        pendingTicket = grant.ticket;
        controller.signal.throwIfAborted();
        setWaiting(true);
        await pause(Math.min(5000 * 2 ** failures, 30000), controller.signal);
        try {
          grant = await checkAdmission(slug, pendingTicket, guest, controller.signal);
          failures = 0;
          if (!controller.signal.aborted) setRetrying(false);
        } catch (cause) {
          if (!retryAdmission(cause) || controller.signal.aborted) throw cause;
          failures = Math.min(3, failures + 1);
          setRetrying(true);
        }
      }
      pendingTicket = undefined;
      if (planned) await lookup(controller.signal);
      controller.signal.throwIfAborted();
      setWaiting(false);
      room = new Room({
        // Each picture is sent in layers; every viewer asks for the one their tile needs, and the server sends
        // the best of those their own connection carries. Pictures nobody watches stop being encoded.
        // The data saver asks for pictures by their size on screen, not by the screen's pixels (3x on many phones),
        // and sends 360p video and lighter voice.
        adaptiveStream: callDataSaver ? { pixelDensity: 1 } : true, dynacast: true, singlePeerConnection: false, reconnectPolicy: patientReconnect,
        audioCaptureDefaults: voiceCapture,
        videoCaptureDefaults: { resolution: callDataSaver ? VideoPresets.h360.resolution : { width: 1280, height: 720, frameRate: 24 } },
        publishDefaults: { videoCodec: meetingCameraCodec(), ...(callDataSaver && { audioPreset: AudioPresets.speech }) },
      });
      session.current = room;
      const joined = room;
      filterRoomMicrophone(room, () => noiseFilter.current);
      followRoomCamera(room, () => cameraEffects.current);
      company.current = false;
      const count = () => { if (session.current === joined) company.current = joined.remoteParticipants.size > 0; };
      room.on(RoomEvent.Connected, count).on(RoomEvent.ParticipantConnected, count).on(RoomEvent.ParticipantDisconnected, count);
      room.on(RoomEvent.Disconnected, reason => {
        if (session.current !== joined) return;
        if (reason === DisconnectReason.ROOM_DELETED) company.current = false;
        session.current = null;
        setActive(null);
        setDevices({ microphone: false, camera: false });
        const messages: Partial<Record<DisconnectReason, string>> = {
          [DisconnectReason.ROOM_DELETED]: t('The host ended this meeting.'),
          [DisconnectReason.PARTICIPANT_REMOVED]: t('The host removed you from this meeting.'),
        };
        const message = (reason !== undefined && messages[reason]) || t('You were disconnected. You can join again.');
        setError(message);
        // In its small window, the lobby that would say why is not on screen.
        if (shrunk.current) toast({ title: message });
        void info.refetch();
      });
      // TURN over TLS on 443 as one more way in, for networks that close the media server's own ports.
      const relay = await mediaRelay(grant.url);
      controller.signal.throwIfAborted();
      await room.connect(grant.url, grant.token, relay && { rtcConfig: { iceServers: relay } });
      controller.signal.throwIfAborted();
      if (session.current !== room) return;
      setPassword('');
      setActive(room);
      const media = await publishMeetingDevices(room, choice);
      if (session.current === room && !controller.signal.aborted) {
        const warnings = Object.values(media).flatMap(device => device.status === 'failed' ? [device.message] : []);
        if (warnings.length) toast({ title: t('Check your devices'), description: warnings.join(' ') });
      }
    } catch (reason) {
      if (session.current === room) session.current = null;
      if (room) void room.disconnect();
      if (!controller.signal.aborted) setError(meetingError(reason));
      leaveGroupRing(slug, company.current);
    } finally {
      if (pendingTicket) void cancelAdmission(slug, pendingTicket, guest).catch(() => {});
      if (attempt.current === controller) {
        attempt.current = null;
        if (!life.current?.signal.aborted) { setWaiting(false); setRetrying(false); setConnecting(false); }
      }
    }
  };
  const enter = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void join(devices);
  };
  // Called from a group's chat, or answered: there is nothing left to ask in the lobby.
  const goIn = useEffectEvent(() => {
    const entry = takeEntry(slug);
    if (entry) void join({ microphone: entry.microphone ?? true, camera: entry.video });
  });
  const ready = groupCall && !!info.data && canJoin;
  useEffect(() => {
    if (!ready) return;
    const timer = window.setTimeout(goIn);
    return () => window.clearTimeout(timer);
  }, [ready]);
  // However the caller got out, nobody is called into an empty room.
  useEffect(() => active ? () => leaveGroupRing(slug, company.current) : undefined, [active, slug]);

  const leave = () => {
    const room = session.current;
    // The caller's room is closed when nobody else is left in it.
    if (groupCall && host && user && room?.remoteParticipants.size === 0) void closeGroupRoom(slug, user);
    session.current = null;
    setActive(null);
    setDevices({ microphone: false, camera: false });
    if (room) void room.disconnect();
    if (!minimized) void navigate(place ? conversationRoute(place.chat) : '/meeting', { replace: true });
  };
  const end = async () => {
    if (!host || !user || !life.current) throw new Error(t('Only the host can end this meeting.'));
    const signal = life.current.signal;
    await endMeeting(slug, user, signal);
    company.current = false;
    // A repeating meeting keeps its plan: the same link opens the next one.
    if (planned && !planned.plan.schedule.repeat) {
      try { removeLocalPlan(user.pubkey, slug); }
      catch { toast({ title: t('Meeting ended. This device could not remove the saved plan.') }); }
    }
    if (!signal.aborted) leave();
  };

  if (active && info.data) {
    const isHost = host && hasHostRole(active.localParticipant.metadata);
    return <>
      {!minimized && <MeetingTitle title={title} />}
      {/* Back leaves the page for the one before it: the dock made sure that one is in the app. */}
      <MeetingRoom room={active} title={title} link={link} isHost={isHost} minimized={minimized} groupRoom={groupCall ? slug : undefined}
        onMinimize={() => void navigate(-1)} onExpand={() => void navigate(path)} onLeave={leave} onEnd={end}
        hostControls={isHost && user && <MeetingHostControls room={active} slug={slug} owner={user} observer={sessionAuthor} waitingRoom={info.data.waitingRoom} />} />
    </>;
  }
  if (minimized) return null;
  return (
    <main className="safe-sides min-h-dvh bg-muted/30 text-foreground">
      <MeetingTitle title={title} />
      <div className="mx-auto max-w-5xl px-4 pt-4 md:pt-[max(1rem,env(safe-area-inset-top))] pb-[max(2rem,var(--safe-bottom))]">
        <PageHeader className="max-md:px-4 max-md:pt-[max(0.5rem,var(--safe-top))] max-md:pb-2">
          <Button variant="ghost" asChild className="rounded-full"><Link to="/meeting"><ArrowLeft />{t('Meeting')}</Link></Button>
        </PageHeader>
        {/* After the host ends the meeting or the connection drops, what captions wrote can still be saved. */}
        <KeptTranscript meeting={link} />
        {!validSlug(slug) || info.isError ? (
          <section className="mx-auto mt-6 max-w-xl space-y-4 rounded-2xl border bg-card p-6 text-card-foreground shadow-sm sm:mt-12 sm:p-8">
            <h1 className="font-display text-2xl font-bold">{t('Meeting unavailable')}</h1>
            <p role="alert" className="text-muted-foreground">{!validSlug(slug) ? t('This room link is invalid.') : meetingError(info.error)}</p>
            {validSlug(slug) && <Button variant="outline" className="rounded-full" disabled={info.isFetching} onClick={() => void info.refetch()}>{t('Try again')}</Button>}
          </section>
        ) : !info.data ? (
          <div role="status" aria-label={t('Opening meeting')} className="mt-6 grid grid-cols-1 gap-6 sm:mt-10 lg:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]">
            <Skeleton className="aspect-video w-full rounded-2xl" />
            <div className="space-y-4"><Skeleton className="h-8 w-2/3" /><Skeleton className="h-11 w-full" /><Skeleton className="h-12 w-full rounded-full" /></div>
          </div>
        ) : (
          <>
            <header className="mt-4 flex items-center gap-4 sm:mt-8">
              <span className="grid size-14 shrink-0 place-items-center rounded-2xl bg-primary text-primary-foreground shadow-sm"><Video aria-hidden="true" className="size-7" /></span>
              <div className="min-w-0">
                <h1 dir="auto" className="font-display text-2xl leading-tight font-bold wrap-anywhere sm:text-3xl">{title}</h1>
                <p className="mt-1 flex items-center gap-1.5 text-sm text-muted-foreground">{info.data.locked || info.data.entryLocked ? <LockKeyhole className="size-4 shrink-0" /> : <Link2 className="size-4 shrink-0" />}{info.data.entryLocked ? t('The host has locked this meeting') : info.data.waitingRoom ? t('The host admits people from the waiting room') : info.data.locked ? t('Password-protected meeting') : t('Anyone with the link can join')}</p>
              </div>
            </header>
            {schedule && <section aria-label={t('Scheduled meeting')} className="mt-6 space-y-4 rounded-2xl border bg-card p-5 shadow-sm">
              <MeetingCalendar title={title} slug={info.data.slug} schedule={schedule} link={link} />
              <MeetingInvitation link={link} canSend={!!user} shareToSocial={!!user} />
            </section>}
            {/* A lobby: check how you look and sound on one side, say who you are and join on the other. */}
            <form onSubmit={enter} className="mt-6 grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)] lg:items-start lg:gap-6">
              <section aria-label={t('Camera and microphone')} className="rounded-2xl border bg-card p-4 text-card-foreground shadow-sm sm:p-5">
                {canJoin && !connecting ? <MeetingPreflight value={devices} onChange={setDevices} /> : (
                  <div role="status" className="grid aspect-video place-items-center rounded-xl bg-muted px-6 text-center text-muted-foreground">
                    {canJoin ? t('Joining…') : t('Finish your current call before joining.')}
                  </div>
                )}
              </section>
              <section aria-label={t('Join')} className="space-y-5 rounded-2xl border bg-card p-5 text-card-foreground shadow-sm sm:p-6">
                <div className="space-y-2"><Label htmlFor="guest-name">{t('Your name')}</Label>
                  <Input id="guest-name" className="h-11" value={name} disabled={connecting} maxLength={60} dir="auto" required autoComplete="nickname" onChange={event => setEnteredName(event.target.value)} /></div>
                {info.data.locked && !host && <div className="space-y-2"><Label htmlFor="guest-password">{t('Room password')}</Label>
                  <Input id="guest-password" className="h-11" required value={password} disabled={connecting} maxLength={128} autoComplete="current-password" type="password" onChange={event => setPassword(event.target.value)} /></div>}
                {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
                {waiting ? <div className="space-y-3 rounded-xl bg-muted p-4">
                  <p role="status" className="text-sm font-medium">{retrying ? t('Reconnecting to the waiting room…') : t('Waiting for the host to admit you…')}</p>
                  <Button type="button" variant="outline" className="rounded-full" onClick={() => attempt.current?.abort()}>{t('Cancel request')}</Button>
                </div> : <Button className="h-12 w-full rounded-full text-base" disabled={connecting || !canJoin || !name.trim()}><Video />{connecting ? t('Joining…') : info.data.waitingRoom && !host ? t('Ask to join') : t('Join meeting')}</Button>}
                {!schedule && <MeetingInvitation link={link} canSend={!!user} />}
              </section>
            </form>
          </>
        )}
      </div>
    </main>
  );
}
