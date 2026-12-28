import { createPrivateKey, sign } from 'node:crypto';

/**
 * Calls and notifications for the Android app (android/), sent through Google's Firebase: the app's
 * own window has no Web Push, and only the app itself can ring full screen.
 *
 * Google sees that a call was signalled to this phone. Who calls whom stays sealed in the `ring`
 * tag (NIP.md), which only the app can open. Other notifications only say what kind of thing
 * happened (nativeNotice in apns.js), and the app translates that (Notices.java).
 */

const SCOPE = 'https://www.googleapis.com/auth/firebase.messaging';

export const isCallAddress = (value) => typeof value === 'string' && /^[A-Za-z0-9_:-]{100,400}$/.test(value);

/** The app's address as a push endpoint: made up by the app, never requested. */
const APP = 'https://fcm.googleapis.com/app/';
export const isAppEndpoint = (endpoint) => typeof endpoint === 'string' && endpoint.startsWith(APP) && isCallAddress(endpoint.slice(APP.length));
export const appAddress = (endpoint) => endpoint.slice(APP.length);

/** Firebase takes only text. */
export const noticeData = ({ text, path, call, test }) => ({ say: text, path, ...(call && { call: '1' }), ...(test !== undefined && { test }) });

/** What the app needs to ring or stop ringing, or undefined for a wrap it can't read. */
export function callData(event, now = Date.now()) {
  const tag = (name) => event.tags.find((item) => item[0] === name)?.[1];
  const ring = tag('ring');
  if (event.kind !== 1059 || typeof ring !== 'string' || !/^[0-9a-f]{82,800}$/.test(ring)) return undefined;
  return { id: event.id, at: String(event.created_at), until: String(tag('expiration')), ring, now: String(now) };
}

/** `key` is Firebase's service account file in base64. Undefined when the server has none. */
export function openFcm(key, request = fetch) {
  if (!key) return undefined;
  const account = JSON.parse(Buffer.from(key, 'base64').toString('utf8'));
  const privateKey = createPrivateKey(account.private_key);
  const url = `https://fcm.googleapis.com/v1/projects/${encodeURIComponent(account.project_id)}/messages:send`;
  let access;

  async function bearer(signal) {
    if (access && access.until > Date.now()) return access.value;
    const now = Math.floor(Date.now() / 1000);
    const part = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
    const text = `${part({ alg: 'RS256', typ: 'JWT' })}.${part({ iss: account.client_email, scope: SCOPE, aud: account.token_uri, iat: now, exp: now + 3600 })}`;
    const answer = await request(account.token_uri, {
      method: 'POST', signal,
      body: new URLSearchParams({
        grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
        assertion: `${text}.${sign('sha256', Buffer.from(text), privateKey).toString('base64url')}`,
      }),
    });
    if (!answer.ok) throw new Error(`Google refused the key (${answer.status})`);
    const { access_token: value, expires_in: seconds } = await answer.json();
    access = { value, until: Date.now() + (seconds - 300) * 1000 };
    return value;
  }

  /** Resolves to the HTTP status, 410 for an app that is gone, 0 when Google didn't answer. */
  return async function send(token, data, ttl, timeoutMs = 5000) {
    const signal = AbortSignal.timeout(timeoutMs);
    try {
      const answer = await request(url, {
        method: 'POST', signal,
        headers: { authorization: `Bearer ${await bearer(signal)}`, 'content-type': 'application/json' },
        body: JSON.stringify({ message: { token, data, android: { priority: 'HIGH', ttl: `${Math.max(1, Math.floor(ttl))}s` } } }),
      });
      if (answer.ok) { await answer.body?.cancel(); return answer.status; }
      if (answer.status === 401) access = undefined;
      const text = (await answer.text()).slice(0, 4000);
      return answer.status === 404 || /SENDER_ID_MISMATCH|not a valid FCM registration token/.test(text) ? 410 : answer.status;
    } catch {
      return 0;
    }
  };
}
