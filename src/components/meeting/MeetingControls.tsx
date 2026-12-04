import { useState, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { ConnectionState, MediaDeviceFailure, type Room } from 'livekit-client';
import { Loader2, Mic, MicOff, MonitorUp, Play, ScreenShareOff, Video, VideoOff, Volume2, VolumeX } from 'lucide-react';
import { Button } from '@/components/ui/button';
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

export function MeetingControls({ room, media, leave }: { room: Room; media: Media; leave: ReactNode }) {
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
      if (device === 'camera') await local.setCameraEnabled(!local.isCameraEnabled);
      if (device === 'screen') {
        if (!local.isScreenShareEnabled && !navigator.mediaDevices?.getDisplayMedia) {
          setError(t('This browser can view shared screens. To share yours, use a browser that supports screen capture.'));
          return;
        }
        await local.setScreenShareEnabled(!local.isScreenShareEnabled, { audio: true });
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

  return (
    <div className="border-t bg-card p-2 sm:p-3">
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
      <div role="group" aria-label={t('Meeting controls')} className="flex items-center justify-center gap-1 sm:gap-2">
        <Control label={t('Mic')} action={media.local.micEnabled ? t('Mute microphone') : t('Unmute microphone')} active={media.local.micEnabled}
          pending={pending === 'microphone'} disabled={disabled} onClick={() => void toggle('microphone')}>
          {media.local.micEnabled ? <Mic className="size-5" /> : <MicOff className="size-5" />}
        </Control>
        <Control label={t('Camera')} action={media.local.cameraEnabled ? t('Turn camera off') : t('Turn camera on')} active={media.local.cameraEnabled}
          pending={pending === 'camera'} disabled={disabled} onClick={() => void toggle('camera')}>
          {media.local.cameraEnabled ? <Video className="size-5" /> : <VideoOff className="size-5" />}
        </Control>
        <Control label={t('Share')} action={media.local.sharing ? t('Stop sharing screen') : t('Share screen')} active={media.local.sharing}
          pending={pending === 'screen'} disabled={disabled} onClick={() => void toggle('screen')}>
          {media.local.sharing ? <ScreenShareOff className="size-5" /> : <MonitorUp className="size-5" />}
        </Control>
        <Control label={t('Sound')} action={soundPlaying ? t('Mute room sound') : t('Play room sound')} active={soundPlaying}
          disabled={startingPlayback} onClick={() => void playback(true)}>
          {soundPlaying ? <Volume2 className="size-5" /> : <VolumeX className="size-5" />}
        </Control>
        {leave}
      </div>
    </div>
  );
}
