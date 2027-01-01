import { createPrivateKey, sign } from 'node:crypto';
import http2 from 'node:http2';

/**
 * Notifications for the iPhone app (ios/), sent to Apple directly: a web view has no Web Push.
 *
 * Apple can read these, so they only say what kind of thing happened. Names, words and the
 * encrypted event stay out. The app translates the text (ios/NostrBuzz/Localizable.xcstrings).
 */

const TOPIC = 'buzz.nostr.app';
const NATIVE = /^https:\/\/api\.(?:sandbox\.)?push\.apple\.com\/3\/device\/[0-9a-f]{64,200}$/;
/** Apple refuses a token older than an hour, and one renewed more often than every 20 minutes. */
const TOKEN_MS = 45 * 60_000;

export const isNativeEndpoint = (endpoint) => typeof endpoint === 'string' && NATIVE.test(endpoint);

const SOCIAL = {
  like: 'New like', follow: 'New follower', mention: 'You were mentioned', reply: 'New reply', repost: 'New repost',
};

/**
 * What the app shows for a payload made for the web, or undefined for nothing: other short-lived
 * wraps (a hang-up, say) look like a call from here, and must not alert.
 */
export function nativeNotice(payload, kind) {
  let data;
  try { data = JSON.parse(payload); } catch { return undefined; }
  if (data?.web_push) {
    const test = data.notification?.data?.t === 't';
    return { text: test ? 'Test call' : 'Incoming call', path: test ? '/settings' : '/', call: true, ...(test && { test: String(data.notification.data.id ?? '') }) };
  }
  if (data?.t === 't' && data.c === 1) return { text: 'Test call', path: '/settings', call: true, test: '' };
  if (kind === 'urgent') return undefined;
  if (kind === 'zap' || data?.e?.kind === 9735) return { text: 'You received a zap', path: '/wallet' };
  if (data?.t === 'e' || data?.t === 'r') return { text: 'New message', path: '/', ...(data.silent === 1 && { silent: true }) };
  if (data?.t === 'm') return { text: 'Reminder', path: '/' };
  if (data?.t === 's' && Object.hasOwn(SOCIAL, data.type)) return { text: SOCIAL[data.type], path: '/social/notifications' };
  if (data?.t === 't') return { text: 'Notifications work', path: '/settings', test: '' };
  return undefined;
}

export function nativeBody({ text, path, call, test, silent }) {
  return JSON.stringify({
    aps: { alert: { 'loc-key': text }, ...(!silent && { sound: 'default' }), ...(!call && { 'thread-id': path }) },
    path,
    ...(test !== undefined && { test }),
  });
}

/** `key` is Apple's .p8 file in base64. Undefined when the server has none. */
export function openApns({ key, keyId, teamId }, connect = http2.connect) {
  if (!key || !keyId || !teamId) return undefined;
  const privateKey = createPrivateKey(Buffer.from(key, 'base64').toString('utf8'));
  const sessions = new Map();
  let token;

  function bearer() {
    if (token && Date.now() - token.at < TOKEN_MS) return token.value;
    const part = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
    const text = `${part({ alg: 'ES256', kid: keyId })}.${part({ iss: teamId, iat: Math.floor(Date.now() / 1000) })}`;
    token = { at: Date.now(), value: `${text}.${sign('sha256', Buffer.from(text), { key: privateKey, dsaEncoding: 'ieee-p1363' }).toString('base64url')}` };
    return token.value;
  }

  function session(origin) {
    const open = sessions.get(origin);
    if (open && !open.closed && !open.destroyed) return open;
    const made = connect(origin);
    const forget = () => { if (sessions.get(origin) === made) sessions.delete(origin); };
    made.on('error', forget);
    made.on('goaway', forget);
    made.on('close', forget);
    made.setTimeout(10 * 60_000, () => made.close());
    made.unref?.();
    sessions.set(origin, made);
    return made;
  }

  /** Resolves to the HTTP status, 410 for a device that is gone, 0 when Apple didn't answer. */
  return function send(endpoint, notice, ttl, timeoutMs = 10_000) {
    const url = new URL(endpoint);
    return new Promise((resolve) => {
      let status = 0;
      let answer = '';
      let request;
      const timer = setTimeout(() => {
        request?.close(http2.constants.NGHTTP2_CANCEL);
        // A connection that went silent would swallow the next one too.
        sessions.get(url.origin)?.destroy();
        resolve(0);
      }, timeoutMs);
      const done = (value) => { clearTimeout(timer); resolve(value); };
      try {
        request = session(url.origin).request({
          ':method': 'POST', ':path': url.pathname, authorization: `bearer ${bearer()}`,
          'apns-topic': TOPIC, 'apns-push-type': 'alert', 'apns-priority': '10',
          'apns-expiration': String(Math.floor(Date.now() / 1000) + Math.max(1, Math.floor(ttl))),
          ...(notice.call && { 'apns-collapse-id': 'call' }),
        });
        request.setEncoding('utf8');
        request.on('response', (headers) => { status = Number(headers[':status']); });
        request.on('data', (chunk) => { if (answer.length < 1000) answer += chunk; });
        request.on('error', () => done(0));
        request.on('end', () => done(status === 400 && answer.includes('BadDeviceToken') ? 410 : status));
        request.end(nativeBody(notice));
      } catch {
        done(0);
      }
    });
  };
}
