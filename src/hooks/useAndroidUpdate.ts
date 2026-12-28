import { useState, useSyncExternalStore } from 'react';

import { installedAndroidApp, newerAndroidApp } from '@/lib/androidUpdate';
import { getUpdateState, subscribeUpdate } from '@/lib/appUpdate';

/** The Android app this page runs in, and the newer version there is, if any. */
export function useAndroidUpdate() {
  const [app] = useState(() => installedAndroidApp());
  const { android } = useSyncExternalStore(subscribeUpdate, getUpdateState, getUpdateState);
  return { app, newer: newerAndroidApp(app, android) };
}
