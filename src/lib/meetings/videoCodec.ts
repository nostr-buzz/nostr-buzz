import { getBrowser, supportsVP9, type VideoCodec } from 'livekit-client';

/**
 * Computers on Chrome or Edge send the camera as VP9 in layers (SVC): a sharper picture for the same
 * data, and the server passes each person only the layers their own connection carries. Phones and
 * tablets keep VP8, which their chips encode without draining the battery. Anyone whose device can't
 * play VP9 gets a VP8 copy from the sender (the SDK's backup codec, on by default).
 */
export function meetingCameraCodec(): VideoCodec {
  const handheld = /Mobi|Android|iPhone|iPad/i.test(navigator.userAgent) || window.matchMedia('(pointer: coarse)').matches;
  return getBrowser()?.name === 'Chrome' && !handheld && supportsVP9() ? 'vp9' : 'vp8';
}

/** Shared screens stay on VP8: with VP9 the SDK favors motion over detail, which blurs text. */
export const SCREEN_CODEC: VideoCodec = 'vp8';
