/**
 * Notifications inside the iPhone app (ios/NostrBuzz/Push.swift). A web view has neither
 * `Notification` nor Web Push, so the app asks iOS and passes this device's address on.
 */

interface NativeState {
  permission: NotificationPermission;
  /** Where Apple takes this device's notifications, once they are allowed. */
  endpoint?: string;
}

type NativeRequest = { do: 'state' | 'ask' } | { do: 'badge'; count: number };

/** What the app tells the page, as the detail of a window event. */
export type NativeNews = { type: 'open'; path: string } | { type: 'test'; id: string };
export const NATIVE_EVENT = 'nostr-buzz:native';

interface NativeHandler {
  postMessage: (message: NativeRequest) => Promise<unknown>;
}

function handler(): NativeHandler | undefined {
  if (typeof window === 'undefined') return undefined;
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
