/**
 * Declarative Web Push (Safari on iOS, iPadOS and macOS).
 *
 * An ordinary push only becomes a notification if the page's service worker runs and shows
 * one. On an iPhone that can fail or be late, and then an incoming call is simply lost. A
 * declarative push carries a ready-made notification: the system shows it by itself when
 * the worker does not show one in time.
 *
 * The server cannot read a call invitation (it is encrypted for the phone), so the
 * ready-made text names nobody. The worker still gets the invitation in `data` and, when
 * it runs, replaces the plain notification with the real one: the caller's name, Answer.
 *
 * Other browsers hand the same JSON to the service worker as usual.
 * https://webkit.org/blog/16535/meet-declarative-web-push/
 */

/** Web Push payloads are capped near 4 KB after encryption overhead. */
const MAX_BYTES = 3900;

/** Safari's push service. Only its devices understand a declarative message. */
export function isApplePush(endpoint) {
  try {
    const host = new URL(endpoint).hostname.toLowerCase();
    return host === 'push.apple.com' || host.endsWith('.push.apple.com');
  } catch {
    return false;
  }
}

/**
 * Wrap the push that carries a call invitation. `payloadJson` is what would be sent
 * anyway; `appUrl` is where a tap on the plain notification leads (the app itself).
 * Returns undefined when it cannot be wrapped, and the caller sends `payloadJson` as is.
 */
export function declarativeCallPush(payloadJson, appUrl) {
  let navigate;
  let data;
  try {
    const url = new URL(appUrl);
    if (url.protocol !== 'https:') return undefined;
    navigate = url.href;
    data = JSON.parse(payloadJson);
  } catch {
    return undefined;
  }
  if (!data || typeof data !== 'object') return undefined;
  const test = data.t === 't' && data.c === 1;
  const message = JSON.stringify({
    web_push: 8030,
    // Let the service worker replace this with the full notification when it runs.
    mutable: true,
    notification: {
      title: 'nostr.buzz',
      body: test ? '📞 Test call notification' : '📞 Incoming call',
      navigate: test ? new URL('/settings', navigate).href : navigate,
      tag: test ? `nostr-buzz-test-call:${data.id}` : 'nostr-buzz-call',
      requireInteraction: true,
      data,
    },
  });
  return Buffer.byteLength(message) <= MAX_BYTES ? message : undefined;
}
