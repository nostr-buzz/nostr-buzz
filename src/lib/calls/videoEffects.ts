/**
 * The camera effects someone picks for calls and meetings: what they are, without the code that draws them
 * (that loads only when an effect is on, from ./effects).
 */

/** Pictures to stand in front of, by name (effects/scenes). */
export const SCENES = ['home', 'loft', 'cafe', 'beach', 'sunset', 'forest', 'garden', 'hills', 'night'] as const;
export type SceneName = (typeof SCENES)[number];

export const BACKGROUNDS = ['off', 'soft', 'blur', ...SCENES] as const;
export type BackgroundEffect = (typeof BACKGROUNDS)[number];

export const LOOKS = ['none', 'warm', 'cool', 'vivid', 'cinema', 'dream', 'retro', 'mono', 'leak', 'prism', 'duo', 'tv'] as const;
export type LookName = (typeof LOOKS)[number];

export const FACE_FILTERS = ['none', 'shades', 'hearts', 'flowers', 'crown', 'hat', 'cat', 'bunny', 'bee', 'party', 'clown', 'sparkles'] as const;
export type FaceFilter = (typeof FACE_FILTERS)[number];

export interface VideoEffects {
  /** The room behind the person: as it is, slightly blurred, blurred, or another place. */
  background: BackgroundEffect;
  /** Smoother skin and a little light on the face. */
  touchUp: boolean;
  /** A color grade over the whole picture. */
  look: LookName;
  /** Something to wear: 3D models that turn with the head. */
  face: FaceFilter;
}

export const NO_VIDEO_EFFECTS: VideoEffects = { background: 'off', touchUp: false, look: 'none', face: 'none' };

export function hasVideoEffects(effects: VideoEffects | undefined): effects is VideoEffects {
  return !!effects && (effects.background !== 'off' || effects.touchUp || effects.look !== 'none' || effects.face !== 'none');
}

export function isScene(background: BackgroundEffect): background is SceneName {
  return (SCENES as readonly string[]).includes(background);
}
