import { useQuery, type UseQueryResult } from '@tanstack/react-query';
import {
  ArrowLeft, AudioLines, ChevronDown, Hand, Headphones, Loader2, LogOut, Mic, MicOff, PhoneOff, UserMinus, UserPlus, UserRound, Volume2,
} from 'lucide-react';
import { nip19 } from 'nostr-tools';
import { useEffect, useEffectEvent, useId, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';

import { PageHeader } from '@/components/PageHeader';
import { AuthorName, ProfileAvatar, UserAvatar } from '@/components/chat/UserAvatar';
import { MeetingInvitation } from '@/components/meeting/MeetingInvitation';
import { MeetingTitle } from '@/components/meeting/MeetingTitle';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { useChatSettings } from '@/hooks/useChatSettings';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useFloatingTile } from '@/hooks/useFloatingTile';
import { useNostrPublish } from '@/hooks/useNostrPublish';
import { toast } from '@/hooks/useToast';
import { backLeavesApp } from '@/lib/appHistory';
import {
  type AudioRoomState, endAudioRoom, joinAudioRoom, leaveAudioRoom, muteSpeaker, playAudioRoom, raiseHand, removeFromRoom, type RoomPerson,
  setMicrophone, setSpeaker, useAudioRoom,
} from '@/lib/audioRoomSession';
import { AUDIO_ROOM_REFRESH_MS, audioRoomLink, audioRoomPath, audioRoomTemplate } from '@/lib/audioRooms';
import { displayName } from '@/lib/format';
import { t, tf } from '@/lib/i18n';
import { getMeeting, type MeetingInfo, meetingError, meetingPath, validSlug } from '@/lib/meetings/api';
import { cn } from '@/lib/utils';

const ROOMS = '/social/rooms';

/** Rendered by AudioRoomDock, which keeps a joined room playing away from its page. */
export default function AudioRoomPage({ slug, minimized }: { slug: string; minimized: boolean }) {
  const { user } = useCurrentUser();
  const room = useAudioRoom();
  const mine = room.slug === slug && room.phase !== 'idle';
  const info = useQuery({
    queryKey: ['audio-room', slug],
    queryFn: ({ signal }) => getMeeting(slug, signal),
    enabled: validSlug(slug), staleTime: 30_000, retry: false,
  });
  const title = info.data?.title || (mine ? room.title : '') || t('Audio room');
  const host = mine && !!room.me?.host;
  const speaker = mine ? room.me?.speaker : undefined;

  // The host keeps the room listed on Nostr while it runs, so people find it.
  const { mutateAsync: publish } = useNostrPublish();
  const announce = (open: boolean) => {
    if (!user || !info.data || user.pubkey !== info.data.owner) return;
    void publish(audioRoomTemplate(slug, info.data.title, user.pubkey, open)).catch(() => undefined);
  };
  const keepListed = useEffectEvent(() => announce(true));
  const listing = host && room.phase === 'live' && !!user && user.pubkey === info.data?.owner;
  useEffect(() => {
    if (!listing) return;
    keepListed();
    const timer = window.setInterval(keepListed, AUDIO_ROOM_REFRESH_MS);
    return () => window.clearInterval(timer);
  }, [listing]);

  // Invited on stage, or sent back: say so, wherever the person is in the app.
  const wasSpeaker = useRef<boolean | undefined>(undefined);
  useEffect(() => {
    if (wasSpeaker.current === false && speaker === true && !host) {
      toast({ title: t('You can speak now'), description: t('Turn on your microphone when ready.') });
    }
    if (wasSpeaker.current === true && speaker === false) toast({ title: t('You are a listener again') });
    wasSpeaker.current = speaker;
  }, [speaker, host]);

  // Over: check whether the room still runs, to offer joining again.
  const over = mine && room.phase === 'ended';
  const recheck = useEffectEvent(() => void info.refetch());
  useEffect(() => {
    if (over) recheck();
  }, [over]);

  const end = async () => {
    await endAudioRoom();
    announce(false);
  };

  if (minimized) return mine ? <MiniPlayer slug={slug} room={room} /> : null;
  return (
    <>
      <MeetingTitle title={title} />
      {mine && room.phase === 'live'
        ? <Stage slug={slug} title={title} room={room} canEnd={host} onEnd={end} />
        : <Lobby slug={slug} info={info} room={mine ? room : undefined} />}
    </>
  );
}

/* ---------- before joining ---------- */

function Lobby({ slug, info, room }: { slug: string; info: UseQueryResult<MeetingInfo>; room?: AudioRoomState }) {
  const { user, metadata } = useCurrentUser();
  const { settings: { noiseRemoval } } = useChatSettings();
  const navigate = useNavigate();
  const [guestName, setGuestName] = useState('');
  const nameId = useId();
  const joining = room?.phase === 'joining';
  const ended = room?.phase === 'ended' ? room.message : undefined;
  const data = info.data;
  const owner = !!user && !!data && user.pubkey === data.owner;

  const join = () => {
    if (!data || joining) return;
    const name = user ? displayName(user.pubkey, metadata).slice(0, 60) : guestName.trim().slice(0, 60) || t('Guest');
    void joinAudioRoom({ slug, title: data.title, name, author: user, host: owner, noiseRemoval });
    // Opened straight from a link: put the room list under it, so Back shrinks the room
    // instead of leaving the app.
    if (backLeavesApp()) {
      void navigate(ROOMS, { replace: true });
      void navigate(audioRoomPath(slug));
    }
  };

  let body;
  if (!validSlug(slug) || info.isError) {
    body = (
      <section className="mt-6 space-y-4 rounded-3xl border bg-card p-6 text-card-foreground shadow-sm sm:mt-10 sm:p-8">
        <h1 className="font-display text-2xl font-bold">{t('Room unavailable')}</h1>
        <p role="alert" className="text-muted-foreground">
          {ended ?? (!validSlug(slug) ? t('This room link is invalid.') : meetingError(info.error))}
        </p>
        <div className="flex flex-wrap gap-2">
          <Button asChild className="rounded-full"><Link to={ROOMS}>{t('See open rooms')}</Link></Button>
          {validSlug(slug) && (
            <Button variant="outline" className="rounded-full" disabled={info.isFetching} onClick={() => void info.refetch()}>{t('Try again')}</Button>
          )}
        </div>
      </section>
    );
  } else if (!data) {
    body = (
      <div role="status" aria-label={t('Opening room')} className="mt-6 space-y-4 rounded-3xl border bg-card p-8 sm:mt-10">
        <Skeleton className="mx-auto size-16 rounded-2xl" />
        <Skeleton className="mx-auto h-8 w-2/3" />
        <Skeleton className="mx-auto h-4 w-1/3" />
        <Skeleton className="h-12 w-full rounded-full" />
      </div>
    );
  } else if (!data.audio) {
    body = (
      <section className="mt-6 space-y-4 rounded-3xl border bg-card p-6 text-card-foreground shadow-sm sm:mt-10 sm:p-8">
        <h1 dir="auto" className="font-display text-2xl font-bold wrap-anywhere">{data.title}</h1>
        <p className="text-muted-foreground">{t('This link is for a meeting.')}</p>
        <Button asChild className="rounded-full"><Link to={meetingPath(slug)}>{t('Open meeting')}</Link></Button>
      </section>
    );
  } else {
    body = (
      <section className="mt-6 rounded-3xl border bg-card p-6 text-center text-card-foreground shadow-sm sm:mt-10 sm:p-8">
        <span className="mx-auto grid size-16 place-items-center rounded-2xl bg-primary text-primary-foreground shadow-sm">
          <AudioLines aria-hidden="true" className="size-8" />
        </span>
        <h1 dir="auto" className="mt-4 font-display text-2xl leading-tight font-bold wrap-anywhere sm:text-3xl">{data.title}</h1>
        <p className="mt-3 flex items-center justify-center gap-2 text-muted-foreground">
          <UserAvatar pubkey={data.owner} className="size-6" />
          <AuthorName pubkey={data.owner} className="min-w-0 truncate font-medium text-foreground" />
          <span aria-hidden="true">·</span>
          <span>{t('Host')}</span>
        </p>
        {ended && <p role="status" className="mt-5 rounded-xl bg-muted px-4 py-3 text-sm">{ended}</p>}
        {!user && (
          <div className="mt-6 space-y-2 text-start">
            <Label htmlFor={nameId}>{t('Your name')}</Label>
            <Input id={nameId} className="h-11" value={guestName} maxLength={60} dir="auto" autoComplete="nickname" placeholder={t('Guest')}
              disabled={joining} onChange={(event) => setGuestName(event.target.value)} />
          </div>
        )}
        <Button className="mt-6 h-12 w-full rounded-full text-base" disabled={joining} onClick={join}>
          {joining ? <Loader2 className="motion-safe:animate-spin" /> : owner ? <Mic /> : <Headphones />}
          {joining ? t('Joining…') : owner ? t('Open the room') : ended ? t('Join again') : t('Listen')}
        </Button>
        {joining && <Button variant="ghost" className="mt-2 rounded-full" onClick={leaveAudioRoom}>{t('Cancel')}</Button>}
        {!owner && !joining && <p className="mt-3 text-sm text-muted-foreground">{t('You join as a listener. Raise your hand to speak.')}</p>}
        <div className="mt-6 text-start"><MeetingInvitation link={audioRoomLink(slug)} canSend={!!user} shareToSocial={!!user} /></div>
      </section>
    );
  }

  return (
    <main className="safe-sides min-h-dvh bg-muted/30 text-foreground">
      <div className="mx-auto max-w-xl px-4 pt-[max(1rem,env(safe-area-inset-top))] pb-[max(2rem,var(--safe-bottom))]">
        <PageHeader className="max-md:px-4 max-md:pt-[max(0.5rem,var(--safe-top))] max-md:pb-2">
          <Button variant="ghost" asChild className="rounded-full"><Link to={ROOMS}><ArrowLeft className="rtl:rotate-180" />{t('Audio rooms')}</Link></Button>
        </PageHeader>
        {body}
      </div>
    </main>
  );
}

/* ---------- in the room ---------- */

async function toggleMicrophone(on: boolean) {
  try {
    await setMicrophone(on);
  } catch {
    toast({ title: t("Couldn't turn on the microphone"), description: t('Allow microphone access and try again.'), variant: 'destructive' });
  }
}

function Face({ person, className }: { person: RoomPerson; className: string }) {
  return person.pubkey ? <UserAvatar pubkey={person.pubkey} className={className} />
    : <ProfileAvatar pubkey={person.identity} metadata={{ name: person.name }} className={className} />;
}

function Stage({ slug, title, room, canEnd, onEnd }: {
  slug: string; title: string; room: AudioRoomState; canEnd: boolean; onEnd: () => Promise<void>;
}) {
  const navigate = useNavigate();
  const { user } = useCurrentUser();
  const [inviting, setInviting] = useState(false);
  const [ending, setEnding] = useState(false);
  const speakersId = useId();
  const listenersId = useId();
  const me = room.me;
  const speakers = room.people.filter((person) => person.speaker);
  const listeners = room.people.filter((person) => !person.speaker);

  const leave = () => {
    leaveAudioRoom();
    void navigate(ROOMS, { replace: true });
  };
  const end = async () => {
    setEnding(true);
    try {
      await onEnd();
    } catch (error) {
      toast({ title: t("Couldn't end the room"), description: meetingError(error), variant: 'destructive' });
    } finally {
      setEnding(false);
    }
  };

  return (
    <main className="safe-sides flex min-h-dvh flex-col bg-muted/30 text-foreground">
      <PageHeader className="sticky top-0 z-10 border-b bg-card/95 pt-[env(safe-area-inset-top)] text-card-foreground backdrop-blur-md">
        <div className="mx-auto flex h-16 max-w-3xl items-center gap-2 px-2 sm:px-4">
          {/* Back to where the person was: the room plays on in a small player. */}
          <Button variant="ghost" size="icon" className="size-11 rounded-full" aria-label={t('Minimize')} onClick={() => void navigate(-1)}>
            <ChevronDown className="size-6" />
          </Button>
          <div className="min-w-0 flex-1">
            <h1 dir="auto" className="truncate font-display text-lg leading-tight font-bold">{title}</h1>
            <p className="flex items-center gap-1.5 text-sm text-muted-foreground">
              <span aria-hidden="true" className={cn('size-2 rounded-full motion-safe:animate-pulse', room.reconnecting ? 'bg-amber-500' : 'bg-red-600')} />
              <span role="status">{room.reconnecting ? t('Reconnecting…') : t('Live')}</span>
              {!room.reconnecting && <> · {tf('{count} here', { count: room.people.length })}</>}
            </p>
          </div>
          <Button variant="ghost" size="icon" className="size-11 rounded-full" aria-label={t('Invite people')} onClick={() => setInviting(true)}>
            <UserPlus className="size-5" />
          </Button>
        </div>
      </PageHeader>

      <div className="mx-auto w-full max-w-3xl flex-1 px-4 py-6">
        {room.muted && (
          <Button className="mb-6 h-12 w-full rounded-full text-base" onClick={() => void playAudioRoom()}>
            <Volume2 />{t('Tap to listen')}
          </Button>
        )}
        <section aria-labelledby={speakersId}>
          <h2 id={speakersId} className="mb-3 text-sm font-semibold text-muted-foreground">{t('Speakers')}</h2>
          <ul className="grid grid-cols-3 gap-x-2 gap-y-4 sm:grid-cols-4">
            {speakers.map((person) => <li key={person.identity}><PersonTile person={person} manage={!!me?.host} large /></li>)}
          </ul>
        </section>
        {listeners.length > 0 && (
          <section aria-labelledby={listenersId} className="mt-8">
            <h2 id={listenersId} className="mb-3 text-sm font-semibold text-muted-foreground">{t('Listeners')}</h2>
            <ul className="grid grid-cols-4 gap-x-1 gap-y-3 sm:grid-cols-6">
              {listeners.map((person) => <li key={person.identity}><PersonTile person={person} manage={!!me?.host} large={false} /></li>)}
            </ul>
          </section>
        )}
      </div>

      <footer className="sticky bottom-0 border-t bg-card/95 py-3 text-card-foreground backdrop-blur-md md:pb-[max(0.75rem,var(--safe-bottom))]">
        <div className="mx-auto flex max-w-3xl items-center gap-2 px-4">
          <Button variant="outline" className="h-11 rounded-full" onClick={leave}><LogOut className="rtl:rotate-180" />{t('Leave')}</Button>
          {canEnd && (
            <AlertDialog>
              <AlertDialogTrigger asChild>
                <Button variant="ghost" className="h-11 rounded-full text-destructive hover:text-destructive" disabled={ending}>
                  {ending && <Loader2 className="motion-safe:animate-spin" />}{t('End room')}
                </Button>
              </AlertDialogTrigger>
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>{t('End this room?')}</AlertDialogTitle>
                  <AlertDialogDescription>{t('Everyone leaves and the room closes.')}</AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel>{t('Cancel')}</AlertDialogCancel>
                  <AlertDialogAction className="bg-destructive text-white hover:bg-destructive/90" onClick={() => void end()}>{t('End room')}</AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
          )}
          <div className="ms-auto">
            {me?.speaker ? (
              <Button size="icon" className="size-12 rounded-full" variant={me.micOn ? 'default' : 'secondary'} aria-label={t('Microphone')}
                aria-pressed={me.micOn} onClick={() => void toggleMicrophone(!me.micOn)}>
                {me.micOn ? <Mic className="size-5" /> : <MicOff className="size-5" />}
              </Button>
            ) : me && (
              <Button className="h-12 rounded-full px-5" variant={me.hand ? 'default' : 'secondary'} onClick={() => raiseHand(!me.hand)}>
                <Hand className="size-5" />{me.hand ? t('Lower hand') : t('Raise hand')}
              </Button>
            )}
          </div>
        </div>
      </footer>

      <Dialog open={inviting} onOpenChange={setInviting}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('Invite people')}</DialogTitle>
            <DialogDescription>{t('Anyone with the link can listen.')}</DialogDescription>
          </DialogHeader>
          <DialogBody><MeetingInvitation link={audioRoomLink(slug)} canSend={!!user} shareToSocial={!!user} /></DialogBody>
        </DialogContent>
      </Dialog>
    </main>
  );
}

/** Someone in the room. The host can bring them on stage, send them back, mute or remove them. */
function PersonTile({ person, manage, large }: { person: RoomPerson; manage: boolean; large: boolean }) {
  const navigate = useNavigate();
  const size = large ? 'size-16 sm:size-20' : 'size-12 sm:size-14';
  const role = [person.host ? t('Host') : person.speaker ? t('Speaker') : '', person.isLocal ? t('You') : ''].filter(Boolean).join(' · ');
  const face = (
    <>
      <span className="relative">
        <span className={cn('block rounded-full ring-offset-2 ring-offset-background transition-shadow motion-reduce:transition-none',
          person.speaking ? 'ring-4 ring-primary' : 'ring-0')}>
          <Face person={person} className={size} />
        </span>
        {person.speaker && !person.micOn && (
          <span aria-hidden="true" className="absolute -end-1 -bottom-1 grid size-6 place-items-center rounded-full bg-card text-muted-foreground shadow-sm ring-1 ring-border">
            <MicOff className="size-3.5" />
          </span>
        )}
        {person.hand && (
          <span aria-hidden="true" className="absolute -end-1 -top-1 grid size-6 place-items-center rounded-full bg-amber-400 text-amber-950 shadow-sm">
            <Hand className="size-3.5" />
          </span>
        )}
      </span>
      <span className="mt-2 block w-full truncate text-center text-sm font-medium">
        {person.pubkey ? <AuthorName pubkey={person.pubkey} /> : <span dir="auto">{person.name}</span>}
      </span>
      {role && <span className="block text-xs text-muted-foreground">{role}</span>}
      {/* Read after the name, as the badges on the picture show it. */}
      {(person.hand || (person.speaker && !person.micOn)) && (
        <span className="sr-only">{person.hand ? t('Hand raised') : t('Muted')}</span>
      )}
    </>
  );
  const tile = 'flex w-full flex-col items-center rounded-2xl p-2';
  const profile = person.pubkey ? '/' + nip19.npubEncode(person.pubkey) : undefined;
  const canManage = manage && !person.isLocal;
  if (!profile && !canManage) return <div className={tile}>{face}</div>;

  const act = async (action: () => Promise<unknown>, failed: string) => {
    try {
      await action();
    } catch (error) {
      toast({ title: failed, description: meetingError(error), variant: 'destructive' });
    }
  };
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button type="button" className={cn(tile, 'outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring')}>{face}</button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="center" className="min-w-48">
        {profile && <DropdownMenuItem onSelect={() => void navigate(profile)}><UserRound />{t('View profile')}</DropdownMenuItem>}
        {canManage && (
          <>
            {profile && <DropdownMenuSeparator />}
            {!person.speaker && (
              <DropdownMenuItem onSelect={() => void act(() => setSpeaker(person.identity, true), t("Couldn't invite them to speak"))}>
                <Mic />{t('Invite to speak')}
              </DropdownMenuItem>
            )}
            {person.speaker && !person.host && (
              <DropdownMenuItem onSelect={() => void act(() => setSpeaker(person.identity, false), t("Couldn't move them"))}>
                <Headphones />{t('Move to listeners')}
              </DropdownMenuItem>
            )}
            {person.speaker && person.micOn && (
              <DropdownMenuItem onSelect={() => void act(() => muteSpeaker(person.identity), t("Couldn't mute them"))}>
                <MicOff />{t('Mute')}
              </DropdownMenuItem>
            )}
            {!person.host && (
              <DropdownMenuItem variant="destructive" onSelect={() => void act(() => removeFromRoom(person.identity), t("Couldn't remove them"))}>
                <UserMinus />{t('Remove from room')}
              </DropdownMenuItem>
            )}
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/* ---------- away from the room's page ---------- */

/** The room in a small player over the rest of the app; a tap on it opens the room again. */
function MiniPlayer({ slug, room }: { slug: string; room: AudioRoomState }) {
  const ref = useRef<HTMLDivElement>(null);
  const tile = useFloatingTile(ref);
  const navigate = useNavigate();
  const me = room.me;
  const speakers = room.people.filter((person) => person.speaker).slice(0, 4);
  const round = 'size-9 rounded-full bg-white/15 text-white hover:bg-white/25 hover:text-white focus-visible:ring-white/60';

  return (
    <div ref={ref} role="region" aria-label={t('Audio room')} onPointerDown={tile.onPointerDown}
      className={cn(tile.className, 'aspect-auto w-64 p-3 sm:aspect-auto sm:w-72')}>
      <button type="button" onClick={() => void navigate(audioRoomPath(slug))}
        className="flex w-full items-center gap-3 rounded-xl text-start outline-none focus-visible:ring-2 focus-visible:ring-white/60">
        <span className="grid size-10 shrink-0 place-items-center rounded-full bg-primary text-primary-foreground">
          <AudioLines aria-hidden="true" className="size-5" />
        </span>
        <span className="min-w-0 flex-1">
          <span dir="auto" className="block truncate font-semibold">{room.title || t('Audio room')}</span>
          <span className="block text-xs text-white/75">
            {room.phase === 'joining' ? t('Joining…') : room.reconnecting ? t('Reconnecting…') : tf('{count} here', { count: room.people.length })}
          </span>
        </span>
      </button>
      <div className="mt-3 flex items-center gap-2">
        <div aria-hidden="true" className="flex -space-x-2 rtl:space-x-reverse">
          {speakers.map((person) => (
            <span key={person.identity} className={cn('rounded-full ring-2', person.speaking ? 'ring-primary' : 'ring-stone-900')}>
              <Face person={person} className="size-8" />
            </span>
          ))}
        </div>
        <div className="ms-auto flex items-center gap-1.5">
          {room.muted && (
            <Button size="icon" variant="ghost" className={round} aria-label={t('Tap to listen')} onClick={() => void playAudioRoom()}><Volume2 /></Button>
          )}
          {me?.speaker ? (
            <Button size="icon" variant="ghost" aria-label={t('Microphone')} aria-pressed={me.micOn}
              className={cn(round, me.micOn && 'bg-primary text-primary-foreground hover:bg-primary/90 hover:text-primary-foreground')}
              onClick={() => void toggleMicrophone(!me.micOn)}>
              {me.micOn ? <Mic /> : <MicOff />}
            </Button>
          ) : me && (
            <Button size="icon" variant="ghost" aria-label={me.hand ? t('Lower hand') : t('Raise hand')}
              className={cn(round, me.hand && 'bg-amber-400 text-amber-950 hover:bg-amber-300 hover:text-amber-950')}
              onClick={() => raiseHand(!me.hand)}>
              <Hand />
            </Button>
          )}
          <Button size="icon" variant="destructive" className="size-9 rounded-full" aria-label={t('Leave')} onClick={leaveAudioRoom}>
            <PhoneOff />
          </Button>
        </div>
      </div>
    </div>
  );
}
