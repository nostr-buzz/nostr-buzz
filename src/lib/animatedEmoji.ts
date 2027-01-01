import lottie from 'lottie-web/build/player/lottie_light';

/** Gzipped Lottie files, each downloaded when its emoji is first seen (src/assets/emoji/README.md). */
const FILES: Record<string, string> = import.meta.glob('../assets/emoji/*.bin', { eager: true, query: '?url&no-inline', import: 'default' });

const loaded = new Map<string, Promise<string | undefined>>();

/** The file's name: the emoji's code points, without the one that only asks for a colour picture. */
const nameOf = (emoji: string) => Array.from(emoji, (sign) => sign.codePointAt(0)?.toString(16)).filter((code) => code !== 'fe0f').join('-');

async function download(url: string): Promise<string | undefined> {
  const response = await fetch(url);
  if (!response.ok || !response.body) return undefined;
  return await new Response(response.body.pipeThrough(new DecompressionStream('gzip'))).text();
}

/** The animation of `emoji` as JSON text, or nothing when there is none or it can't be loaded now. */
export function loadAnimatedEmoji(emoji: string): Promise<string | undefined> {
  const name = nameOf(emoji);
  const url = FILES[`../assets/emoji/${name}.bin`];
  if (!url || typeof DecompressionStream === 'undefined') return Promise.resolve(undefined);
  let job = loaded.get(name);
  if (!job) {
    job = download(url).catch(() => undefined);
    loaded.set(name, job);
    // A failed download may work next time.
    void job.then((text) => { if (!text) loaded.delete(name); });
  }
  return job;
}

export interface AnimatedEmoji {
  /** Moves once, unless it is moving already. */
  play(): void;
  destroy(): void;
}

/** Draws the emoji at rest. It moves from that pose, past the end, and back to it. */
export function drawAnimatedEmoji(container: HTMLElement, text: string): AnimatedEmoji {
  // The player changes the data it gets, so each one has its own copy.
  const data = JSON.parse(text) as { rest: number };
  const item = lottie.loadAnimation({ container, renderer: 'svg', loop: false, autoplay: false, animationData: data });
  const total = item.totalFrames;
  const parts: [number, number][] = [];
  if (data.rest < total - 2) parts.push([data.rest, total]);
  if (data.rest > 2) parts.push([0, data.rest + 1]);
  item.goToAndStop(data.rest, true);
  return {
    play: () => { if (item.isPaused) item.playSegments(parts, true); },
    destroy: () => item.destroy(),
  };
}
