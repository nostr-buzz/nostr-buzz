/** Whether a link is an HLS playlist (.m3u8). */
export function isHls(url: string): boolean {
  try {
    return new URL(url).pathname.toLowerCase().endsWith('.m3u8');
  } catch {
    return false;
  }
}

type HlsError = { fatal: boolean; type: string };

/** Safari plays HLS itself, and well. Newer Chrome says it can too, but fails on many live streams. */
const playsHls = (element: HTMLVideoElement) =>
  'WebKitPlaybackTargetAvailabilityEvent' in window && !!element.canPlayType('application/vnd.apple.mpegurl');

/**
 * Point a video element at a stream or file. HLS plays natively in Safari, else through hls.js,
 * loaded only then. Returns a cleanup that stops loading.
 */
export function attachVideoSource(element: HTMLVideoElement, src: string, { live = false, onFatal }: { live?: boolean; onFatal: () => void }): () => void {
  let cancelled = false;
  let destroy: (() => void) | undefined;
  if (isHls(src) && !playsHls(element)) {
    import('hls.js/light').then(({ default: Hls }) => {
      if (cancelled) return;
      if (!Hls.isSupported()) {
        onFatal();
        return;
      }
      // No worker: the CSP keeps scripts to this site, and blob workers are scripts.
      const hls = new Hls({ enableWorker: false, lowLatencyMode: live, backBufferLength: 30 });
      let retries = 0;
      hls.on(Hls.Events.ERROR, (_event: unknown, data: HlsError) => {
        if (!data.fatal) return;
        if (data.type === Hls.ErrorTypes.NETWORK_ERROR && retries++ < 3) hls.startLoad();
        else if (data.type === Hls.ErrorTypes.MEDIA_ERROR && retries++ < 3) hls.recoverMediaError();
        else onFatal();
      });
      hls.loadSource(src);
      hls.attachMedia(element);
      destroy = () => hls.destroy();
    }, () => {
      if (!cancelled) onFatal();
    });
  } else {
    element.src = src;
  }
  return () => {
    cancelled = true;
    destroy?.();
    element.removeAttribute('src');
    element.load();
  };
}
