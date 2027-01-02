/**
 * The Android app around this page (android/). It rings full screen when a call comes in with
 * the page closed, and keeps the phone's own call list. It gets a name and a ring key
 * (lib/calls/ringTag.ts) per person who may ring, and never the account's key.
 */
import { type AndroidNews, inAndroidApp, onAndroidNews, tellAndroid } from '@/lib/androidApp';
import { PUSH_SERVER } from '@/lib/push/client';
import type { QuietHours } from '@/lib/quietHours';

/** Sent on `window` when the user answered or declined outside the page. */
export const PHONE_CALL_EVENT = 'nostr-buzz:phone-call';
export interface PhoneAction { action: 'answer' | 'decline' | 'hangup'; me: string; peer: string; id: string }

type ToPhone =
  | {
    do: 'people'; me: string; language: string; sound: boolean; quiet: QuietHours | null;
    /** The app lock is on, so a call can only be taken once the page is open. */
    lock: boolean;
    /** False while the page is still loading: the app keeps the people it knows, except `gone`. */
    whole: boolean;
    gone: string[];
    /** People not in the list may ring too, without a name until the page opens. */
    strangers: boolean;
    people: Record<string, { key: string; name: string; mutedUntil?: number }>;
    /** Whose calls can come in, and the ones that stay quiet. */
    groups: Record<string, { name: string; mutedUntil?: number }>;
  }
  /** No call may ring: signed out, or notifications are off. */
  | { do: 'nobody' }
  | {
    do: 'call'; id: string; peer: string; out: boolean; video: boolean;
    state: 'ringing' | 'active' | 'ended';
    /** The page shows the call itself, so the phone needn't. */
    visible: boolean;
    outcome?: 'missed' | 'declined' | 'elsewhere';
    /** Back from hold: the phone saw it end when the other call took over. */
    resumed?: boolean;
  }
  /** Where the call sounds. Empty: only tell where it does now. */
  | { do: 'route'; to: PhoneRoute | '' };

export type PhoneRoute = 'earpiece' | 'speaker' | 'bluetooth' | 'wired';
export interface PhoneAudio { route: PhoneRoute; routes: PhoneRoute[] }
const ROUTES: readonly unknown[] = ['earpiece', 'speaker', 'bluetooth', 'wired'];
const isRoute = (value: unknown): value is PhoneRoute => ROUTES.includes(value);

let audio: PhoneAudio | undefined;
/** Where the call sounds and could sound. Undefined outside the app, where the browser decides. */
export const phoneAudio = (): PhoneAudio | undefined => audio;

let address: string | undefined;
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
  // The next call starts where the phone puts it.
  if (message.do === 'call' && message.state === 'ended' && audio) {
    audio = undefined;
    for (const listener of listeners) listener();
  }
  tellAndroid(message);
}

/** What the user chose on the phone's call screen, once. */
export function takePhoneAction(): PhoneAction | undefined {
  const action = waiting;
  waiting = undefined;
  return action;
}

function receive(news: AndroidNews): void {
  if (news.type === 'address') {
    address = typeof news.address === 'string' && /^[\w:-]{100,400}$/.test(news.address) ? news.address : undefined;
    for (const listener of listeners) listener();
  } else if (news.type === 'audio') {
    const routes = String(news.routes).split(',').filter(isRoute);
    audio = isRoute(news.route) ? { route: news.route, routes } : undefined;
    for (const listener of listeners) listener();
  } else if (news.type === 'answer' || news.type === 'decline' || news.type === 'hangup') {
    const { me, peer, id } = news;
    if (![me, peer, id].every((value) => typeof value === 'string' && HEX64.test(value))) return;
    waiting = { action: news.type, me: me as string, peer: peer as string, id: id as string };
    window.dispatchEvent(new CustomEvent(PHONE_CALL_EVENT));
  }
}

export function listenToPhoneApp(): void {
  if (!inAndroidApp()) return;
  onAndroidNews(receive);
  tellAndroid({ do: 'hello', server: PUSH_SERVER });
}
