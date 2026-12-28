/**
 * Notifications inside the iPhone app (ios/NostrBuzz/Push.swift) and the Android app (Notices.java).
 * A web view has neither `Notification` nor Web Push, so the app asks the phone and passes this
 * device's address on.
 */
import { askAndroid, inAndroidApp, onAndroidNews, tellAndroid } from '@/lib/androidApp';

interface NativeState {
  permission: NotificationPermission;
  /** Where Apple or Google takes this device's notifications, once they are allowed. */
  endpoint?: string;
}

type NativeRequest = { do: 'state' | 'ask' } | { do: 'badge'; count: number };

/** What the app tells the page, as the detail of a window event. */
export type NativeNews = { type: 'open'; path: string } | { type: 'test'; id: string };
export const NATIVE_EVENT = 'nostr-buzz:native';

interface NativeHandler {
  postMessage: (message: NativeRequest) => Promise<unknown>;
}

const android: NativeHandler = {
  postMessage: async (message) => message.do === 'badge' ? tellAndroid(message) : askAndroid(message),
};

/** The Android app's news come over its one channel. */
export function listenToAndroidNotices(): void {
  onAndroidNews((news) => {
    const detail: NativeNews | undefined = news.type === 'open' && typeof news.path === 'string' ? { type: 'open', path: news.path }
      : news.type === 'test' && typeof news.test === 'string' ? { type: 'test', id: news.test } : undefined;
    if (detail) window.dispatchEvent(new CustomEvent(NATIVE_EVENT, { detail }));
  });
}

function handler(): NativeHandler | undefined {
  if (typeof window === 'undefined') return undefined;
  if (inAndroidApp()) return android;
  return (window as { webkit?: { messageHandlers?: { buzzPush?: NativeHandler } } }).webkit?.messageHandlers?.buzzPush;
}

export const hasNativePush = (): boolean => handler() !== undefined;

let state: NativeState = { permission: 'default' };
const listeners = new Set<() => void>();

export const nativePermission = (): NotificationPermission => state.permission;

export function subscribeNativePermission(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

async function request(what: 'state' | 'ask'): Promise<NativeState> {
  const answer = (await handler()?.postMessage({ do: what })) as Partial<NativeState> | undefined;
  const permission = answer?.permission === 'granted' || answer?.permission === 'denied' ? answer.permission : 'default';
  state = { permission, ...(typeof answer?.endpoint === 'string' && { endpoint: answer.endpoint }) };
  for (const listener of listeners) listener();
  return state;
}

export const readNativePush = (): Promise<NativeState> => request('state');
export const askNativePush = (): Promise<NativeState> => request('ask');

export function setNativeBadge(count: number): void {
  void handler()?.postMessage({ do: 'badge', count }).catch(() => undefined);
}
