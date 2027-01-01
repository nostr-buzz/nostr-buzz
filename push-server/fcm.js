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
export const noticeData = ({ text, path, call, test, silent }, id) => ({ say: text, path, ...(call && id && { id, offer: '1' }), ...(call && { call: '1' }), ...(test !== undefined && { test }), ...(silent && { silent: '1' }) });

/** What the app needs to ring or stop ringing, or undefined for a wrap it can't read. */
export function callData(event, now = Date.now()) {
  const tag = (name) => event.tags.find((item) => item[0] === name)?.[1];
  const ring = tag('ring');
  if (event.kind !== 1059 || typeof ring !== 'string' || !/^[0-9a-f]{82,800}$/.test(ring)) return undefined;
  return { id: event.id, at: String(event.created_at), until: String(tag('expiration')), ring, now: String(now) };
}

/** How long after the first try a phone that stays silent is called again. */
const AGAIN_AFTER_MS = [2500, 6000, 12_000];
const RESULTS = ['rang', 'quiet', 'silent', 'busy', 'unknown', 'late', 'blocked', 'declined'];
const REMEMBER_MS = 120_000;

/**
 * Google taking a call is not the phone ringing. The app says when it has a call, and until it does
 * the call is sent again: the app rings once however often it comes.
 */
export function callReceipts({ again = AGAIN_AFTER_MS, wait = setTimeout, stop = clearTimeout } = {}) {
  /** Every call that went to a phone, by address and id. `timers` still wait for the phone. */
  const calls = new Map();
  const counts = {};
  const key = (address, id) => `${address} ${id}`;
  const count = (what) => { counts[what] = (counts[what] ?? 0) + 1; };
  const quiet = (call) => {
    call.done = true;
    for (const timer of call.timers.splice(0)) stop(timer);
  };
  const receipts = {
    /** Before it is sent: the phone can be faster than Google's answer. */
    open(address, id) {
      const entry = key(address, id);
      let call = calls.get(entry);
      if (!call) {
        calls.set(entry, call = { timers: [], done: false });
        wait(() => calls.delete(entry), REMEMBER_MS)?.unref?.();
        count('sent');
      }
      return call;
    },
    /** `send` runs until the app answers or `ttl` seconds are over. */
    expect(address, id, ttl, send) {
      const call = receipts.open(address, id);
      if (call.done || call.timers.length) return;
      call.timers = again.filter((ms) => ms < (ttl - 2) * 1000).map((ms) => wait(() => { count('again'); send(ttl - ms / 1000); }, ms));
      call.timers.push(wait(() => { if (!call.done) { call.done = true; count('noAnswer'); } }, ttl * 1000));
      for (const timer of call.timers) timer?.unref?.();
    },
    /** False when no such call went to this phone. */
    got(address, id, result) {
      const call = calls.get(key(address, id));
      if (!call || !RESULTS.includes(result)) return false;
      if (!call.done || result === 'declined') count(result);
      quiet(call);
      return true;
    },
    /** The call is answered or over: nothing to send again. */
    settle(address) {
      for (const [entry, call] of calls) {
        if (call.done || !entry.startsWith(`${address} `)) continue;
        quiet(call);
        count('settled');
      }
    },
    counts: () => ({ ...counts }),
  };
  return receipts;
}

/** What the caller is told of each receipt. Nothing of the rest: someone muted or unknown can't find that out. */
const TOLD = { rang: 'ringing', quiet: 'ringing', busy: 'busy', declined: 'declined' };

/**
 * Passes what became of a call back to whoever made it, while the called phone can't do so itself:
 * the app has no key to sign with. Only the caller knows the random `reply` it is asked for with.
 */
export function callReplies({ wait = setTimeout, stop = clearTimeout } = {}) {
  const byId = new Map();
  const byReply = new Map();
  return {
    open(id, reply) {
      if (byId.has(id) || byReply.has(reply)) return;
      const call = { state: '', waiting: new Set() };
      byId.set(id, call);
      byReply.set(reply, call);
      wait(() => { byId.delete(id); byReply.delete(reply); }, REMEMBER_MS)?.unref?.();
    },
    tell(id, result) {
      const call = byId.get(id);
      const state = TOLD[result];
      // Another of their phones may be busy or still ringing: a refusal is final.
      if (!call || !state || call.state === 'declined' || call.state === state || (call.state && state === 'busy')) return;
      call.state = state;
      for (const answer of [...call.waiting]) answer();
    },
    /** Resolves when the state is another than `had`, or after `ms` with the same. Undefined: no such call. */
    next(reply, had, ms) {
      const call = byReply.get(reply);
      if (!call) return Promise.resolve(undefined);
      if (call.state !== had || call.waiting.size >= 4) return Promise.resolve(call.state);
      return new Promise((resolve) => {
        const answer = () => { stop(timer); call.waiting.delete(answer); resolve(call.state); };
        const timer = wait(answer, ms);
        call.waiting.add(answer);
      });
    },
  };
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

  /**
   * Resolves to the HTTP status, 410 for an app that is gone, 0 when Google didn't answer.
   * `quiet` is for news the user won't see: Google slows down an app whose urgent messages show nothing.
   */
  return async function send(token, data, ttl, timeoutMs = 5000, quiet = false) {
    const signal = AbortSignal.timeout(timeoutMs);
    try {
      const answer = await request(url, {
        method: 'POST', signal,
        headers: { authorization: `Bearer ${await bearer(signal)}`, 'content-type': 'application/json' },
        body: JSON.stringify({ message: { token, data, android: { priority: quiet ? 'NORMAL' : 'HIGH', ttl: `${Math.max(1, Math.floor(ttl))}s` } } }),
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
