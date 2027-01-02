import { ScrollArea } from '@/components/ui/scroll-area';
import { useState, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { ConnectionState, MediaDeviceFailure, Track, type Room } from 'livekit-client';
import { AudioLines, Captions, Ellipsis, Loader2, Mic, MicOff, MonitorUp, Play, ScreenShareOff, Settings2, Sparkles, Video, VideoOff, Volume2, VolumeX } from 'lucide-react';
import { CaptionChoices } from '@/components/calls/CaptionsOverlay';
import { DeviceSettings, type DeviceToggle } from '@/components/calls/DeviceSettings';
import { EffectsPanel } from '@/components/calls/EffectsPanel';
import { SoundOutput } from '@/components/calls/SoundOutput';
import { useChatSettings } from '@/hooks/useChatSettings';
import { videoEffectsProcessor } from '@/lib/calls/effects/attach';
import { supportsLiveCaptions, supportsNoiseFilter, supportsVideoEffects } from '@/lib/calls/support';
import { hasVideoEffects } from '@/lib/calls/videoEffects';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from '@/components/ui/popover';
import { Sheet, SheetBody, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger } from '@/components/ui/sheet';
import { SCREEN_CODEC } from '@/lib/meetings/videoCodec';
import { cn } from '@/lib/utils';
import { MeetingAudio } from './MeetingTracks';
import type { useMeetingMedia } from './useMeetingMedia';

import { t } from '@/lib/i18n';
type Capture = 'microphone' | 'camera' | 'screen';
type Media = ReturnType<typeof useMeetingMedia>;

function captureError(device: Capture, error: unknown) {
  const failure = error instanceof Error ? MediaDeviceFailure.getFailure(error) : undefined;
  if (device === 'screen') {
    return failure === MediaDeviceFailure.PermissionDenied ? t('Screen sharing was canceled or blocked.') : t('Could not change screen sharing. Try again.');
  }
  if (failure === MediaDeviceFailure.PermissionDenied) return device === 'camera' ? t('Allow camera access in your browser and try again.') : t('Allow microphone access in your browser and try again.');
  if (failure === MediaDeviceFailure.NotFound) return device === 'camera' ? t('Connect a camera and try again.') : t('Connect a microphone and try again.');
  if (failure === MediaDeviceFailure.DeviceInUse) return device === 'camera' ? t('Your camera is busy. Close the other app using it and try again.') : t('Your microphone is busy. Close the other app using it and try again.');
  return device === 'camera' ? t('Could not change the camera. Try again.') : t('Could not change the microphone. Try again.');
}

function Control({ label, action, active, disabled, pending, onClick, children }: {
  label: string; action: string; active: boolean; disabled?: boolean; pending?: boolean;
  onClick: () => void; children: ReactNode;
}) {
  return (
    <Button type="button" variant="ghost" aria-label={label} title={action} aria-pressed={active}
      disabled={disabled || pending} aria-busy={pending || undefined} onClick={onClick}
      className={cn('h-14 min-w-0 flex-1 flex-col gap-1 rounded-xl px-1 text-xs sm:max-w-24',
        active ? 'bg-accent text-accent-foreground' : 'bg-muted text-muted-foreground')}>
      {pending ? <Loader2 aria-hidden="true" className="size-5 motion-safe:animate-spin" /> : children}
      {label}
    </Button>
  );
}

type DeviceKind = 'audioinput' | 'videoinput';

/** Microphone and camera, changed while the meeting goes on. */
function MeetingDevices({ room }: { room: Room }) {
  const [open, setOpen] = useState(false);
  const { settings: { noiseRemoval, liveCaptions }, updateSettings } = useChatSettings();
  const local = room.localParticipant;
  const inUse = (kind: DeviceKind) => {
    const source = kind === 'audioinput' ? Track.Source.Microphone : Track.Source.Camera;
    const track = local.getTrackPublication(source)?.track?.mediaStreamTrack;
    return room.getActiveDevice(kind) || track?.getSettings().deviceId || '';
  };
  const route = (kind: DeviceKind) => ({
    current: inUse(kind),
    track: kind === 'audioinput' ? local.getTrackPublication(Track.Source.Microphone)?.track?.mediaStreamTrack : undefined,
    choose: async (deviceId: string) => {
      if (!await room.switchActiveDevice(kind, deviceId, true)) throw new Error('Device unavailable');
    },
  });
  const toggles: DeviceToggle[] = [
    ...(supportsNoiseFilter() ? [{
      label: t('Noise removal'), description: t('Keeps only your voice'), icon: <AudioLines />, checked: noiseRemoval,
      onChange: (on: boolean) => updateSettings({ noiseRemoval: on }),
    }] : []),
    ...(supportsLiveCaptions() ? [{
      label: t('Live captions'), description: t('Written on this device'), icon: <Captions />, checked: liveCaptions,
      onChange: (on: boolean) => updateSettings({ liveCaptions: on }),
      detail: <CaptionChoices />,
    }] : []),
  ];
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button type="button" variant="ghost" aria-label={t('Devices')} title={t('Camera and microphone')}
          className="h-14 min-w-0 flex-1 flex-col gap-1 rounded-xl bg-muted px-1 text-xs text-muted-foreground sm:max-w-24">
          <Settings2 className="size-5" />
          {t('Devices')}
        </Button>
      </PopoverTrigger>
      <PopoverContent side="top" sideOffset={8} collisionPadding={12} aria-label={t('Devices')} className="w-80 max-w-[calc(100vw-1.5rem)]">
        <ScrollArea className="max-h-[65dvh]">
          <PopoverTitle className="mb-3">{t('Devices')}</PopoverTitle>
          {open && <DeviceSettings microphone={route('audioinput')} camera={route('videoinput')} soundHint toggles={toggles} />}
        </ScrollArea>
      </PopoverContent>
    </Popover>
  );
}

/** Loudspeaker, ear or another device for the meeting's sound. */
function MeetingSound({ room, media }: { room: Room; media: Media }) {
  const local = room.localParticipant;
  const microphone = () => local.getTrackPublication(Track.Source.Microphone)?.track;
  const choose = (kind: 'audioinput' | 'audiooutput') => async (deviceId: string) => {
    if (!await room.switchActiveDevice(kind, deviceId, true)) throw new Error('Device unavailable');
  };
  return (
    <SoundOutput look="meeting" voice={false} muted={!media.local.micEnabled}
      active={media.connection === ConnectionState.Connected && room.name}
      input={() => microphone() && (room.getActiveDevice('audioinput') || microphone()?.mediaStreamTrack.getSettings().deviceId || '')}
      chooseInput={choose('audioinput')} output={() => room.getActiveDevice('audiooutput') ?? ''} chooseOutput={choose('audiooutput')} />
  );
}

/** Background, touch up, look and things to wear on your camera, while the meeting goes on. */
function MeetingEffects() {
  const { settings: { videoEffects }, updateSettings } = useChatSettings();
  const on = hasVideoEffects(videoEffects);
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button type="button" variant="ghost" aria-label={t('Effects')} title={t('Effects')} aria-pressed={on}
          className={cn('h-14 min-w-0 flex-1 flex-col gap-1 rounded-xl px-1 text-xs sm:max-w-24',
            on ? 'bg-accent text-accent-foreground' : 'bg-muted text-muted-foreground')}>
          <Sparkles className="size-5" />
          {t('Effects')}
        </Button>
      </PopoverTrigger>
      <PopoverContent side="top" sideOffset={8} collisionPadding={12} aria-label={t('Effects')} className="w-88 max-w-[calc(100vw-1.5rem)]">
        <ScrollArea className="max-h-[65dvh]">
          <PopoverTitle className="mb-3">{t('Effects')}</PopoverTitle>
          <EffectsPanel effects={videoEffects} onChange={next => updateSettings({ videoEffects: next })} />
        </ScrollArea>
      </PopoverContent>
    </Popover>
  );
}

export function MeetingControls({ room, media, react, leave, compact = false, viewSlot }: {
  room: Room; media: Media; leave: ReactNode;
  /** Reactions and the raised hand. */
  react?: ReactNode;
  /** On a phone: Mic, Camera, React, More and Leave; the rest waits in the More sheet. */
  compact?: boolean;
  /** Told the element in the More sheet where the stage draws its view choices. */
  viewSlot?: (element: HTMLElement | null) => void;
}) {
  const { settings: { videoEffects } } = useChatSettings();
  const [pending, setPending] = useState<Capture>();
  const [error, setError] = useState('');
  const [sound, setSound] = useState(true);
  const [startingPlayback, setStartingPlayback] = useState(false);
  const disabled = media.connection !== ConnectionState.Connected || !!pending;
  const soundPlaying = sound && media.canPlayAudio;
  const local = room.localParticipant;

  async function toggle(device: Capture) {
    if (disabled || room.state !== ConnectionState.Connected) return;
    setError('');
    setPending(device);
    try {
      if (device === 'microphone') await local.setMicrophoneEnabled(!local.isMicrophoneEnabled);
      if (device === 'camera') {
        // A camera opened with its effects already on: not one frame goes out without them.
        if (local.isCameraEnabled) await local.setCameraEnabled(false);
        else await local.setCameraEnabled(true, { processor: await videoEffectsProcessor(videoEffects) });
      }
      if (device === 'screen') {
        if (!local.isScreenShareEnabled && !navigator.mediaDevices?.getDisplayMedia) {
          setError(t('This browser can view shared screens. To share yours, use a browser that supports screen capture.'));
          return;
        }
        await local.setScreenShareEnabled(!local.isScreenShareEnabled, { audio: true }, { videoCodec: SCREEN_CODEC });
      }
    } catch (cause) {
      setError(captureError(device, cause));
    } finally {
      setPending(undefined);
    }
  }

  async function playback(audio: boolean) {
    setError('');
    if (audio && soundPlaying) {
      setSound(false);
      return;
    }
    setStartingPlayback(true);
    try {
      if (audio) {
        // Attach remote audio before startAudio plays the elements in this user gesture.
        if (!sound) flushSync(() => setSound(true));
        await room.startAudio();
      } else {
        await room.startVideo();
      }
    } catch {
      setError(audio ? t('Could not start audio playback. Try again.') : t('Could not start video playback. Try again.'));
    } finally {
      setStartingPlayback(false);
    }
  }

  const mic = (
    <Control label={t('Mic')} action={media.local.micEnabled ? t('Mute microphone') : t('Unmute microphone')} active={media.local.micEnabled}
      pending={pending === 'microphone'} disabled={disabled} onClick={() => void toggle('microphone')}>
      {media.local.micEnabled ? <Mic className="size-5" /> : <MicOff className="size-5" />}
    </Control>
  );
  const camera = (
    <Control label={t('Camera')} action={media.local.cameraEnabled ? t('Turn camera off') : t('Turn camera on')} active={media.local.cameraEnabled}
      pending={pending === 'camera'} disabled={disabled} onClick={() => void toggle('camera')}>
      {media.local.cameraEnabled ? <Video className="size-5" /> : <VideoOff className="size-5" />}
    </Control>
  );
  const effects = media.local.cameraEnabled && supportsVideoEffects() && <MeetingEffects />;
  // Phones can't share their screen from a browser: no button that only says so.
  const share = (media.local.sharing || !!navigator.mediaDevices?.getDisplayMedia) && (
    <Control label={t('Share')} action={media.local.sharing ? t('Stop sharing screen') : t('Share screen')} active={media.local.sharing}
      pending={pending === 'screen'} disabled={disabled} onClick={() => void toggle('screen')}>
      {media.local.sharing ? <ScreenShareOff className="size-5" /> : <MonitorUp className="size-5" />}
    </Control>
  );
  const soundControl = (
    <Control label={t('Sound')} action={soundPlaying ? t('Mute room sound') : t('Play room sound')} active={soundPlaying}
      disabled={startingPlayback} onClick={() => void playback(true)}>
      {soundPlaying ? <Volume2 className="size-5" /> : <VolumeX className="size-5" />}
    </Control>
  );

  return (
    <div className="shrink-0 border-t bg-card p-2 sm:p-3">
      {sound && media.audio.map(({ sid, track }) => <MeetingAudio key={sid} track={track} />)}
      {sound && !media.canPlayAudio && <p role="status" className="mb-2 text-center text-sm text-muted-foreground">{t('Tap Sound to hear the room.')}</p>}
      {!media.canPlayVideo && (
        <div className="mb-2 text-center">
          <Button type="button" variant="outline" disabled={startingPlayback} onClick={() => void playback(false)}>
            <Play /> {t('Resume video playback')}
          </Button>
        </div>
      )}
      {error && <p role="alert" className="mb-2 px-2 text-sm text-destructive">{error}</p>}
      <div role="group" aria-label={t('Meeting controls')}
        className="flex items-center justify-center gap-1 max-[24rem]:gap-0.5 max-[24rem]:*:text-[0.6875rem] sm:gap-2">
        {mic}
        {camera}
        {!compact && effects}
        {!compact && share}
        {react}
        <MeetingSound room={room} media={media} />
        {/* On a phone Sound lives under More, except while the room is silent: then it is one tap away. */}
        {(!compact || !soundPlaying) && soundControl}
        {!compact && <MeetingDevices room={room} />}
        {compact && (
          <Sheet>
            <SheetTrigger asChild>
              <Button type="button" variant="ghost" aria-label={t('More')} title={t('More')}
                className="h-14 min-w-0 flex-1 flex-col gap-1 rounded-xl bg-muted px-1 text-xs text-muted-foreground sm:max-w-24">
                <Ellipsis className="size-5" />
                {t('More')}
              </Button>
            </SheetTrigger>
            <SheetContent side="bottom" className="gap-0 rounded-t-3xl pb-[var(--safe-bottom)]">
              <SheetHeader>
                <SheetTitle>{t('More')}</SheetTitle>
                <SheetDescription className="sr-only">{t('Meeting controls')}</SheetDescription>
              </SheetHeader>
              <SheetBody className="space-y-4 px-4 pb-4">
                <div role="group" aria-label={t('Meeting controls')} className="flex items-center gap-2">
                  {effects}
                  {share}
                  {soundControl}
                  <MeetingDevices room={room} />
                </div>
                <div ref={viewSlot} />
              </SheetBody>
            </SheetContent>
          </Sheet>
        )}
        {leave}
      </div>
    </div>
  );
}
