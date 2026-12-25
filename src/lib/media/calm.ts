/** No scrolling for this long counts as the reader having stopped (ms). */
const IDLE = 220;

/**
 * Runs `apply` (a change of `element`'s height) when it can't move what the reader is looking
 * at: at once while the element is still below the screen, otherwise after scrolling has stopped
 * and its top edge is on screen, so only what comes after it moves. Phones don't hold the page in
 * place when something above the finger changes height, so a resize in the middle of a scroll
 * reads as the feed jumping ahead. Returns a function that calls it off.
 */
export function whenCalm(element: Element | null, apply: () => void): () => void {
  if (!element || typeof window === 'undefined') {
    apply();
    return () => undefined;
  }
  if (element.getBoundingClientRect().top >= window.innerHeight) {
    apply();
    return () => undefined;
  }
  const box = element;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const stop = () => {
    clearTimeout(timer);
    document.removeEventListener('scroll', settle, true);
  };
  function settle() {
    clearTimeout(timer);
    timer = setTimeout(() => {
      // Above the screen: wait until the reader comes back to it.
      if (box.isConnected && box.getBoundingClientRect().top < 0) return;
      stop();
      apply();
    }, IDLE);
  }
  // Capture: scroll events of any scrolling area reach the document this way.
  document.addEventListener('scroll', settle, { capture: true, passive: true });
  settle();
  return stop;
}
