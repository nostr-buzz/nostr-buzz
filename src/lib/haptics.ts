/**
 * Vibration for buzzes and gesture ticks.
 *
 * - Android (and other browsers with the Vibration API): real vibration.
 * - iPhone / iPad: there is no Vibration API on the web. Toggling a native switch control
 *   (`<input type="checkbox" switch>`, iOS 17.4+) plays the system's light haptic, so a
 *   hidden one is flipped. iOS only allows this while handling a tap, and only when
 *   Settings → Sounds & Haptics → System Haptics is on.
 * Everything fails silently: vibration is a nicety.
 */

export type HapticSupport = 'vibration' | 'ios' | 'none';

function isAppleTouch(): boolean {
  if (typeof navigator === 'undefined') return false;
  return /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
}

/** What this device can do, for the settings screen. */
export function hapticSupport(): HapticSupport {
  if (typeof navigator === 'undefined') return 'none';
  // iOS may expose a vibrate() that does nothing, so the switch trick wins there.
  if (isAppleTouch()) return 'ios';
  if (typeof navigator.vibrate === 'function') return 'vibration';
  return 'none';
}

/** One system haptic tap on iOS: flip a native switch that exists only for this moment. */
function iosTick(): void {
  const label = document.createElement('label');
  label.ariaHidden = 'true';
  label.style.display = 'none';
  const input = document.createElement('input');
  input.type = 'checkbox';
  input.setAttribute('switch', '');
  label.appendChild(input);
  document.head.appendChild(label);
  label.click();
  document.head.removeChild(label);
}

function safely(run: () => void): void {
  try {
    run();
  } catch {
    // Haptics are a nicety.
  }
}

/** A buzz you can feel. `pattern` is the usual vibration pattern (ms on, ms off, …). */
export function hapticBuzz(pattern: number[]): void {
  const support = hapticSupport();
  if (support === 'vibration') {
    safely(() => navigator.vibrate(pattern));
    return;
  }
  if (support !== 'ios') return;
  // A run of taps for roughly as long as the pattern. The first one runs inside the tap
  // that caused it; iOS honours the rest only for a short while after that tap.
  const total = pattern.reduce((sum, part) => sum + part, 0);
  const taps = Math.max(3, Math.min(10, Math.round(total / 110)));
  safely(iosTick);
  for (let i = 1; i < taps; i++) window.setTimeout(() => safely(iosTick), i * 110);
}

/** A tiny tick, e.g. when a swipe reaches its trigger point. */
export function hapticTick(): void {
  const support = hapticSupport();
  if (support === 'vibration') safely(() => navigator.vibrate(8));
  else if (support === 'ios') safely(iosTick);
}
