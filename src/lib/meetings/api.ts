import { t } from '@/lib/i18n';
import { NSecSigner, type NostrSigner } from '@nostrify/nostrify';
import { generateSecretKey, getPublicKey } from 'nostr-tools/pure';
import { signedToken } from '@/lib/serverTime';
import { z } from 'zod';
import { reminderOptions } from './calendar';

const schedule = z.object({
  startsAt: z.number().int().positive().max(253402300799),
  reminderMinutes: z.literal(reminderOptions).nullable(),
});
const roomInfo = z.object({
  slug: z.string().refine(validSlug), title: z.string(), locked: z.boolean(), owner: z.string().regex(/^[a-f0-9]{64}$/),
  entryLocked: z.boolean().default(false), waitingRoom: z.boolean().default(false),
  /** An audio room: the host speaks, the others listen until invited to speak. */
  audio: z.boolean().default(false),
  schedule: schedule.optional(),
});
export type MeetingInfo = z.infer<typeof roomInfo>;

/** The normal room API resolves a slug. Planned links also identify the host and entry policy. */
export function verifyPlannedRoom(room: MeetingInfo, plan: Pick<MeetingInfo, 'slug' | 'owner' | 'locked' | 'waitingRoom'>) {
  if (room.slug !== plan.slug || room.owner !== plan.owner || room.locked !== plan.locked || room.waitingRoom !== plan.waitingRoom) {
    throw new Error(t('The room does not match this invitation.'));
  }
  return room;
}
const admission = z.object({ url: z.string().url(), token: z.string().min(1), identity: z.string().min(1) });
const pending = z.object({ waiting: z.literal(true), ticket: z.string().min(1) });
const moderation = z.object({
  locked: z.boolean(),
  waiting: z.array(z.object({ ticket: z.string(), name: z.string() })),
});
export type MeetingAction = { action: 'list' | 'lock' | 'unlock' }
  | { action: 'approve' | 'deny'; ticket: string }
  | { action: 'mute' | 'remove'; identity: string }
  /** Audio rooms: give a listener the microphone, or take it back. */
  | { action: 'speak' | 'listen'; identity: string };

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

/** Someone's place in an audio room, as the broker wrote it in their metadata. */
export function audioRoleOf(metadata?: string): { host: boolean; speaker: boolean; pubkey?: string } {
  try {
    const value: unknown = JSON.parse(metadata ?? '');
    if (!value || typeof value !== 'object') return { host: false, speaker: false };
    const role = value as Record<string, unknown>;
    const pubkey = typeof role.pubkey === 'string' && /^[0-9a-f]{64}$/.test(role.pubkey) ? role.pubkey : undefined;
    return { host: role.host === true, speaker: role.host === true || role.speaker === true, pubkey };
  } catch {
    return { host: false, speaker: false };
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

export type MeetingAuthor = { pubkey: string; signer: NostrSigner };

export function temporaryMeetingIdentity(): MeetingAuthor {
  const secret = generateSecretKey();
  return { pubkey: getPublicKey(secret), signer: new NSecSigner(secret) };
}

export class MeetingServiceError extends Error {
  constructor(message: string, readonly status: number, readonly code?: string) { super(message); }
}

async function request(path: string, signal: AbortSignal, payload?: Record<string, string | boolean>, author?: MeetingAuthor) {
  const origin = new URL(broker);
  if (origin.protocol !== 'https:' && !(localDev && origin.protocol === 'http:' && loopback(origin.hostname))) {
    throw new Error(t('The meeting service address is invalid.'));
  }
  const url = new URL('/api/meetings' + path, origin).href;
  const headers = new Headers();
  if (payload) headers.set('Content-Type', 'application/json');
  if (author) {
    const token = await signedToken(url, 'POST', async template => {
      signal.throwIfAborted();
      const event = await author.signer.signEvent({
        ...template, tags: [...template.tags, ['nonce', crypto.randomUUID()]],
      });
      if (event.pubkey !== author.pubkey) throw new Error(t('Your account changed. Try again.'));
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
      invalid_slug: t('Use up to 60 letters, numbers or hyphens for the room link.'),
      reserved_slug: t('Choose a different room link.'),
      invalid_schedule: t('Choose a valid future start time.'),
      invalid_reminder: t('Choose a calendar reminder from the list.'),
      invalid_title: t('Enter a room name with up to 120 characters.'),
      invalid_name: t('Enter your name using up to 80 characters.'),
      invalid_password: t('Choose a shorter room password.'),
      authorization_required: t('Sign in to authorize this request.'),
      invalid_authorization: t('Your account could not authorize this request.'),
      owner_required: t('Only the host can do this.'),
      password_required: t('Check the room password and try again.'),
      not_found: t('This meeting has ended or the link is incorrect.'),
      slug_taken: t('This room link is already in use. Choose a different name.'),
      replayed_authorization: t('Please authorize the request again.'),
      room_locked: t('The host has locked this meeting.'),
      admission_denied: t('The host declined your request to join.'),
      admission_decided: t('Another host has already handled this request.'),
      ticket_used: t('Your admission has expired. Ask to join again.'),
      ticket_expired: t('Your request expired. Ask to join again.'),
      waiting_room_full: t('The waiting room is full. Try again shortly.'),
      participant_not_found: t('This person has already left the meeting.'),
      rate_limited: t('Too many attempts. Please try again in a minute.'),
      meeting_quota: t('The room limit has been reached. End an unused meeting and try again.'),
    };
    const message = result.success && Object.hasOwn(messages, result.data.error) ? messages[result.data.error] : undefined;
    throw new MeetingServiceError(message ?? t('The meeting service is unavailable. Please try again.'), response.status,
      result.success ? result.data.error : undefined);
  }
  return response;
}

export async function createMeeting(slug: string, title: string, password: string, author: MeetingAuthor, signal: AbortSignal, waitingRoom = false, audio = false) {
  const response = await request('', signal, { slug, title,
    ...(password ? { password } : {}), ...(waitingRoom ? { waitingRoom } : {}), ...(audio ? { audio } : {}) }, author);
  return roomInfo.parse(await response.json());
}

export async function getMeeting(slug: string, signal: AbortSignal) {
  return roomInfo.parse(await (await request('/' + encodeURIComponent(slug), signal)).json());
}

async function readAdmission(response: Response) {
  const data: unknown = await response.json();
  if (response.status === 202) return pending.parse(data);
  const grant = admission.parse(data);
  const url = new URL(grant.url);
  if (url.username || url.password || (url.protocol !== 'wss:' && !(localDev && url.protocol === 'ws:' && loopback(url.hostname)))) {
    throw new Error(t('The meeting server address is invalid.'));
  }
  return grant;
}

export async function joinMeeting(slug: string, name: string, password: string, signal: AbortSignal, author?: MeetingAuthor, observer?: string) {
  return readAdmission(await request('/' + encodeURIComponent(slug) + '/join', signal, {
    name, ...(password ? { password } : {}), ...(observer ? { observer } : {}),
  }, author));
}

export async function checkAdmission(slug: string, ticket: string, guest: MeetingAuthor, signal: AbortSignal) {
  return readAdmission(await request('/' + encodeURIComponent(slug) + '/admission', signal, { ticket }, guest));
}

export function retryAdmission(reason: unknown) {
  return reason instanceof TypeError || (reason instanceof DOMException && reason.name === 'TimeoutError') ||
    (reason instanceof MeetingServiceError && (reason.status >= 500 || reason.status === 429));
}

export async function cancelAdmission(slug: string, ticket: string, guest: MeetingAuthor) {
  await request('/' + encodeURIComponent(slug) + '/admission', AbortSignal.timeout(5000), { ticket, cancel: true }, guest);
}

export async function moderateMeeting(slug: string, action: MeetingAction, author: MeetingAuthor, signal: AbortSignal) {
  const response = await request('/' + encodeURIComponent(slug) + '/moderate', signal, action, author);
  return moderation.parse(await response.json());
}

export async function endMeeting(slug: string, host: MeetingAuthor, signal: AbortSignal) {
  const response = await request('/' + encodeURIComponent(slug) + '/end', signal, {}, host);
  if (response.status !== 204) throw new Error(t('Could not end the meeting. Try again.'));
}

export function meetingError(reason: unknown) {
  if (reason instanceof TypeError) return t('Could not reach the meeting service. Check your connection and try again.');
  return reason instanceof Error ? reason.message : t('Something interrupted the meeting. Please try again.');
}
