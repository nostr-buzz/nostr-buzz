/**
 * The unread count on the app's icon.
 *
 * - Installed app (iOS 16.4+, Android, desktop): the system badge via the Badging API.
 *   iOS only shows it once notifications are allowed, so the count is applied again
 *   whenever the app comes back or permission changes.
 * - Browser tab: the number is drawn onto the tab's icon (favicon).
 * The service worker keeps counting from the stored number while the app is closed.
 */
import { hasNativePush, setNativeBadge } from '@/lib/push/native';
import { pushSet } from '@/lib/push/store';

const FAVICON = '/favicon.png';
const SIZE = 64;

let current = 0;
let listening = false;
let faviconImage: Promise<HTMLImageElement | undefined> | undefined;

type BadgeNavigator = Navigator & {
  setAppBadge?: (count?: number) => Promise<void>;
  clearAppBadge?: () => Promise<void>;
};

function applySystemBadge(count: number) {
  if (hasNativePush()) {
    setNativeBadge(count);
    return;
  }
  try {
    const nav = navigator as BadgeNavigator;
    if (count > 0) void nav.setAppBadge?.(count).catch(() => undefined);
    else void nav.clearAppBadge?.().catch(() => undefined);
  } catch {
    // Badges are optional.
  }
}

function loadFavicon(): Promise<HTMLImageElement | undefined> {
  faviconImage ??= new Promise((resolve) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => resolve(undefined);
    image.src = FAVICON;
  });
  return faviconImage;
}

function faviconLink(): HTMLLinkElement {
  let link = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
  if (!link) {
    link = document.createElement('link');
    link.rel = 'icon';
    document.head.appendChild(link);
  }
  return link;
}

/** The tab icon with a red count bubble in its corner (or the plain icon for 0). */
async function applyFavicon(count: number) {
  const link = faviconLink();
  if (count <= 0) {
    link.type = 'image/png';
    link.href = FAVICON;
    return;
  }
  const image = await loadFavicon();
  if (!image || count !== current) return;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = SIZE;
  const context = canvas.getContext('2d');
  if (!context) return;
  context.drawImage(image, 0, 0, SIZE, SIZE);

  const text = count > 99 ? '99+' : String(count);
  const radius = 17;
  const width = Math.max(radius * 2, text.length * 15 + 12);
  const x = SIZE - width;
  context.fillStyle = '#e11d48';
  context.beginPath();
  context.roundRect(x, 0, width, radius * 2, radius);
  context.fill();
  context.fillStyle = '#ffffff';
  context.font = `bold ${text.length > 2 ? 20 : 26}px system-ui, -apple-system, sans-serif`;
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  context.fillText(text, x + width / 2, radius + 1);

  link.type = 'image/png';
  link.href = canvas.toDataURL('image/png');
}

function isInstalled(): boolean {
  return (
    window.matchMedia?.('(display-mode: standalone)').matches === true ||
    (navigator as { standalone?: boolean }).standalone === true
  );
}

function apply() {
  applySystemBadge(current);
  // An installed app has no tab; the system badge is the one people see.
  if (!isInstalled()) void applyFavicon(current);
}

function listen() {
  if (listening) return;
  listening = true;
  // iOS may drop a badge set before notifications were allowed, or while the app slept.
  document.addEventListener('visibilitychange', apply);
  window.addEventListener('focus', apply);
  void navigator.permissions
    ?.query({ name: 'notifications' })
    .then((status) => status.addEventListener('change', apply))
    .catch(() => undefined);
}

/** Show `count` unread messages on the app icon (0 clears it). */
export function setUnreadBadge(count: number): void {
  if (typeof window === 'undefined') return;
  current = Math.max(0, Math.floor(count));
  void pushSet('badge', current);
  listen();
  apply();
}
