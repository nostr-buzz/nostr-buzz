import { LocalVideoTrack, RoomEvent, Track, type LocalTrack, type Participant, type Room, type TrackProcessor, type TrackPublication } from 'livekit-client';
import { supportsVideoEffects } from '../support';
import { hasVideoEffects, NO_VIDEO_EFFECTS, type VideoEffects } from '../videoEffects';
import type { EffectsProcessor } from './processor';

/**
 * Camera effects on LiveKit camera tracks. The drawing code and its models load only when an effect is on;
 * every effect off gives the camera its plain picture back.
 */

const load = () => import('./processor');
const ours = new WeakMap<object, EffectsProcessor>();
const wanted = new WeakMap<LocalTrack, VideoEffects>();
const queues = new WeakMap<LocalTrack, Promise<void>>();

/** Starts loading the effects code while a call connects, so opening the camera doesn't wait for it. */
export function warmVideoEffects(effects: VideoEffects | undefined) {
  if (hasVideoEffects(effects) && supportsVideoEffects()) void load().catch(() => undefined);
}

/** A processor to open a camera with, so even its first frame has the effects; none when no effect is on. */
export async function videoEffectsProcessor(effects: VideoEffects | undefined): Promise<TrackProcessor<Track.Kind.Video> | undefined> {
  if (!hasVideoEffects(effects) || !supportsVideoEffects()) return undefined;
  try {
    const { EffectsProcessor } = await load();
    const processor = new EffectsProcessor(effects);
    ours.set(processor, processor);
    return processor;
  } catch {
    return undefined;
  }
}

/**
 * Brings a camera track to these effects: starts, changes or ends its processor. Calls for one track run in turn,
 * and a call that waited applies the newest effects asked for.
 */
export function applyVideoEffects(track: Track | undefined, effects: VideoEffects): Promise<void> {
  if (!(track instanceof LocalVideoTrack) || track.source !== Track.Source.Camera) return Promise.resolve();
  wanted.set(track, effects);
  const run = (queues.get(track) ?? Promise.resolve()).then(() => sync(track));
  queues.set(track, run.catch(() => undefined));
  return run;
}

/**
 * For meetings, where LiveKit opens the camera: its effects follow it each time it is published or turned back on.
 * (Turning it on from the controls passes `videoEffectsProcessor` too, so the first frame already has them.)
 */
export function followRoomCamera(room: Room, effects: () => VideoEffects) {
  const apply = (publication: TrackPublication, participant?: Participant) => {
    if ((participant && participant !== room.localParticipant) || publication.source !== Track.Source.Camera || publication.isMuted) return;
    void applyVideoEffects(publication.track, effects()).catch(() => undefined);
  };
  room.on(RoomEvent.LocalTrackPublished, publication => apply(publication)).on(RoomEvent.TrackUnmuted, apply);
}

async function sync(track: LocalVideoTrack) {
  const effects = wanted.get(track) ?? NO_VIDEO_EFFECTS;
  const attached = track.getProcessor();
  const current = attached && ours.get(attached);
  if (!hasVideoEffects(effects) || !supportsVideoEffects()) {
    if (current) await track.stopProcessor();
    return;
  }
  if (current) {
    await current.updateTransformerOptions({ ...effects });
    return;
  }
  const processor = await videoEffectsProcessor(effects);
  if (!processor) return;
  try {
    await track.setProcessor(processor);
  } catch {
    // The plain picture, as before.
    await track.stopProcessor().catch(() => undefined);
  }
}
