import { t } from '@/lib/i18n';
import { nip19 } from 'nostr-tools';

import { parseInviteLink } from '@/lib/groups/groups';
import { addressOf } from '@/lib/profilePath';
import { sanitizeUrl } from '@/lib/sanitize';
import { parseNwcUri } from '@/lib/wallet/nwc';
import { isPaymentLink, paymentRequest, type PaymentRequest } from '@/lib/wallet/paymentRequest';

export type WalletScan =
  | { type: 'payment'; request: PaymentRequest }
  | { type: 'connect'; uri: string; relayHost: string };

type ScannedCode =
  | WalletScan
  | { type: 'profile'; pubkey: string }
  | { type: 'route'; path: string }
  | { type: 'website'; url: string }
  | { type: 'unsupported'; message: string };

function nostrIdentifier(value: string): ScannedCode | undefined {
  if (/^nsec1/i.test(value)) return { type: 'unsupported', message: t('This is a private key. Scan a public profile code instead.') };
  if (!/^(npub|nprofile|note|nevent|naddr)1/i.test(value)) return;
  try {
    const id = value.toLowerCase();
    if (id !== value && value.toUpperCase() !== value) return;
    const decoded = nip19.decode(id);
    if (decoded.type === 'npub') return { type: 'profile', pubkey: decoded.data };
    if (decoded.type === 'nprofile') return { type: 'profile', pubkey: decoded.data.pubkey };
    if (decoded.type === 'note' || decoded.type === 'nevent' || decoded.type === 'naddr') {
      return { type: 'route', path: '/' + id };
    }
  } catch {
    // Invalid checksum or missing identifier fields.
  }
}

/** Classify locally before opening a destination or offering an external link. */
export function parseScannedCode(raw: string): ScannedCode {
  const text = raw.trim();
  const unknown = { type: 'unsupported', message: t('This QR code has no supported action in nostr.buzz.') } as const;
  if (!text || text.length > 8192) return unknown;
  const bare = text.replace(/^(?:web\+)?nostr:(?:\/\/)?/i, '');
  if (/^[0-9a-f]{64}$/i.test(bare)) return { type: 'profile', pubkey: bare.toLowerCase() };
  const direct = nostrIdentifier(bare);
  if (direct) return direct;

  // Another app asking to log in with this account: Settings, Connected apps, connects it.
  if (/^nostrconnect:\/\//i.test(text)) return { type: 'route', path: '/settings?connect=' + encodeURIComponent(text) };
  if (/^bunker:\/\//i.test(text)) return { type: 'unsupported', message: t('This is a login code. Paste it in the app that asks for it.') };

  if (/^nostr\+walletconnect:/i.test(text)) {
    try {
      const connection = parseNwcUri(text);
      return { type: 'connect', uri: text, relayHost: new URL(connection.relays[0]).host };
    } catch {
      return { type: 'unsupported', message: t('This wallet connection code is incomplete.') };
    }
  }

  // These QR types have a recognizable purpose, but no matching action in the app.
  if (/^WIFI:/i.test(text)) return { type: 'unsupported', message: t('Wi-Fi network. Use your phone’s camera to join it.') };
  if (/^BEGIN:VCARD\b/i.test(text)) return { type: 'unsupported', message: t('Contact card. Use your contacts app to save it.') };
  if (/^mailto:/i.test(text)) return { type: 'unsupported', message: t('Email link. Open it with your email app.') };
  if (/^(tel|sms|smsto):/i.test(text)) return { type: 'unsupported', message: t('Phone number. Open it with your phone or messaging app.') };

  let url: URL | undefined;
  if (/^https?:\/\//i.test(text)) {
    try {
      url = new URL(text);
    } catch {
      return unknown;
    }
    if (url.username || url.password) return unknown;
  }

  if (/^(?:lightning:|bitcoin:|lnurlp:|lnurl1|ln(?:bc|tb|sb)[0-9])/i.test(text)
      || (!url && /^[^\s:@/]+@[^\s:@/]+$/.test(text))
      || (url && isPaymentLink(url)) || url?.pathname.startsWith('/.well-known/lnurlp/')) {
    try {
      return { type: 'payment', request: paymentRequest(text) };
    } catch (reason) {
      return { type: 'unsupported', message: reason instanceof Error ? reason.message : t('Invalid Lightning payment request.') };
    }
  }

  if (!url) return unknown;
  const segments = url.pathname.split('/').filter(Boolean);
  const ours = url.origin === 'https://nostr.buzz' || url.origin === globalThis.location?.origin;
  // A Buzz Connect pairing code: open the page, which joins at once.
  if (ours && segments.length === 1 && segments[0] === 'buzz-connect' && /^#bc1\./.test(url.hash) && !url.search) {
    return { type: 'route', path: `/buzz-connect${url.hash}` };
  }
  if (ours && segments[0] === 'join') {
    return segments.length === 2 && parseInviteLink(segments[1], url.hash)
      ? { type: 'route', path: `/join/${segments[1]}${url.hash}` }
      : { type: 'unsupported', message: t('This group invite is incomplete. Ask for a new link.') };
  }
  for (const segment of segments) {
    try {
      const identifier = nostrIdentifier(decodeURIComponent(segment));
      if (identifier) return identifier;
    } catch {
      return unknown;
    }
  }
  // Our own links to people: nostr.buzz/name and nostr.buzz/name@site.com.
  if (ours && segments.length === 1 && addressOf(segments[0])) return { type: 'route', path: `/${segments[0].toLowerCase()}` };
  const safe = sanitizeUrl(url.href);
  return safe ? { type: 'website', url: safe } : unknown;
}

/* --------------------------------- decoding -------------------------------- */

interface Detector {
  detect(source: ImageBitmapSource): Promise<{ rawValue: string }[]>;
}

interface DetectorConstructor {
  new (options: { formats: string[] }): Detector;
  getSupportedFormats(): Promise<string[]>;
}

let detector: Promise<Detector | undefined> | undefined;

/** The browser's built-in barcode reader (fast, off the main thread) where it exists. */
function nativeDetector(): Promise<Detector | undefined> {
  detector ??= (async () => {
    try {
      const Constructor = (globalThis as { BarcodeDetector?: DetectorConstructor }).BarcodeDetector;
      if (!Constructor || !(await Constructor.getSupportedFormats()).includes('qr_code')) return undefined;
      return new Constructor({ formats: ['qr_code'] });
    } catch {
      return undefined;
    }
  })();
  return detector;
}

let jsQR: Promise<typeof import('jsqr').default> | undefined;

/**
 * Read a QR code from a camera frame or a photo. Returns its text, or `undefined`.
 * `canvas` is scratch space for the JavaScript decoder (Safari, Firefox).
 */
export async function decodeQr(
  source: HTMLVideoElement | ImageBitmap,
  canvas: HTMLCanvasElement,
  photo = false,
): Promise<string | undefined> {
  const width = source instanceof HTMLVideoElement ? source.videoWidth : source.width;
  const height = source instanceof HTMLVideoElement ? source.videoHeight : source.height;
  if (!width || !height) return undefined;

  const native = await nativeDetector();
  if (native) {
    try {
      const [found] = await native.detect(source);
      if (found?.rawValue) return found.rawValue;
    } catch {
      // Fall through to the JavaScript decoder.
    }
  }

  // The viewfinder is centered. Keep its pixels instead of shrinking an entire
  // widescreen camera frame. A photo can contain the code anywhere.
  const side = Math.min(width, height);
  const cropWidth = photo ? width : side;
  const cropHeight = photo ? height : side;
  const scale = Math.min(1, (photo ? 1600 : 960) / Math.max(cropWidth, cropHeight));
  canvas.width = Math.max(1, Math.round(cropWidth * scale));
  canvas.height = Math.max(1, Math.round(cropHeight * scale));
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) return undefined;
  context.drawImage(source, (width - cropWidth) / 2, (height - cropHeight) / 2, cropWidth, cropHeight,
    0, 0, canvas.width, canvas.height);
  const image = context.getImageData(0, 0, canvas.width, canvas.height);
  jsQR ??= import('jsqr').then((module) => module.default);
  const decode = await jsQR;
  return decode(image.data, image.width, image.height, { inversionAttempts: photo ? 'attemptBoth' : 'dontInvert' })?.data || undefined;
}
