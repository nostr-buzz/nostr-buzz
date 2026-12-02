/**
 * The in-app back arrow steps back in history, which the router reports the same way as
 * the system back gesture. The gesture animates by itself; the arrow needs our slide.
 * The arrow leaves a short-lived mark here so the shell can tell the two apart.
 */
let markedAt = 0;

export function markInAppBack(): void {
  markedAt = Date.now();
}

/** True right after the back arrow was tapped. Reading it changes nothing. */
export function wasInAppBack(): boolean {
  return Date.now() - markedAt < 1000;
}
