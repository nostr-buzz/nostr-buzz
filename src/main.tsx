import { createRoot } from 'react-dom/client';

// Import polyfills first
import './lib/polyfills.ts';

// Brand typography: Inter for UI, Poppins for display, Vazirmatn so Persian/Arabic text looks great.
import '@fontsource-variable/inter';
import '@fontsource-variable/vazirmatn';
import '@fontsource/poppins/600.css';
import '@fontsource/poppins/700.css';
import '@fontsource/poppins/800.css';

import { ErrorBoundary } from '@/components/ErrorBoundary';
import { recoverFromMissingChunks } from '@/lib/appUpdate';
import { setupHaptics } from '@/lib/haptics';
import { watchInputModality } from '@/lib/inputModality';
import { watchInstallPrompt } from '@/lib/install';
import { isIOS, isStandalone, registerServiceWorker } from '@/lib/push/client';
import App from './App.tsx';
import './index.css';

// Notifications (and push with the app closed) run through the service worker.
registerServiceWorker();
// If a deploy removed a file this copy still needs, move to the new version.
recoverFromMissingChunks();
// Lets the menu offer "Install app" where the browser supports it.
watchInstallPrompt();
// iPhone has no web vibration API: get ready to use the system haptic instead.
setupHaptics();
// Focus rings for the keyboard only: a click or a tap leaves none behind (index.css).
watchInputModality();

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
