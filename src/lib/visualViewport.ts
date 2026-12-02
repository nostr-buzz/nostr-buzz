/**
 * Native-messenger keyboard handling for the chat shell on phones.
 *
 * Mobile browsers (iOS Safari above all) keep `100dvh` at full height when the on-screen
 * keyboard opens, scroll the page to reveal the focused field, and let the finger drag the
 * page around while the keyboard is up. All of that makes a fixed chat layout jump and shake.
 * While the shell is mounted this module:
 *
 * - mirrors the visual viewport into `--vv-height` / `--vv-top` (see `.app-viewport`), so the
 *   shell always fills exactly the visible area and the composer sits on the keyboard;
 * - sets `data-keyboard` on <html> while the keyboard is open (drops the bottom safe-area padding);
 * - locks the page itself: inside the shell only real scroll areas (message list, chat list...)
 *   move with the finger, and any stray page scroll snaps back;
 * - focuses the composer (`data-keyboard-anchor`) without letting iOS scroll the page.
 *
 * Dialogs and sheets live outside the shell, so iOS keeps revealing their fields as usual.
 */

const SCROLLABLE = /(auto|scroll)/;
const TEXT_INPUT = /^(text|search|url|email|tel|password|number)$/;

function inShell(node: EventTarget | null): boolean {
  return node instanceof Element && node.closest('.app-viewport') !== null;
}

function isTextField(target: EventTarget | null): target is HTMLElement {
  if (target instanceof HTMLTextAreaElement || (target instanceof HTMLElement && target.isContentEditable)) return true;
  return target instanceof HTMLInputElement && TEXT_INPUT.test(target.type);
}

/** The nearest ancestor that can actually scroll along the gesture's axis. */
function scrollArea(target: EventTarget | null, vertical: boolean): HTMLElement | null {
  for (let el = target instanceof Element ? target : null; el && el !== document.body; el = el.parentElement) {
    if (!(el instanceof HTMLElement)) continue;
    const style = getComputedStyle(el);
    if (vertical ? SCROLLABLE.test(style.overflowY) && el.scrollHeight > el.clientHeight + 1 : SCROLLABLE.test(style.overflowX) && el.scrollWidth > el.clientWidth + 1) {
      return el;
    }
  }
  return null;
}

/** iPhone or iPad (an iPad says "Macintosh" but has a touch screen). */
export function isAppleTouchDevice(): boolean {
  if (typeof navigator === 'undefined') return false;
  return /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
}

/** The tallest strip iOS has been seen to leave out: about the height of the status bar. */
const MAX_MISSING_STRIP = 70;

/**
 * The part of the screen an installed iPhone app cannot paint, in px (0 when there is none).
 * Only iOS has this fault. On Android the same arithmetic gives the height of the status and
 * navigation bars, which are not ours to draw on: treating that as a missing strip made the
 * app taller than the screen and pushed the message box out of sight.
 */
export function missingViewportStrip(standalone: boolean): number {
  if (!standalone || !isAppleTouchDevice() || !window.matchMedia('(orientation: portrait)').matches) return 0;
  const missing = Math.round(window.screen.height - window.innerHeight);
  return missing > 24 && missing <= MAX_MISSING_STRIP ? missing : 0;
}

function trackViewportGeometry(afterUpdate: () => void): () => void {
  const root = document.documentElement;
  const viewport = window.visualViewport;

  // Installed app (home screen): no browser toolbar, so the shell can use the full screen.
  const standalone =
    window.matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true;

  // Tallest height seen per width, so the keyboard is detected even when the layout viewport shrinks too.
  const tallest = new Map<number, number>();
  const update = () => {
    if (!viewport || viewport.scale > 1.01) return; // pinch zoom: keep the current layout
    const width = Math.round(viewport.width);
    const height = viewport.height;
    const max = Math.max(tallest.get(width) ?? 0, height);
    tallest.set(width, max);
    const editing = isTextField(document.activeElement);
    const keyboard = editing && (height < max - 1 || height < root.clientHeight - 1);
    root.toggleAttribute('data-keyboard', keyboard);
    // Some iOS versions give an installed app a drawing area shorter than the screen:
    // content starts under the status bar, but the height is not extended to match, so a
    // strip at the bottom (where the home indicator is) cannot be painted at all.
    if (!keyboard) {
      const missing = missingViewportStrip(standalone);
      root.toggleAttribute('data-short-viewport', missing > 0);
      root.style.setProperty('--viewport-missing', `${missing}px`);
    }
    // In the installed app, with the keyboard closed, the shell fills the full screen (100dvh).
    // iOS reports a shorter visual viewport there, which left an empty band under the composer.
    if (standalone && !keyboard) {
      root.style.removeProperty('--vv-height');
      root.style.removeProperty('--vv-top');
      return;
    }
    root.style.setProperty('--vv-height', `${height}px`);
    root.style.setProperty('--vv-top', `${viewport.offsetTop}px`);
  };

  const onChange = () => {
    update();
    afterUpdate();
  };
  update();
  document.addEventListener('focusin', update);
  document.addEventListener('focusout', update);
  viewport?.addEventListener('resize', onChange);
  viewport?.addEventListener('scroll', onChange);
  return () => {
    document.removeEventListener('focusin', update);
    document.removeEventListener('focusout', update);
    viewport?.removeEventListener('resize', onChange);
    viewport?.removeEventListener('scroll', onChange);
    root.style.removeProperty('--vv-height');
    root.style.removeProperty('--vv-top');
    root.removeAttribute('data-keyboard');
    root.removeAttribute('data-short-viewport');
    root.style.removeProperty('--viewport-missing');
  };
}

/** Keep portaled forms inside the visible area on every route, including on rotation. */
export function trackDialogViewport(): () => void {
  const root = document.documentElement;
  const viewport = window.visualViewport;
  if (!viewport) return () => {};

  let frame = 0;
  let lastHeight = 0;
  let revealOnFocus = false;
  const update = () => {
    frame = 0;
    // During pinch zoom the browser owns magnification and panning.
    if (viewport.scale > 1.01) return;
    const height = viewport.height;
    root.style.setProperty('--visible-height', `${height}px`);
    root.style.setProperty('--visible-top', `${viewport.offsetTop}px`);

    // A pan or a swipe may move the viewport without resizing it. Let the user
    // scroll past the focused input to reach the actions at the end of the form.
    const reveal = revealOnFocus || height !== lastHeight;
    lastHeight = height;
    revealOnFocus = false;
    const field = document.activeElement;
    if (!reveal || !isTextField(field)) return;
    const dialog = field.closest<HTMLElement>('[role="dialog"]');
    if (!dialog) return;
    const scroller = scrollArea(field.parentElement, true);
    if (!scroller || !dialog.contains(scroller)) return;
    const bounds = scroller.getBoundingClientRect();
    const rect = field.getBoundingClientRect();
    if (rect.top < bounds.top) scroller.scrollTop += rect.top - bounds.top - 8;
    else if (rect.bottom > bounds.bottom) scroller.scrollTop += rect.bottom - bounds.bottom + 8;
  };
  const schedule = () => {
    if (!frame) frame = requestAnimationFrame(update);
  };
  const onFocus = () => {
    revealOnFocus = true;
    schedule();
  };

  update();
  viewport.addEventListener('resize', schedule);
  viewport.addEventListener('scroll', schedule);
  document.addEventListener('focusin', onFocus);
  return () => {
    cancelAnimationFrame(frame);
    viewport.removeEventListener('resize', schedule);
    viewport.removeEventListener('scroll', schedule);
    document.removeEventListener('focusin', onFocus);
    root.style.removeProperty('--visible-top');
    root.style.removeProperty('--visible-height');
  };
}

export function trackVisualViewport(): () => void {
  const root = document.documentElement;
  root.setAttribute('data-app-shell', '');

  // The page never scrolls: the shell is fixed. Undo anything iOS does on its own,
  // unless it is revealing a field in a dialog (those sit outside the shell).
  const resetScroll = () => {
    const focused = document.activeElement;
    if (isTextField(focused) && !inShell(focused)) return;
    if (window.scrollY !== 0 || window.scrollX !== 0) window.scrollTo(0, 0);
  };
  // Keep a focused field of the shell (e.g. in settings) visible inside its own pane.
  const revealFocused = () => {
    const focused = document.activeElement;
    if (isTextField(focused) && inShell(focused) && root.hasAttribute('data-keyboard')) {
      focused.scrollIntoView({ block: 'nearest' });
    }
  };
  const onViewportChange = () => {
    resetScroll();
    revealFocused();
  };

  let lastX = 0;
  let lastY = 0;
  let moved = false;
  const onTouchStart = (event: TouchEvent) => {
    const touch = event.touches[0];
    lastX = touch.clientX;
    lastY = touch.clientY;
    moved = false;
  };

  // Let only real scroll areas follow the finger, and never chain past their edges into the page.
  const onTouchMove = (event: TouchEvent) => {
    if (event.touches.length !== 1 || !event.cancelable || !inShell(event.target)) return;
    const touch = event.touches[0];
    const dx = touch.clientX - lastX;
    const dy = touch.clientY - lastY;
    lastX = touch.clientX;
    lastY = touch.clientY;
    if (dx === 0 && dy === 0) return;
    moved = true;
    if (event.target instanceof Element && event.target.closest('input[type="range"], audio, video')) return;

    const vertical = Math.abs(dy) >= Math.abs(dx);
    const area = scrollArea(event.target, vertical);
    if (!area) {
      event.preventDefault();
      return;
    }
    if (vertical) {
      const atTop = area.scrollTop <= 0;
      const atBottom = area.scrollTop + area.clientHeight >= area.scrollHeight - 1;
      if ((dy > 0 && atTop) || (dy < 0 && atBottom)) event.preventDefault();
    }
  };

  // iOS scrolls the page to reveal a field as the keyboard opens. Focus it while it is
  // moved far above the screen, so iOS sees nothing to reveal and the layout stays put.
  const onTouchEnd = (event: TouchEvent) => {
    const field = event.target;
    if (moved || !event.cancelable || !isTextField(field) || !field.hasAttribute('data-keyboard-anchor')) return;
    // A rich editor handles the tap itself so its caret lands on the touched side of an emoji.
    if (field.isContentEditable || field === document.activeElement || field.matches(':disabled, [readonly]')) return;
    event.preventDefault();
    field.style.transform = 'translateY(-99999px)';
    field.focus({ preventScroll: true });
    if (field instanceof HTMLTextAreaElement) field.setSelectionRange(field.value.length, field.value.length);
    requestAnimationFrame(() => requestAnimationFrame(() => field.style.removeProperty('transform')));
  };

  const stopGeometry = trackViewportGeometry(onViewportChange);
  window.addEventListener('scroll', resetScroll);
  document.addEventListener('touchstart', onTouchStart, { passive: true, capture: true });
  document.addEventListener('touchmove', onTouchMove, { passive: false, capture: true });
  document.addEventListener('touchend', onTouchEnd, { passive: false, capture: true });

  return () => {
    stopGeometry();
    window.removeEventListener('scroll', resetScroll);
    document.removeEventListener('touchstart', onTouchStart, { capture: true });
    document.removeEventListener('touchmove', onTouchMove, { capture: true });
    document.removeEventListener('touchend', onTouchEnd, { capture: true });
    root.removeAttribute('data-app-shell');
  };
}
