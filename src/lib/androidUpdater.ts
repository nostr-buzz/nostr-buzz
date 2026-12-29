/** The Android app downloads and installs its own new version (android/, Update.java). */
import { type AndroidNews, askAndroid, inAndroidApp, onAndroidNews, tellAndroid } from '@/lib/androidApp';

const STAGES = ['none', 'downloading', 'installing', 'failed'] as const;
export interface AndroidUpdater { stage: typeof STAGES[number]; percent: number }

let state: AndroidUpdater | undefined;
const listeners = new Set<() => void>();
let listening = false;

function take(news: AndroidNews): void {
  const stage = STAGES.find((known) => known === news.stage);
  if (!stage) return;
  state = { stage, percent: Number(news.percent) || 0 };
  for (const listener of listeners) listener();
}

/** Undefined outside the app, and in older ones, which can only open the download. */
export const androidUpdater = (): AndroidUpdater | undefined => state;

export function subscribeAndroidUpdater(listener: () => void): () => void {
  if (!listening && inAndroidApp()) {
    listening = true;
    onAndroidNews((news) => { if (news.type === 'update') take(news); });
    void askAndroid({ do: 'update-state' }).then(take);
  }
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export const installAndroidUpdate = (): void => tellAndroid({ do: 'update' });
