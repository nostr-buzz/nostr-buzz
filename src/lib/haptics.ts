/**
 * Vibration for buzzes and gesture ticks.
 *
 * - Android (and other browsers with the Vibration API): real vibration.
 * - iPhone / iPad: Safari has no Vibration API. Toggling a native switch control
 *   (`<input type="checkbox" switch>`) plays the system haptic, so one hidden switch is
 *   flipped rapidly for the "on" parts of a pattern. This is the "click grant" technique
 *   from ios-vibrator-pro-max, without that library's page-wide tap overlays (they broke
 *   taps on the chat list). iOS only allows it for under a second after a real tap, and
 *   only with Settings → Sounds & Haptics → System Haptics on.
 * Everything fails silently: vibration is a nicety.
 */

export type HapticSupport = 'vibration' | 'ios' | 'none';

/** How long after a real tap iOS still accepts switch haptics. */
const GRANT_MS = 850;
/** Time between switch flips while "vibrating". */
const FLIP_MS = 26;

function isAppleTouch(): boolean {
  if (typeof navigator === 'undefined') return false;
  return /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
}

function canVibrate(): boolean {
  return typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function';
}

/** What this device can do, for the settings screen. */
export function hapticSupport(): HapticSupport {
  if (isAppleTouch()) return 'ios';
  return canVibrate() ? 'vibration' : 'none';
}

/* ------------------------------ iOS switch haptics ----------------------------- */

let trigger: HTMLLabelElement | undefined;
let lastTap = 0;
let run = 0;

/**
 * One switch that stays in the page: an empty label (rendered, zero size) around a
 * switch input that is not displayed. Clicking the label flips the switch.
 */
function iosTrigger(): HTMLLabelElement {
  if (trigger?.isConnected) return trigger;
  const root = document.createElement('div');
  root.setAttribute('aria-hidden', 'true');
  const label = document.createElement('label');
  const input = document.createElement('input');
  input.type = 'checkbox';
  input.setAttribute('switch', '');
  input.tabIndex = -1;
  input.setAttribute('style', 'display: none !important');
  label.tabIndex = -1;
  label.appendChild(input);
  root.appendChild(label);
  document.body.appendChild(root);
  trigger = label;
  return label;
}

/** Start noting real taps (the grant) and create the switch. Call once at startup. */
export function setupHaptics(): void {
  if (!isAppleTouch() || canVibrate() || typeof window === 'undefined') return;
  const note = (event: Event) => {
    if (event.isTrusted && event.target !== trigger && !trigger?.contains(event.target as Node)) lastTap = Date.now();
  };
  for (const type of ['click', 'touchend', 'keyup']) window.addEventListener(type, note, { capture: true, passive: true });
  const create = () => iosTrigger();
  if (document.body) create();
  else window.addEventListener('DOMContentLoaded', create, { once: true });
}

function iosVibrate(pattern: number[]): void {
  const label = iosTrigger();
  const id = ++run;
  const start = Date.now();
  // Flip times: every FLIP_MS during each "on" segment of the pattern.
  const flips: number[] = [];
  let at = 0;
  pattern.forEach((duration, index) => {
    if (index % 2 === 0) for (let t = 0; t < Math.max(duration, 1); t += FLIP_MS) flips.push(at + t);
    at += duration;
  });
  const step = (i: number) => {
    if (id !== run || i >= flips.length) return;
    // Past the grant iOS ignores the flips, so stop.
    if (Date.now() - lastTap > GRANT_MS) return;
    label.click();
    const next = flips[i + 1];
    if (next !== undefined) window.setTimeout(() => step(i + 1), Math.max(0, next - (Date.now() - start)));
  };
  // The first flip runs right away, inside the tap that asked for it.
  step(0);
}

/* ----------------------------------- public ----------------------------------- */

function vibrate(pattern: number[]): void {
  try {
    if (canVibrate()) navigator.vibrate(pattern);
    else if (isAppleTouch()) iosVibrate(pattern);
  } catch {
    // Haptics are a nicety.
  }
}

/** A buzz you can feel. `pattern` is the usual vibration pattern (ms on, ms off, …). */
export function hapticBuzz(pattern: number[]): void {
  vibrate(pattern);
}

/** A tiny tick, e.g. when a swipe reaches its trigger point. */
export function hapticTick(): void {
  vibrate([10]);
}
