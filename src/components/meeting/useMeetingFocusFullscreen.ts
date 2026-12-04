import { t } from '@/lib/i18n';
import { useEffect, useRef, useState } from 'react';

export function useMeetingFocusFullscreen() {
  const [fullscreen, setFullscreen] = useState(false);
  const [error, setError] = useState('');
  const requested = useRef(false);
  const available = Boolean(document.fullscreenEnabled && document.documentElement.requestFullscreen);

  useEffect(() => {
    const sync = () => {
      const active = requested.current && document.fullscreenElement === document.documentElement;
      requested.current = active;
      setFullscreen(active);
    };
    document.addEventListener('fullscreenchange', sync);
    return () => {
      document.removeEventListener('fullscreenchange', sync);
      if (requested.current && document.fullscreenElement === document.documentElement) {
        void document.exitFullscreen().catch(() => {});
      }
      requested.current = false;
    };
  }, []);

  async function toggle() {
    setError('');
    try {
      if (document.fullscreenElement === document.documentElement) {
        await document.exitFullscreen();
      } else {
        requested.current = true;
        // Room dialogs portal to the body and must remain reachable in fullscreen.
        await document.documentElement.requestFullscreen();
        if (!requested.current && document.fullscreenElement === document.documentElement) await document.exitFullscreen();
      }
    } catch {
      requested.current = document.fullscreenElement === document.documentElement;
      setError(t('Could not switch fullscreen. Try again.'));
    }
  }
  return { available, fullscreen, error, toggle };
}
