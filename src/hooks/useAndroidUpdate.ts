import { useState, useSyncExternalStore } from 'react';

import { androidUpdater, subscribeAndroidUpdater } from '@/lib/androidUpdater';
import { installedAndroidApp, newerAndroidApp } from '@/lib/androidUpdate';
import { getUpdateState, subscribeUpdate } from '@/lib/appUpdate';

/** The Android app this page runs in, and the newer version there is, if any. */
export function useAndroidUpdate() {
  const [app] = useState(() => installedAndroidApp());
  const { android } = useSyncExternalStore(subscribeUpdate, getUpdateState, getUpdateState);
  /** Set when the app can install it by itself. */
  const updater = useSyncExternalStore(subscribeAndroidUpdater, androidUpdater);
  return { app, updater, newer: newerAndroidApp(app, android) };
}
