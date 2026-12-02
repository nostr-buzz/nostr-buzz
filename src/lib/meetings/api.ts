import type { NostrSigner } from '@nostrify/nostrify';
import { getToken } from 'nostr-tools/nip98';
import { z } from 'zod';

const roomInfo = z.object({
  slug: z.string(), title: z.string(), locked: z.boolean(), owner: z.string().regex(/^[a-f0-9]{64}$/),
});
const admission = z.object({ url: z.string().url(), token: z.string().min(1), identity: z.string().min(1) });

/** Only the broker sets participant metadata on meeting grants. */
export function hasHostRole(metadata?: string) {
  if (!metadata) return false;
  try {
    const value: unknown = JSON.parse(metadata);
    return !!value && typeof value === 'object' && 'host' in value && value.host === true;
  } catch {
    return false;
  }
}

export function roomSlug(value: string) {
  return value.trim().normalize('NFC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '');
}

export function validSlug(value: string) {
  return Array.from(value).length <= 60 && /^[\p{L}\p{N}]+(?:-[\p{L}\p{N}]+)*$/u.test(value);
}

export function meetingPath(slug: string) {
  return '/meeting/' + encodeURIComponent(slug);
}

export function roomFromInvite(input: string) {
  const text = input.trim();
  if (!/[:/?#]/.test(text)) {
    const slug = roomSlug(text);
    return validSlug(slug) ? slug : undefined;
  }
  try {
    const link = new URL(text.startsWith('nostr.buzz/') ? 'https://' + text : text, location.origin);
    if (link.username || link.password || (link.origin !== location.origin && link.origin !== 'https://nostr.buzz')) return;
    const match = /^\/meeting\/([^/]+)\/?$/.exec(link.pathname);
    const slug = match && decodeURIComponent(match[1]);
    return slug && validSlug(slug) ? slug : undefined;
  } catch {
    return;
  }
}

const loopback = (hostname: string) => ['localhost', '127.0.0.1', '[::1]'].includes(hostname);
const localDev = import.meta.env.DEV && loopback(location.hostname);
const broker = import.meta.env.VITE_CALL_BROKER_URL?.trim() || (localDev ? location.origin : 'https://push.nostr.buzz');

type Author = { pubkey: string; signer: NostrSigner };

async function request(path: string, signal: AbortSignal, payload?: Record<string, string>, author?: Author) {
  const origin = new URL(broker);
  if (origin.protocol !== 'https:' && !(localDev && origin.protocol === 'http:' && loopback(origin.hostname))) {
    throw new Error('The meeting service address is invalid.');
  }
  const url = new URL('/api/meetings' + path, origin).href;
  const headers = new Headers();
  if (payload) headers.set('Content-Type', 'application/json');
  if (author) {
    const token = await getToken(url, 'POST', async template => {
      signal.throwIfAborted();
      const event = await author.signer.signEvent({
        ...template, tags: [...template.tags, ['nonce', crypto.randomUUID()]],
      });
      if (event.pubkey !== author.pubkey) throw new Error('Your account changed. Try again.');
      return event;
    }, true, payload);
    headers.set('Authorization', token);
  }
  const response = await fetch(url, {
    method: payload ? 'POST' : 'GET', headers, body: payload && JSON.stringify(payload),
    signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)]),
    credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer', redirect: 'error',
  });
  if (!response.ok) {
    const result = z.object({ error: z.string() }).safeParse(await response.json().catch(() => null));
    const messages: Record<string, string> = {
      invalid_slug: 'Use up to 60 letters, numbers or hyphens for the room link.',
      invalid_title: 'Enter a room name with up to 120 characters.',
      invalid_name: 'Enter your name using up to 80 characters.',
      invalid_password: 'Choose a shorter room password.',
      authorization_required: 'Sign in to authorize this request.',
      invalid_authorization: 'Your account could not authorize this request.',
      owner_required: 'Only the host can do this.',
      password_required: 'Check the room password and try again.',
      not_found: 'This meeting has ended or the link is incorrect.',
      slug_taken: 'This room link is already in use. Choose a different name.',
      replayed_authorization: 'Please authorize the request again.',
      rate_limited: 'Too many attempts. Please try again in a minute.',
      meeting_quota: 'The room limit has been reached. End an unused meeting and try again.',
    };
    const message = result.success && Object.hasOwn(messages, result.data.error) ? messages[result.data.error] : undefined;
    throw new Error(message ?? 'The meeting service is unavailable. Please try again.');
  }
  return response;
}

export async function createMeeting(slug: string, title: string, password: string, author: Author, signal: AbortSignal) {
  const response = await request('', signal, { slug, title, ...(password ? { password } : {}) }, author);
  return roomInfo.parse(await response.json());
}

export async function getMeeting(slug: string, signal: AbortSignal) {
  return roomInfo.parse(await (await request('/' + encodeURIComponent(slug), signal)).json());
}

export async function joinMeeting(slug: string, name: string, password: string, signal: AbortSignal, host?: Author) {
  const response = await request('/' + encodeURIComponent(slug) + '/join', signal, { name, ...(password ? { password } : {}) }, host);
  const grant = admission.parse(await response.json());
  const url = new URL(grant.url);
  if (url.username || url.password || (url.protocol !== 'wss:' && !(localDev && url.protocol === 'ws:' && loopback(url.hostname)))) {
    throw new Error('The meeting server address is invalid.');
  }
  return grant;
}

export async function endMeeting(slug: string, host: Author, signal: AbortSignal) {
  await request('/' + encodeURIComponent(slug) + '/end', signal, {}, host);
}

export function meetingError(reason: unknown) {
  if (reason instanceof TypeError) return 'Could not reach the meeting service. Check your connection and try again.';
  return reason instanceof Error ? reason.message : 'Something interrupted the meeting. Please try again.';
}
