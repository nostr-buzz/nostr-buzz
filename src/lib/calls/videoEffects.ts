/**
 * The camera effects someone picks for calls and meetings: what they are, without the code that draws them
 * (that loads only when an effect is on, from ./effects).
 */

export const BACKGROUNDS = ['off', 'soft', 'blur'] as const;
export type BackgroundEffect = (typeof BACKGROUNDS)[number];

export const LOOKS = ['none', 'warm', 'cool', 'vivid', 'dream', 'retro', 'mono'] as const;
export type LookName = (typeof LOOKS)[number];

export const FACE_FILTERS = ['none', 'shades', 'crown', 'flowers', 'hearts', 'hat', 'sparkles', 'clown'] as const;
export type FaceFilter = (typeof FACE_FILTERS)[number];

export interface VideoEffects {
  /** The room behind the person: as it is, slightly blurred or blurred. */
  background: BackgroundEffect;
  /** Smoother skin and a little light on the face. */
  touchUp: boolean;
  /** A color grade over the whole picture. */
  look: LookName;
  /** Stickers that follow the face. */
  face: FaceFilter;
}

export const NO_VIDEO_EFFECTS: VideoEffects = { background: 'off', touchUp: false, look: 'none', face: 'none' };

export function hasVideoEffects(effects: VideoEffects | undefined): effects is VideoEffects {
  return !!effects && (effects.background !== 'off' || effects.touchUp || effects.look !== 'none' || effects.face !== 'none');
}
