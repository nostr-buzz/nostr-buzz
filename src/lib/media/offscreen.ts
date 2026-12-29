/** Less than this much of a video on screen counts as scrolled past. */
const PASSED = 0.25;

/** Calls `onChange` each time `element` is scrolled past or comes back. Returns the clean-up. */
function watchPassed(element: Element, onChange: (passed: boolean) => void) {
  if (typeof IntersectionObserver === 'undefined') return () => undefined;
  const observer = new IntersectionObserver(entries => {
    const entry = entries.at(-1);
    if (entry) onChange(!entry.isIntersecting || entry.intersectionRatio < PASSED);
  }, { threshold: [0, PASSED] });
  observer.observe(element);
  return () => observer.disconnect();
}

/**
 * For a video's `ref`: pauses it once it's scrolled past, also when it only starts by then. It stays
 * paused when it comes back. A video in its own small window (picture in picture) plays on.
 */
export function pauseOffscreen(video: HTMLVideoElement | null) {
  if (!video) return;
  return watchPassed(video, passed => {
    if (passed && document.pictureInPictureElement !== video) video.pause();
  });
}

// What each site's player listens to.
const PAUSE_MESSAGES: Record<string, string> = {
  YouTube: JSON.stringify({ event: 'command', func: 'pauseVideo', args: [] }),
  Vimeo: JSON.stringify({ method: 'pause' }),
};

/** The same for a video that plays in another site's player: it is asked to pause. */
export function pauseEmbedOffscreen(frame: HTMLIFrameElement, provider: string) {
  const message = PAUSE_MESSAGES[provider];
  if (!message) return;
  const { origin } = new URL(frame.src);
  let timers: ReturnType<typeof setTimeout>[] = [];
  const stop = watchPassed(frame, passed => {
    timers.forEach(clearTimeout);
    // Asked again a little later, for a player that was still loading.
    timers = passed ? [0, 1000, 3000].map(wait => setTimeout(() => frame.contentWindow?.postMessage(message, origin), wait)) : [];
  });
  return () => {
    timers.forEach(clearTimeout);
    stop();
  };
}
