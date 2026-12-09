import type { EffectsStage, EffectKind } from './stage';
import type { EffectOptions, ScreenBox } from './shared';

/**
 * The 3D buzz and bomb effects load on their own, after the app has settled, so three.js is
 * never in the way of opening the app. Until they are ready (or where WebGL is missing, or
 * motion is reduced) callers fall back to the CSS effects.
 */

let stage: EffectsStage | undefined;
let loading: Promise<void> | undefined;
let unavailable = false;
let losses = 0;

function motionReduced(): boolean {
  return window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
}

/** Loads and builds the effects now (shaders compiled), if they aren't already. */
export function warmEffects(): void {
  if (stage || loading || unavailable || motionReduced()) return;
  loading = import('./stage')
    .then(({ EffectsStage }) => EffectsStage.create())
    .then((made) => {
      stage = made;
      made.onLost = () => {
        if (stage === made) stage = undefined;
        // A GPU that keeps dropping the canvas: stay with the CSS effects.
        if (++losses >= 2) unavailable = true;
      };
    })
    .catch((error: unknown) => {
      unavailable = true;
      console.warn('3D effects unavailable', error);
    })
    .finally(() => {
      loading = undefined;
    });
}

/** Where an element shows on screen, for an effect that comes out of it. */
export function boxOf(element: Element | null | undefined): ScreenBox | undefined {
  const rect = element?.getBoundingClientRect();
  if (!rect?.width || !rect.height) return undefined;
  return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2, width: rect.width, height: rect.height };
}

/** Plays an effect in 3D; false when it can't right now, so the caller shows the CSS one. */
export function playEffect(kind: EffectKind, options: EffectOptions): boolean {
  if (motionReduced()) return false;
  if (!stage) {
    warmEffects();
    return false;
  }
  return stage.play(kind, options);
}
