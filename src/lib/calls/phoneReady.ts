/** What the Android app needs so that every call rings and connects (Ready.java), asked for in one go. */
import { type AndroidNews, askAndroid, inAndroidApp } from '@/lib/androidApp';

export interface PhoneReady {
  notifications: boolean;
  microphone: boolean;
  camera: boolean;
  /** Rings over the lock screen. */
  fullScreen: boolean;
  /** Android doesn't put the app to sleep. */
  battery: boolean;
  /** This maker's phones stop apps unless the user allows autostart, which no app can check. */
  strict: boolean;
}

let state: PhoneReady | undefined;
const listeners = new Set<() => void>();

/** Undefined outside the app, and in versions that can't tell. */
export const phoneReady = (): PhoneReady | undefined => state;

export const allReady = (ready: PhoneReady): boolean =>
  ready.notifications && ready.microphone && ready.camera && ready.fullScreen && ready.battery;

function take(news: AndroidNews): PhoneReady {
  state = {
    notifications: news.notifications === true, microphone: news.microphone === true, camera: news.camera === true,
    fullScreen: news.fullScreen === true, battery: news.battery === true, strict: news.strict === true,
  };
  for (const listener of listeners) listener();
  return state;
}

const look = () => { if (document.visibilityState === 'visible') void askAndroid({ do: 'ready' }).then(take); };

export function subscribePhoneReady(listener: () => void): () => void {
  if (!inAndroidApp()) return () => undefined;
  if (listeners.size === 0) {
    look();
    document.addEventListener('visibilitychange', look);
  }
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) document.removeEventListener('visibilitychange', look);
  };
}

/** Android asks for whatever is missing, one after the other. */
export const preparePhone = (): Promise<PhoneReady> => askAndroid({ do: 'prepare' }).then(take);

/** The app's own page in the phone's settings. */
export const openPhoneSettings = (): Promise<PhoneReady> => askAndroid({ do: 'phone-settings' }).then(take);
