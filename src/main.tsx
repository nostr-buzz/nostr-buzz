import { createRoot } from 'react-dom/client';

// Import polyfills first
import './lib/polyfills.ts';

// Brand typography: Inter for UI, Poppins for display, Vazirmatn so Persian/Arabic text looks great.
import '@fontsource-variable/inter';
import '@fontsource-variable/vazirmatn';
import '@fontsource/poppins/600.css';
import '@fontsource/poppins/700.css';
import '@fontsource/poppins/800.css';
import interLatin from '@fontsource-variable/inter/files/inter-latin-wght-normal.woff2?url';
import vazirmatnArabic from '@fontsource-variable/vazirmatn/files/vazirmatn-arabic-wght-normal.woff2?url';

import { setupAndroidApp } from '@/lib/androidApp';
import { ErrorBoundary } from '@/components/ErrorBoundary';
import { listenToPhoneApp } from '@/lib/calls/phoneApp';
import { recoverFromMissingChunks } from '@/lib/appUpdate';
import { setupHaptics } from '@/lib/haptics';
import { watchInputModality } from '@/lib/inputModality';
import { isRtl } from '@/lib/i18n';
import { watchInstallPrompt } from '@/lib/install';
import { isIOS, isStandalone, listenToNativeApp, registerServiceWorker } from '@/lib/push/client';
import App from './App.tsx';
import './index.css';

// Ask for the font the first screen is written in now, not once its text has been laid out:
// the words come up in their own letters instead of changing shape a moment later.
for (const href of isRtl() ? [vazirmatnArabic, interLatin] : [interLatin]) {
  const link = document.createElement('link');
  link.rel = 'preload';
  link.as = 'font';
  link.type = 'font/woff2';
  link.crossOrigin = 'anonymous';
  link.href = href;
  document.head.append(link);
}

setupAndroidApp();
// Notifications (and push with the app closed) run through the service worker.
registerServiceWorker();
listenToNativeApp();
listenToPhoneApp();
// If a deploy removed a file this copy still needs, move to the new version.
recoverFromMissingChunks();
// Lets the menu offer "Install app" where the browser supports it.
watchInstallPrompt();
// iPhone has no web vibration API: get ready to use the system haptic instead.
setupHaptics();
// Focus rings for the keyboard only: a click or a tap leaves none behind (index.css).
watchInputModality();

// A phone with little memory scrolls in jumps when bars blur what passes under them: index.css
// leaves the blur out there. Only Chrome on Android tells its memory, so iPhones keep theirs.
const memory = (navigator as Navigator & { deviceMemory?: number }).deviceMemory;
if (memory !== undefined && memory <= 4 && window.matchMedia('(pointer: coarse)').matches) {
  document.documentElement.dataset.lite = '';
}

// The page's own scrollbar comes once the page has loaded: the first screen doesn't need it.
let detachPageScrollbars: (() => void) | undefined;
const attachPageScrollbars = () => {
  void import('@/lib/scrollbars').then(({ attachScrollbars }) => {
    detachPageScrollbars = attachScrollbars(document.body, document.body, 'y');
  });
};
if (document.readyState === 'complete') attachPageScrollbars();
else window.addEventListener('load', attachPageScrollbars, { once: true });

// iPhone and iPad: paint the launch screen a home screen app opens on, well after the first screen.
if (isIOS() && !isStandalone()) {
  const paintLaunchScreens = () => window.setTimeout(() => {
    void import('@/lib/launchScreen').then(({ addLaunchScreens }) => addLaunchScreens()).catch(() => undefined);
  }, 2500);
  if (document.readyState === 'complete') paintLaunchScreens();
  else window.addEventListener('load', paintLaunchScreens, { once: true });
}
if (import.meta.hot) import.meta.hot.dispose(() => detachPageScrollbars?.());

createRoot(document.getElementById("root")!).render(
  <ErrorBoundary>
    <App />
  </ErrorBoundary>
);
