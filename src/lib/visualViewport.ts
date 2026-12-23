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
 *   move with the finger, including while the keyboard opens;
 * - focuses the composer (`data-keyboard-anchor`) without letting iOS scroll the page;
 * - on iPhone and iPad, lifts the composer and the newest messages together with the keyboard
 *   (`data-keyboard-glide`), because iOS reports the new visible area only once the keyboard is up.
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

/** How long the chat takes to ride up or down with the iOS keyboard (ms). Matches index.css. */
const GLIDE_MS = 300;
let glideStart = 0;
let glideTimer = 0;

const heightKey = () => `keyboard-height:${Math.round(window.visualViewport?.width ?? window.innerWidth)}`;

/** The keyboard height last seen at this screen width, 0 when none was seen yet. */
function recallKeyboard(): number {
  try {
    return Number(localStorage.getItem(heightKey())) || 0;
  } catch {
    return 0;
  }
}

function rememberKeyboard(height: number) {
  try {
    localStorage.setItem(heightKey(), String(Math.round(height)));
  } catch {
    // Private mode: the first opening of each visit just is not animated.
  }
}

/** Lower the lifted chat back, then forget the glide. */
function lowerGlide() {
  const root = document.documentElement;
  window.clearTimeout(glideTimer);
  if (!root.hasAttribute('data-keyboard-glide')) return;
  root.setAttribute('data-keyboard-glide', 'down');
  glideTimer = window.setTimeout(() => root.removeAttribute('data-keyboard-glide'), GLIDE_MS + 50);
}

/**
 * iOS tells the page about its keyboard only after the keyboard finished sliding in, so the
 * composer stayed hidden behind it and then jumped. Start lifting it at the tap instead, by
 * the height the keyboard had last time; the real layout takes over when iOS reports it.
 */
function riseWithKeyboard() {
  const root = document.documentElement;
  if (!isAppleTouchDevice() || root.hasAttribute('data-keyboard') || !navigator.userActivation?.isActive) return;
  const height = recallKeyboard();
  if (!height) return;
  root.style.setProperty('--keyboard-height', `${height}px`);
  root.setAttribute('data-keyboard-glide', 'up');
  glideStart = performance.now();
  window.clearTimeout(glideTimer);
  // No keyboard came (a hardware keyboard is attached): put the chat back.
  glideTimer = window.setTimeout(lowerGlide, 1200);
}

/** iOS pans the page to reveal a focused field. Focus it while it is moved far above the screen,
 *  so iOS sees nothing to reveal and the layout stays put. */
function focusAbove(field: HTMLElement, focus: () => void) {
  field.style.transform = 'translateY(-99999px)';
  focus();
  if (document.activeElement === field) riseWithKeyboard();
  requestAnimationFrame(() => requestAnimationFrame(() => field.style.removeProperty('transform')));
}

/** Focus the chat's message field from code (a reply, an edit) without the page jumping on iOS. */
export function focusKeyboardAnchor(field: HTMLElement, focus: () => void) {
  if (field === document.activeElement || !isAppleTouchDevice()) focus();
  else focusAbove(field, focus);
}

/** Where a tap at this point puts the caret inside a rich editor. */
function caretAt(field: HTMLElement, x: number, y: number): Range | null {
  const doc: { caretRangeFromPoint?: (x: number, y: number) => Range | null } = document;
  const range = doc.caretRangeFromPoint?.(x, y) ?? null;
  return range && field.contains(range.startContainer) ? range : null;
}

/** Keep the native viewport stable. The page frame owns the optional bottom inset. */
export function setInstalledViewportFit(fill: boolean) {
  document.documentElement.toggleAttribute('data-inset-app-bottom', !fill);
}

/** Fit the keyboard and reveal focused fields inside their own scroll pane. */
export function trackDialogViewport(): () => void {
  const root = document.documentElement;
  const viewport = window.visualViewport;
  if (!viewport) return () => {};

  // Installed app (home screen): no browser toolbar, so the shell can use the full screen.
  const standalone =
    window.matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true;

  // Tallest height seen per width, so the keyboard is detected even when the layout viewport shrinks too.
  const tallest = new Map<number, number>();
  let frame = 0;
  let lastHeight = 0;
  let revealOnFocus = false;
  const apple = isAppleTouchDevice();
  /** Bottom edge of the messenger while the keyboard is closed. */
  let rest = 0;
  /** The open keyboard belongs to a field of the messenger, and its height is known. */
  let lifted = false;
  const update = () => {
    frame = 0;
    // During pinch zoom the browser owns magnification and panning.
    if (viewport.scale > 1.01) return;
    const height = viewport.height;
    const wasKeyboard = root.hasAttribute('data-keyboard');
    const glide = root.getAttribute('data-keyboard-glide');
    const shell = apple ? document.querySelector('.app-viewport') : null;
    if (shell && !wasKeyboard) rest = shell.getBoundingClientRect().bottom;
    const width = Math.round(viewport.width);
    const max = Math.max(tallest.get(width) ?? 0, height);
    tallest.set(width, max);
    const editing = isTextField(document.activeElement);
    const keyboard = editing && (Math.max(max, root.clientHeight) - height >= 100);
    if (glide === 'up') {
      // Let the lift finish before the real layout replaces it, or it would cut to its end.
      const left = glideStart + GLIDE_MS - performance.now();
      if (keyboard && left > 0) {
        window.setTimeout(schedule, left);
        return;
      }
      if (keyboard) {
        window.clearTimeout(glideTimer);
        root.removeAttribute('data-keyboard-glide');
      } else if (!editing) lowerGlide();
    }
    const lift = keyboard && shell?.contains(document.activeElement) ? rest - viewport.offsetTop - height : 0;
    if (keyboard) lifted = lift >= 100;
    if (lift >= 100) {
      root.style.setProperty('--keyboard-height', `${lift}px`);
      rememberKeyboard(lift);
    }
    // The keyboard goes away: the layout grows back at once behind it, so hold the composer
    // where it was and let it ride down with the keyboard.
    if (shell && wasKeyboard && !keyboard && lifted) {
      window.clearTimeout(glideTimer);
      root.setAttribute('data-keyboard-glide', 'held');
      requestAnimationFrame(() => requestAnimationFrame(lowerGlide));
    }
    root.toggleAttribute('data-keyboard', keyboard);
    // In the installed app, with the keyboard closed, the shell fills the full screen (100dvh).
    // iOS reports a shorter visual viewport there, which left an empty band under the composer.
    if (standalone && !keyboard) {
      root.style.removeProperty('--vv-height');
      root.style.removeProperty('--vv-top');
    } else {
      root.style.setProperty('--vv-height', `${height}px`);
      root.style.setProperty('--vv-top', `${viewport.offsetTop}px`);
    }

    root.style.setProperty('--visible-height', `${height}px`);
    root.style.setProperty('--visible-top', `${viewport.offsetTop}px`);

    // A pan or a swipe may move the viewport without resizing it. Let the user
    // scroll past the focused input to reach the actions at the end of the form.
    const reveal = revealOnFocus || height !== lastHeight;
    lastHeight = height;
    revealOnFocus = false;
    const field = document.activeElement;
    if (!reveal || !isTextField(field)) return;
    const container = field.closest('[role="dialog"], .app-viewport, .page-viewport');
    if (!container) return;
    const scroller = scrollArea(field.parentElement, true);
    if (!scroller || !container.contains(scroller)) return;
    const bounds = scroller.getBoundingClientRect();
    const rect = field.getBoundingClientRect();
    if (rect.top < bounds.top) scroller.scrollTop += rect.top - bounds.top - 8;
    else if (rect.bottom > bounds.bottom) scroller.scrollTop += rect.bottom - bounds.bottom + 8;
  };
  function schedule() {
    if (!frame) frame = requestAnimationFrame(update);
  }
  const onFocus = () => {
    revealOnFocus = true;
    schedule();
  };

  // iPhone: with the keyboard up, a drag in a sheet panned the whole page instead of scrolling the
  // sheet, and the sheet (which follows the visible area) jumped after it. Like native forms, a
  // vertical drag in a sheet puts the keyboard away instead; the sheet then scrolls normally.
  let touchStart: { x: number; y: number } | null = null;
  const onTouchStart = (event: TouchEvent) => {
    const touch = event.touches[0];
    touchStart = apple && event.touches.length === 1 && touch ? { x: touch.clientX, y: touch.clientY } : null;
  };
  const onTouchMove = (event: TouchEvent) => {
    const start = touchStart;
    const touch = event.touches[0];
    const field = document.activeElement;
    if (!start || !touch || !root.hasAttribute('data-keyboard') || !isTextField(field)) return;
    const target = event.target;
    const sheet = field.closest('[role="dialog"], [role="alertdialog"]');
    // A drag inside the field itself moves the caret, selects text or scrolls a long text.
    if (!(target instanceof Node) || !sheet?.contains(target) || field.contains(target)) return;
    const dx = touch.clientX - start.x;
    const dy = touch.clientY - start.y;
    if (Math.abs(dy) < 6 || Math.abs(dy) < Math.abs(dx)) return;
    touchStart = null;
    if (event.cancelable) event.preventDefault();
    field.blur();
  };

  update();
  window.addEventListener('resize', schedule);
  viewport.addEventListener('resize', schedule);
  viewport.addEventListener('scroll', schedule);
  document.addEventListener('focusin', onFocus);
  document.addEventListener('focusout', schedule);
  document.addEventListener('touchstart', onTouchStart, { capture: true, passive: true });
  document.addEventListener('touchmove', onTouchMove, { capture: true, passive: false });
  return () => {
    document.removeEventListener('touchstart', onTouchStart, { capture: true });
    document.removeEventListener('touchmove', onTouchMove, { capture: true });
    cancelAnimationFrame(frame);
    window.removeEventListener('resize', schedule);
    viewport.removeEventListener('resize', schedule);
    viewport.removeEventListener('scroll', schedule);
    document.removeEventListener('focusin', onFocus);
    document.removeEventListener('focusout', schedule);
    window.clearTimeout(glideTimer);
    root.removeAttribute('data-keyboard');
    root.removeAttribute('data-keyboard-glide');
    root.style.removeProperty('--keyboard-height');
    root.style.removeProperty('--vv-height');
    root.style.removeProperty('--vv-top');
    root.style.removeProperty('--visible-top');
    root.style.removeProperty('--visible-height');
  };
}

export function trackVisualViewport(): () => void {
  const root = document.documentElement;
  root.setAttribute('data-app-shell', '');

  let lastX = 0;
  let lastY = 0;
  let moved = false;
  const nativeContainment = CSS.supports('overscroll-behavior', 'contain');
  const onTouchStart = (event: TouchEvent) => {
    const touch = event.touches[0];
    lastX = touch.clientX;
    lastY = touch.clientY;
    moved = false;
  };

  // Let only real scroll areas follow the finger, and never chain past their edges into the page.
  const onTouchMove = (event: TouchEvent) => {
    if (nativeContainment) {
      moved = true;
      return;
    }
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

  // A tap on the message field: focus it without letting iOS pan the page (see focusAbove).
  const apple = isAppleTouchDevice();
  const onTouchEnd = (event: TouchEvent) => {
    const target = event.target;
    const field = target instanceof Element ? target.closest<HTMLElement>('[data-keyboard-anchor]') : null;
    if (moved || !event.cancelable || !field || !isTextField(field)) return;
    if (field === document.activeElement || field.matches(':disabled, [readonly]')) return;
    // Android resizes the page for its keyboard, so its rich editor keeps the native tap.
    const rich = field.isContentEditable;
    if (rich && !apple) return;
    // Read where the tap lands before the field moves away: the caret goes there, on the
    // touched side of an emoji too.
    const touch = event.changedTouches[0];
    const caret = rich && touch ? caretAt(field, touch.clientX, touch.clientY) : null;
    event.preventDefault();
    focusAbove(field, () => field.focus({ preventScroll: true }));
    if (field instanceof HTMLTextAreaElement) field.setSelectionRange(field.value.length, field.value.length);
    if (caret) {
      const selection = window.getSelection();
      selection?.removeAllRanges();
      selection?.addRange(caret);
    }
  };

  document.addEventListener('touchstart', onTouchStart, { passive: true, capture: true });
  document.addEventListener('touchmove', onTouchMove, { passive: nativeContainment, capture: true });
  document.addEventListener('touchend', onTouchEnd, { passive: false, capture: true });

  return () => {
    document.removeEventListener('touchstart', onTouchStart, { capture: true });
    document.removeEventListener('touchmove', onTouchMove, { capture: true });
    document.removeEventListener('touchend', onTouchEnd, { capture: true });
    root.removeAttribute('data-app-shell');
  };
}
