import { useCallback, useEffect, useId, useState, type ReactNode } from 'react';
import { ConnectionState, Track, type Room } from 'livekit-client';
import { Check, ChevronDown, Link2, Loader2, MessagesSquare, PhoneOff, PictureInPicture2, Users, X } from 'lucide-react';
import { BeeMark } from '@/components/brand/Brand';
import { PipButton } from '@/components/calls/PipTile';
import { SystemPip } from '@/components/calls/SystemPip';
import { CaptionsOverlay } from '@/components/calls/CaptionsOverlay';
import { useLiveCaptions } from '@/components/calls/useLiveCaptions';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { useChatSettings } from '@/hooks/useChatSettings';
import { useIsMobile } from '@/hooks/useIsMobile';
import { useSystemPip } from '@/hooks/useSystemPip';
import { weakLink } from '@/lib/calls/linkQuality';
import { supportsLiveCaptions } from '@/lib/calls/support';
import { captionLanguage } from '@/lib/captions/languages';
import { cn } from '@/lib/utils';
import { GroupRinging } from './GroupRinging';
import { AddToCall } from './AddToCall';
import { MeetingCollaboration } from './MeetingCollaboration';
import { MeetingControls } from './MeetingControls';
import { MeetingGallery } from './MeetingGallery';
import { MeetingPip, MeetingPipView } from './MeetingPip';
import { BreakoutBadge, BreakoutButton, BreakoutNotices } from './MeetingBreakout';
import { HandsBadge, ReactButton, ReactionNotices } from './MeetingReactions';
import { RecordButton, RecordingBadge, RecordingReady } from './MeetingRecording';
import { SaveTranscript, TranscriptButton } from './MeetingTranscript';
import { roomOf, useBreakoutRooms } from './useBreakoutRooms';
import { useMeetingFocusFullscreen } from './useMeetingFocusFullscreen';
import { loudestSpeaker, useMeetingMedia, useMeetingSpeaker } from './useMeetingMedia';
import { ScreenMarksContext, useScreenMarks } from './screenMarks';
import { ReactionsContext, useMeetingReactions } from './useMeetingReactions';
import { useMeetingRecording } from './useMeetingRecording';
import { useMeetingTranscript } from './useMeetingTranscript';

import { PageHeader } from '@/components/PageHeader';
import { t, tf } from '@/lib/i18n';
const connectionLabels: Record<ConnectionState, string> = {
  [ConnectionState.Connected]: t('Connected'),
  [ConnectionState.Connecting]: t('Connecting'),
  [ConnectionState.Reconnecting]: t('Reconnecting'),
  [ConnectionState.SignalReconnecting]: t('Reconnecting'),
  [ConnectionState.Disconnected]: t('Disconnected'),
};

function ConfirmExit({ end = false, trigger, extra, onConfirm }: {
  end?: boolean; trigger?: ReactNode; onConfirm: () => void | Promise<void>;
  /** One more thing to do before going, such as saving the transcript. */
  extra?: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const action = end ? t('End for everyone') : t('Leave meeting');
  async function confirm() {
    if (pending) return;
    setPending(true);
    setError('');
    try {
      await onConfirm();
      setOpen(false);
    } catch {
      setError(end ? t('Could not end the meeting. Try again.') : t('Could not leave the meeting. Try again.'));
    } finally {
      setPending(false);
    }
  }
  return (
    <AlertDialog open={open} onOpenChange={next => {
      if (!pending) { setOpen(next); setError(''); }
    }}>
      <AlertDialogTrigger asChild>
        {trigger ?? (end ? (
          <Button type="button" variant="outline" className="h-11 rounded-xl text-red-700 max-sm:w-11 max-sm:has-[>svg]:px-0 dark:text-red-300">
            <PhoneOff aria-hidden="true" /><span className="max-sm:sr-only">{t('End for everyone')}</span>
          </Button>
        ) : (
          <Button type="button" variant="destructive" aria-label={t('Leave meeting')}
            className="h-14 min-w-0 flex-1 flex-col gap-1 rounded-xl px-1 text-xs sm:max-w-24">
            <PhoneOff className="size-5" /> {t('Leave')}
          </Button>
        ))}
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{end ? t('End this meeting for everyone?') : t('Leave this meeting?')}</AlertDialogTitle>
          <AlertDialogDescription>
            {end ? t('Everyone in the room will be disconnected.') : t('You’ll disconnect. Other participants can stay in the room.')}
          </AlertDialogDescription>
        </AlertDialogHeader>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <AlertDialogFooter>
          {extra && <div className="flex sm:me-auto">{extra}</div>}
          <AlertDialogCancel disabled={pending}>{t('Stay in meeting')}</AlertDialogCancel>
          <AlertDialogAction variant="destructive" disabled={pending} onClick={event => {
            event.preventDefault();
            void confirm();
          }}>
            {pending && <Loader2 className="motion-safe:animate-spin" />} {action}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

function CopyInvite({ link }: { link: string }) {
  const [status, setStatus] = useState<'ready' | 'copied' | 'manual'>('ready');
  useEffect(() => {
    if (status !== 'copied') return;
    const timer = window.setTimeout(() => setStatus('ready'), 2500);
    return () => window.clearTimeout(timer);
  }, [status]);
  async function copy() {
    try {
      await navigator.clipboard.writeText(link);
      setStatus('copied');
    } catch {
      setStatus('manual');
    }
  }
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-2">
      <Button type="button" disabled={!link} onClick={() => void copy()} className="h-11 rounded-xl max-sm:w-11 max-sm:has-[>svg]:px-0">
        {status === 'copied' ? <Check /> : <Link2 />}
        <span aria-live="polite" className="max-sm:sr-only">{status === 'copied' ? t('Invite copied') : t('Copy invite')}</span>
      </Button>
      {status === 'manual' && (
        <label className="grid min-w-0 gap-1 text-xs text-muted-foreground">
          {t('Copy this invite link')}
          <input readOnly value={link} onFocus={event => event.currentTarget.select()}
            className="h-10 w-44 max-w-full rounded-lg border bg-background px-2 text-base text-foreground" />
        </label>
      )}
    </div>
  );
}

export function MeetingRoom({ room, title, link, isHost, hostControls, minimized, groupRoom, onMinimize, onExpand, onLeave, onEnd }: {
  room: Room; title: string; link: string; isHost: boolean; onLeave: () => void; onEnd: () => Promise<void>;
  hostControls?: ReactNode;
  /** Shrunk to a small window while the person is elsewhere in the app. */
  minimized: boolean;
  /** The meeting is a group's call: shows who is being called. */
  groupRoom?: string;
  onMinimize: () => void;
  onExpand: () => void;
}) {
  const media = useMeetingMedia(room);
  const everyone = [media.local, ...media.remotes];
  const weakNetwork = media.connection === ConnectionState.Connected && weakLink(media.local.quality);
  const { rooms: breakouts, plan } = useBreakoutRooms(room);
  // In a breakout room, only its people are on the stage, in the small window and in chat.
  const myRoom = roomOf(plan, media.local.identity);
  const shown = plan.rooms ? {
    ...media,
    remotes: media.remotes.filter(person => roomOf(plan, person.identity) === myRoom),
    audio: media.audio.filter(track => roomOf(plan, track.identity) === myRoom),
  } : media;
  const people = [shown.local, ...shown.remotes];
  const speaker = useMeetingSpeaker(shown.remotes, media.speakers);
  const audience = plan.rooms ? shown.remotes.map(person => person.identity) : undefined;
  const { session: reactions, state: reacted } = useMeetingReactions(room, audience);
  const marks = useScreenMarks(room, audience);
  const here = new Set(people.map(person => person.identity));
  const onStage = {
    hands: reacted.hands.filter(hand => here.has(hand.identity)),
    reactions: reacted.reactions.filter(reaction => here.has(reaction.identity)),
  };
  const [focused, setFocused] = useState(false);
  const [panelOpen, setPanelOpen] = useState(false);
  // Chat lines and files that arrived while the collaboration panel was not on screen.
  const [unread, setUnread] = useState(0);
  const countActivity = useCallback((count: number, visible: boolean) => setUnread(seen => visible ? 0 : seen + count), [setUnread]);
  const unseen = panelOpen ? 0 : unread;
  const panelId = useId();
  // On a phone the meeting is a call screen: a bar, the stage filling the rest, five controls.
  const phone = useIsMobile();
  const [viewSlot, setViewSlot] = useState<HTMLElement | null>(null);
  const display = useMeetingFocusFullscreen();
  const stageOnly = focused || display.fullscreen;
  useEffect(() => {
    if (minimized && document.fullscreenElement === document.documentElement) void document.exitFullscreen().catch(() => {});
  }, [minimized]);
  // On a computer the meeting can also float over other apps, like Google Meet's.
  const name = title || t('Meeting');
  const pip = useSystemPip({ live: true });
  const recording = useMeetingRecording(room, name, marks.paint);
  const recorded = recording.status === 'recording' || recording.others.length > 0;
  const pipStatus = media.connection === ConnectionState.Connected ? recorded ? t('Recording') : undefined : connectionLabels[media.connection];
  const { settings: { liveCaptions, captionLanguage: spoken, captionTranslate, callDataSaver } } = useChatSettings();
  const { transcript, add: write } = useMeetingTranscript(link, name);
  // Your own voice too, so the transcript has both sides of the talk.
  const mic = media.local.micEnabled ? room.localParticipant.getTrackPublication(Track.Source.Microphone)?.track?.mediaStreamTrack : undefined;
  const captions = useLiveCaptions({
    // Shrunk, nobody reads them: the model rests until the meeting is opened again.
    enabled: liveCaptions && supportsLiveCaptions() && !minimized && media.connection !== ConnectionState.Disconnected,
    language: captionLanguage(spoken), translate: captionTranslate, gpu: !callDataSaver,
    tracks: [...(mic ? [mic] : []), ...shown.audio.map(({ track }) => track.mediaStreamTrack)],
    speaking: loudestSpeaker(people, media.speakers)?.name, onFinal: write,
  });
  const keep = transcript && <SaveTranscript transcript={transcript} className="w-full sm:w-auto" />;
  return (<ScreenMarksContext value={marks}>
    {/* Kept while shrunk, hidden, so the room's sound, chat and files carry on. */}
    <main className={cn('safe-sides min-h-dvh bg-background text-foreground max-md:min-h-0', minimized && 'hidden')}>
      <div className={cn('mx-auto grid grid-cols-1',
        display.fullscreen ? 'h-[calc(100dvh-var(--mobile-nav-height))] grid-rows-[minmax(0,1fr)] pt-[var(--safe-top)] md:pb-[var(--safe-bottom)]'
          : 'max-w-screen-2xl gap-4 px-3 pt-4 md:pt-[max(1rem,var(--safe-top))] pb-[max(1rem,var(--safe-bottom))] sm:px-6 lg:h-dvh lg:min-h-[28rem] lg:grid-rows-[auto_minmax(0,1fr)] lg:gap-6 lg:px-8',
        // Phone: exactly the screen between the header, which is outside the page there, and the app's bottom bar.
        !display.fullscreen && 'max-md:absolute max-md:inset-x-0 max-md:top-0 max-md:bottom-[var(--mobile-nav-height)] max-md:grid-rows-[minmax(0,1fr)] max-md:gap-0 max-md:p-0!')}>
        <PageHeader className={cn('flex shrink-0 flex-wrap items-center justify-between gap-4 max-md:gap-x-2 max-md:gap-y-1 max-md:px-2 max-md:pt-[max(0.25rem,var(--safe-top))] max-md:pb-1',
          (minimized || display.fullscreen) && 'hidden')}>
          {/* The host has more buttons than fit beside the name on a phone: they get a row of their own. */}
          <div className={cn('flex min-w-0 max-w-full items-center gap-3 max-md:flex-1 max-md:gap-1', (isHost || groupRoom) && 'max-md:basis-full')}>
            <Button type="button" variant="ghost" size="icon" aria-label={t('Minimize meeting')} title={t('Minimize meeting')}
              className="size-11 shrink-0 rounded-full" onClick={onMinimize}>
              <ChevronDown aria-hidden="true" className="size-6" />
            </Button>
            {pip.supported && (
              <Button type="button" variant="ghost" size="icon" aria-label={t('Picture in picture')} title={t('Picture in picture')}
                className="size-11 shrink-0 rounded-full" onClick={() => { void pip.open(); onMinimize(); }}>
                <PictureInPicture2 aria-hidden="true" className="size-5" />
              </Button>
            )}
            <div className="grid size-12 shrink-0 place-items-center rounded-2xl border border-honey/40 bg-accent max-md:hidden sm:size-16">
              <BeeMark className="size-9 sm:size-12" />
            </div>
            <div className="min-w-0 max-md:flex-1">
              <h1 dir="auto" className="truncate font-display text-2xl font-bold tracking-tight max-md:text-lg! max-md:leading-6! sm:text-4xl lg:text-[2.5rem]">{title || t('Meeting')}</h1>
              <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-muted-foreground max-md:mt-0 max-md:flex-nowrap max-md:gap-x-3 max-md:text-xs max-md:whitespace-nowrap">
                <span role="status" className="inline-flex items-center gap-2">
                  <span aria-hidden="true" className={cn('size-2 rounded-full bg-amber-500',
                    media.connection === ConnectionState.Connected && !weakNetwork && 'bg-emerald-600',
                    media.connection === ConnectionState.Disconnected && 'bg-red-600')} />
                  {weakNetwork ? t('Your network is weak') : connectionLabels[media.connection]}
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <Users className="size-4" aria-hidden="true" /> {everyone.length === 1 ? t('1 participant') : tf('{n} participants', { n: everyone.length })}
                </span>
              </div>
            </div>
            {phone && (
              <Button type="button" variant="ghost" size="icon" aria-expanded={panelOpen} aria-controls={panelId}
                aria-label={unseen ? tf('Collaboration, {n} new', { n: unseen }) : t('Collaboration')} title={t('Collaboration')}
                className="relative size-11 shrink-0 rounded-full" onClick={() => { setPanelOpen(true); setUnread(0); }}>
                <MessagesSquare aria-hidden="true" className="size-5" />
                {unseen > 0 && <span aria-hidden="true" className="absolute end-0 top-0 min-w-5 rounded-full bg-primary px-1 text-center text-[11px] leading-5 font-bold text-primary-foreground tabular-nums">{unseen > 99 ? '99+' : unseen}</span>}
              </Button>
            )}
          </div>
          <div role="group" aria-label={t('Meeting actions')} className="flex min-w-0 max-w-full flex-wrap items-center gap-2 max-md:ps-1">
            <CopyInvite key={link} link={link} />
            {groupRoom && <AddToCall room={groupRoom} count={everyone.length} />}
            {transcript && <TranscriptButton transcript={transcript} />}
            {isHost && <BreakoutButton rooms={breakouts} plan={plan} room={room} everyone={everyone}
              blocked={recording.status !== 'idle' || recording.others.length > 0} />}
            {isHost && <RecordButton recording={recording} blocked={plan.rooms > 0} />}
            {isHost && hostControls}
            {isHost && <ConfirmExit end onConfirm={onEnd} extra={keep} />}
          </div>
        </PageHeader>

        <div className={cn('grid min-h-0 min-w-0 grid-cols-1 gap-4 max-md:grid-rows-[minmax(0,1fr)] max-md:gap-0 lg:grid-rows-[minmax(0,1fr)] lg:gap-6',
          !stageOnly && 'lg:grid-cols-[minmax(0,1fr)_minmax(20rem,24rem)]')}>
          <section aria-label={t('Meeting stage')} className={cn('relative flex min-h-0 min-w-0 flex-col overflow-clip rounded-2xl border bg-card shadow-sm max-md:rounded-none max-md:border-x-0 max-md:border-b-0 max-md:shadow-none',
            display.fullscreen && 'rounded-none border-0')}>
            {groupRoom && <GroupRinging room={groupRoom} alone={media.remotes.length === 0} />}
            <RecordingBadge recording={recording} />
            <BreakoutBadge rooms={breakouts} plan={plan} room={room} />
            <ReactionsContext value={onStage}>
              <HandsBadge session={reactions} people={people} />
              <MeetingGallery people={people} speaker={speaker} focused={focused} onFocusChange={setFocused} display={display}
                compact={phone} viewSlot={viewSlot}>
                <CaptionsOverlay {...captions} className="absolute inset-x-3 bottom-3 z-10" />
              </MeetingGallery>
            </ReactionsContext>
            <MeetingControls room={room} media={shown} compact={phone} viewSlot={setViewSlot}
              react={<ReactButton session={reactions} handUp={reacted.handUp} />}
              leave={<ConfirmExit onConfirm={onLeave} extra={keep} />} />
          </section>
          {!stageOnly && !phone && <Button type="button" variant="outline" aria-expanded={panelOpen} aria-controls={panelId}
            aria-label={unseen ? tf('Collaboration, {n} new', { n: unseen }) : undefined}
            className="h-11 w-full justify-start lg:hidden" onClick={() => { setPanelOpen(open => !open); setUnread(0); }}>
            <MessagesSquare aria-hidden="true" /> {t('Collaboration')}
            {unseen > 0 && <span aria-hidden="true" className="rounded-full bg-primary px-2 text-xs font-bold text-primary-foreground tabular-nums">{unseen > 99 ? '99+' : unseen}</span>}
            <ChevronDown aria-hidden="true" className={cn('ms-auto', panelOpen && 'rotate-180')} />
          </Button>}
          {/* On a phone the panel opens over the whole screen and stays above the keyboard. */}
          <aside id={panelId} aria-label={t('Collaboration panel')} className={cn('min-h-0 min-w-0 flex-col',
            stageOnly && !(phone && panelOpen) ? 'hidden' : panelOpen ? 'flex' : 'hidden lg:flex',
            'max-md:fixed max-md:inset-x-0 max-md:top-[var(--visible-top,0px)] max-md:z-40 max-md:h-[var(--visible-height,100dvh)] max-md:bg-background max-md:pt-[var(--safe-top)]')}>
            {phone && (
              <div className="flex shrink-0 items-center justify-between border-b ps-4 pe-2">
                <h2 className="font-display text-lg font-bold">{t('Collaboration')}</h2>
                <Button type="button" variant="ghost" size="icon" aria-label={t('Close')} className="size-11 rounded-full" onClick={() => setPanelOpen(false)}>
                  <X aria-hidden="true" />
                </Button>
              </div>
            )}
            <MeetingCollaboration room={room} onActivity={countActivity} audience={audience} />
          </aside>
        </div>
      </div>
    </main>
    {pip.window ? (
      // Its own window is showing it: the small one in the app steps aside. Like Google
      // Meet's, it leaves at once: a confirmation would open back in the app, out of sight.
      <SystemPip window={pip.window} label={name}>
        <MeetingPipView room={room} media={shown} speaker={speaker} title={name} status={pipStatus}
          onExpand={() => { pip.close(); if (minimized) onExpand(); window.focus(); }}
          leave={<PipButton label={t('Leave meeting')} tone="danger" onClick={onLeave}><PhoneOff /></PipButton>} />
      </SystemPip>
    ) : minimized && <MeetingPip room={room} media={shown} speaker={speaker} title={name} onExpand={onExpand} status={pipStatus}
      leave={<ConfirmExit onConfirm={onLeave} extra={keep} trigger={<PipButton label={t('Leave meeting')} tone="danger"><PhoneOff /></PipButton>} />} />}
    <RecordingReady recording={recording} />
    <BreakoutNotices rooms={breakouts} />
    <ReactionNotices session={reactions} shown={people} />
  </ScreenMarksContext>);
}
