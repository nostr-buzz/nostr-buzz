/** The Android app downloads and installs its own new version (android/, Update.java). */
import { noteTry } from '@/lib/androidUpdate';
import { type AndroidNews, askAndroid, inAndroidApp, onAndroidNews, tellAndroid } from '@/lib/androidApp';

const STAGES = ['none', 'downloading', 'installing', 'failed'] as const;
export interface AndroidUpdater {
  stage: typeof STAGES[number];
  percent: number;
  /** Android was asked. It may still be installing: asking again now would stop it. */
  asked: boolean;
}

let state: AndroidUpdater | undefined;
const listeners = new Set<() => void>();
let listening = false;

function take(news: AndroidNews): void {
  const stage = STAGES.find((known) => known === news.stage);
  if (!stage) return;
  if (stage === 'installing' && state?.stage !== 'installing') noteTry();
  const asked = stage === 'none' && (state?.stage === 'installing' || !!state?.asked);
  state = { stage, percent: Number(news.percent) || 0, asked };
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
