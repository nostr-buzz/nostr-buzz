import type { LocalVideoTrack } from 'livekit-client';

/**
 * Turns a published camera around in place, at the size and frame rate it had: the new camera
 * goes into the same publication, so nothing is negotiated again and the picture never drops
 * out for the others. LiveKit closes this camera first, as phones open one at a time; if the
 * other side can't open, the one that was on comes back.
 */
export async function turnCamera(track: LocalVideoTrack) {
  const settings = track.getSourceTrackSettings();
  const next = settings.facingMode === 'environment' ? 'user' : 'environment';
  const { width = 1280, height = 720, frameRate = 24 } = settings;
  // Sizes are asked for the wide way round; the camera turns them with the phone.
  const resolution = { width: Math.max(width, height), height: Math.min(width, height), frameRate: Math.round(frameRate) };
  try {
    await track.restartTrack({ facingMode: next, resolution });
  } catch (error) {
    await track.restartTrack({ facingMode: next === 'user' ? 'environment' : 'user', resolution }).catch(() => undefined);
    throw error;
  }
}
