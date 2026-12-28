/**
 * The Android app around this page (android/). It rings full screen when a call comes in with
 * the page closed, and keeps the phone's own call list. It gets a name and a ring key
 * (lib/calls/ringTag.ts) per person who may ring, and never the account's key.
 *
 * Chrome carries the messages and vouches for the app: it opens this channel only for the app
 * named in /.well-known/assetlinks.json.
 */
import type { QuietHours } from '@/lib/quietHours';

const APP_ORIGIN = 'android-app://nostr.buzz/buzz.nostr.app';

/** Sent on `window` when the user answered or declined outside the page. */
export const PHONE_CALL_EVENT = 'nostr-buzz:phone-call';
export interface PhoneAction { action: 'answer' | 'decline' | 'hangup'; me: string; peer: string; id: string }

type ToPhone =
  | {
    do: 'people'; me: string; language: string; sound: boolean; quiet: QuietHours | null;
    people: Record<string, { key: string; name: string; mutedUntil?: number }>;
  }
  /** No call may ring: signed out, or notifications are off. */
  | { do: 'nobody' }
  | {
    do: 'call'; id: string; peer: string; out: boolean; video: boolean;
    state: 'ringing' | 'active' | 'ended';
    /** The page shows the call itself, so the phone needn't. */
    visible: boolean;
    outcome?: 'missed' | 'declined' | 'elsewhere';
  };

let port: MessagePort | undefined;
let address: string | undefined;
/** The latest answer to "who may ring", for when the app connects later. */
let people: ToPhone | undefined;
let waiting: PhoneAction | undefined;
const listeners = new Set<() => void>();
const HEX64 = /^[0-9a-f]{64}$/;

/** Where the push server reaches the app for a call. Undefined outside the app, or while it can't ring. */
export const phoneCallAddress = (): string | undefined => address;

export function subscribePhoneApp(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function tellPhone(message: ToPhone): void {
  if (message.do !== 'call') people = message;
  port?.postMessage(JSON.stringify(message));
}

/** What the user chose on the phone's call screen, once. */
export function takePhoneAction(): PhoneAction | undefined {
  const action = waiting;
  waiting = undefined;
  return action;
}

function receive(data: unknown): void {
  let news: Record<string, unknown> | null;
  try {
    news = typeof data === 'string' ? JSON.parse(data) as Record<string, unknown> | null : null;
  } catch {
    return;
  }
  if (news?.type === 'address') {
    address = typeof news.address === 'string' && /^[\w:-]{100,400}$/.test(news.address) ? news.address : undefined;
    for (const listener of listeners) listener();
  } else if (news?.type === 'answer' || news?.type === 'decline' || news?.type === 'hangup') {
    const { me, peer, id } = news;
    if (![me, peer, id].every((value) => typeof value === 'string' && HEX64.test(value))) return;
    waiting = { action: news.type, me: me as string, peer: peer as string, id: id as string };
    window.dispatchEvent(new CustomEvent(PHONE_CALL_EVENT));
  }
}

export function listenToPhoneApp(): void {
  window.addEventListener('message', (event) => {
    if (event.origin !== APP_ORIGIN || !event.ports[0]) return;
    port = event.ports[0];
    port.onmessage = ({ data }: MessageEvent<unknown>) => receive(data);
    port.postMessage(JSON.stringify(people ?? { do: 'hello' }));
    // The app can ring once notifications are allowed.
    void navigator.permissions?.query({ name: 'notifications' }).then((permission) => {
      permission.onchange = () => port?.postMessage(JSON.stringify({ do: 'hello' }));
    }).catch(() => undefined);
  });
}
