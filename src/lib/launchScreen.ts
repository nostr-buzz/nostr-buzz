/**
 * iPhone and iPad open a home screen web app on a blank screen unless the page offers an
 * `apple-touch-startup-image` the exact size of the screen. Rather than ship a picture for every
 * device, paint one per orientation for this one: the bee on the app's own background. Safari
 * keeps them when the app is added, so this only runs in the browser, never in the installed app.
 */

const BEE = '/bee.png';
/** The bee's width as a share of the screen's shorter side, and its most (the file's own size). */
const BEE_SHARE = 0.32;
const BEE_MAX = 384;
const FALLBACK = '#131313';

function background(): string {
  for (const element of [document.body, document.documentElement]) {
    const color = getComputedStyle(element).backgroundColor;
    if (color && color !== 'transparent' && color !== 'rgba(0, 0, 0, 0)') return color;
  }
  return FALLBACK;
}

function paint(bee: HTMLImageElement, width: number, height: number, color: string): Promise<string | undefined> {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d');
  if (!context) return Promise.resolve(undefined);
  context.fillStyle = color;
  context.fillRect(0, 0, width, height);
  const size = Math.min(BEE_MAX, Math.round(Math.min(width, height) * BEE_SHARE));
  context.imageSmoothingQuality = 'high';
  context.drawImage(bee, Math.round((width - size) / 2), Math.round((height - size) / 2), size, size);
  // Encoding off the main thread, then a data URL: Safari stores the picture itself when adding.
  return new Promise((resolve) => {
    canvas.toBlob((blob) => {
      canvas.width = 0;
      canvas.height = 0;
      if (!blob) return resolve(undefined);
      const reader = new FileReader();
      reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : undefined);
      reader.onerror = () => resolve(undefined);
      reader.readAsDataURL(blob);
    }, 'image/png');
  });
}

/** Adds this device's launch screens (portrait and landscape). Safe to call more than once. */
export async function addLaunchScreens(): Promise<void> {
  if (document.querySelector('link[rel="apple-touch-startup-image"]')) return;
  const bee = new Image();
  bee.src = BEE;
  await bee.decode();
  const ratio = window.devicePixelRatio || 1;
  // iOS reports the screen in portrait whichever way the device is held.
  const short = Math.round(Math.min(screen.width, screen.height) * ratio);
  const long = Math.round(Math.max(screen.width, screen.height) * ratio);
  const color = background();
  for (const [orientation, width, height] of [['portrait', short, long], ['landscape', long, short]] as const) {
    const href = await paint(bee, width, height, color);
    if (!href) continue;
    const link = document.createElement('link');
    link.rel = 'apple-touch-startup-image';
    link.media = `(orientation: ${orientation})`;
    link.href = href;
    document.head.append(link);
  }
}
