import { t } from '@/lib/i18n';
import { ConnectionState, MediaDeviceFailure, type Room } from 'livekit-client';

export type MeetingDeviceChoice = {
  microphone: boolean;
  camera: boolean;
  microphoneId?: string;
  cameraId?: string;
};

export type MeetingInput = 'microphone' | 'camera';

type PublishResult =
  | { status: 'off' }
  | { status: 'published' }
  | { status: 'failed'; message: string };

export function captureOptions(device: MeetingInput, deviceId?: string) {
  if (deviceId) return { deviceId: { exact: deviceId } };
  return device === 'camera' ? { facingMode: 'user' as const } : {};
}

export function deviceError(device: MeetingInput, cause: unknown) {
  if (cause instanceof Error) {
    if (cause.name === 'OverconstrainedError') return device === 'camera' ? t('Choose another camera. The selected device is unavailable.') : t('Choose another microphone. The selected device is unavailable.');
    switch (MediaDeviceFailure.getFailure(cause)) {
      case MediaDeviceFailure.PermissionDenied: return device === 'camera' ? t('Allow camera access in your browser settings, then try again.') : t('Allow microphone access in your browser settings, then try again.');
      case MediaDeviceFailure.NotFound: return device === 'camera' ? t('Connect a camera or choose another input.') : t('Connect a microphone or choose another input.');
      case MediaDeviceFailure.DeviceInUse: return device === 'camera' ? t('Your camera is busy. Close the other app using it and try again.') : t('Your microphone is busy. Close the other app using it and try again.');
    }
  }
  return device === 'camera' ? t('Could not start your camera. Try again.') : t('Could not start your microphone. Try again.');
}

/** Call once on a newly connected room, after unmounting the private preview. */
export async function publishMeetingDevices(room: Room, choice: MeetingDeviceChoice) {
  async function publish(device: MeetingInput): Promise<PublishResult> {
    if (!choice[device]) return { status: 'off' };
    if (room.state !== ConnectionState.Connected) return { status: 'failed', message: t('The meeting is disconnected.') };
    const options = captureOptions(device, device === 'camera' ? choice.cameraId : choice.microphoneId);
    try {
      const participant = room.localParticipant;
      const publication = device === 'camera'
        ? await participant.setCameraEnabled(true, options)
        : await participant.setMicrophoneEnabled(true, options);
      return publication ? { status: 'published' } : { status: 'failed', message: deviceError(device, undefined) };
    } catch (cause) {
      return { status: 'failed', message: deviceError(device, cause) };
    }
  }
  const [microphone, camera] = await Promise.all([publish('microphone'), publish('camera')]);
  return { microphone, camera };
}
