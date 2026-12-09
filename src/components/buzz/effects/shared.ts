import * as THREE from 'three';

import type { PointScale } from './materials';

/**
 * The visible area at depth 0, in world units: the shorter half side is always 1, so effects
 * fill phones and desktops alike. `pxPerUnit` converts to CSS pixels.
 */
export interface EffectView {
  halfW: number;
  halfH: number;
  pxPerUnit: number;
}

export interface EffectOptions {
  /** This device sent it: a lighter version. */
  outgoing: boolean;
  /** performance.now() when it was triggered; sound and picture count from here. */
  start: number;
  /** Shake the camera (off when the person turned shaking off). */
  shake: boolean;
  /** The emoji that rains (rain only), already checked to be one emoji. */
  emoji?: string;
}

/** What the stage shares with its effects. */
export interface EffectKit {
  tier: 'low' | 'high';
  /** Pixels per unit at distance 1, for point sprites. */
  scale: PointScale;
  /** Fire and smoke shapes. */
  atlas: THREE.Texture;
  /**
   * Point lights that always stay in the scene: adding or hiding a light makes three.js
   * rebuild every lit shader, a stutter right when an effect starts. Effects only move them
   * and set their intensity.
   */
  lights: THREE.PointLight[];
}

export interface Effect {
  readonly root: THREE.Object3D;
  /** Camera shake strength right now, 0..1. */
  readonly trauma: number;
  start(options: EffectOptions, view: EffectView): void;
  /** Advances to `now` (performance clock, ms); false once it has finished. */
  update(now: number, dt: number): boolean;
  /** Shows every part once, so the stage can compile all shaders before the first play. */
  prepare(): void;
  stop(): void;
}

export const random = (min: number, max: number) => min + Math.random() * (max - min);

/** A random direction, squashed in depth so effects spread across the screen. */
export function randomDirection(out: THREE.Vector3, depth = 0.55): THREE.Vector3 {
  const z = Math.random() * 2 - 1;
  const angle = Math.random() * Math.PI * 2;
  const ring = Math.sqrt(1 - z * z);
  return out.set(ring * Math.cos(angle), ring * Math.sin(angle), z * depth);
}

export const smooth = (edge0: number, edge1: number, x: number) => {
  const k = Math.min(1, Math.max(0, (x - edge0) / (edge1 - edge0)));
  return k * k * (3 - 2 * k);
};

export const clamp01 = (x: number) => Math.min(1, Math.max(0, x));

/** Effects are drawn at most this big on large screens, in CSS pixels per unit. */
export function effectScale(view: EffectView): number {
  return Math.min(1, Math.max(0.62, 560 / view.pxPerUnit));
}
