import { PhoneCall } from 'lucide-react';
import { useState } from 'react';

import { SetupPrompt } from '@/components/chat/SetupPrompt';
import { usePhoneReady } from '@/hooks/usePhoneReady';
import { t } from '@/lib/i18n';

const LATER_KEY = 'nostr-buzz:calls-ready-later';
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

function putOff(): boolean {
  try {
    return Number(localStorage.getItem(LATER_KEY)) > Date.now() - WEEK_MS;
  } catch {
    return false;
  }
}

/** In the Android app: one tap for everything a call needs, so nothing is asked in the middle of one. */
export function CallsReadyBanner() {
  const { state, ready, asking, prepare } = usePhoneReady();
  const [later, setLater] = useState(putOff);
  if (!state || ready || later) return null;
  return (
    <SetupPrompt
      icon={<PhoneCall className="size-5" />}
      title={t('Never miss a call')}
      text={t('Allow it once, and calls always ring.')}
      action={{ label: t('Turn on'), onClick: () => void prepare(), disabled: asking }}
      dismiss={{ label: t('Later'), onClick: () => {
        setLater(true);
        try {
          localStorage.setItem(LATER_KEY, String(Date.now()));
        } catch {
          // Asking again next time is fine.
        }
      } }}
    />
  );
}
