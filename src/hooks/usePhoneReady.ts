import { useState, useSyncExternalStore } from 'react';

import { useChatSettings } from '@/hooks/useChatSettings';
import { useToast } from '@/hooks/useToast';
import { allReady, phoneReady, preparePhone, subscribePhoneReady } from '@/lib/calls/phoneReady';
import { t } from '@/lib/i18n';
import { requestNotificationPermission } from '@/lib/push/client';

/** Whether calls ring and connect in the Android app, and what gets them there. */
export function usePhoneReady() {
  const state = useSyncExternalStore(subscribePhoneReady, phoneReady);
  const { updateSettings } = useChatSettings();
  const { toast } = useToast();
  const [asking, setAsking] = useState(false);

  const prepare = async () => {
    setAsking(true);
    const now = await preparePhone();
    if (now.notifications) {
      // Granted already: this only registers the phone.
      await requestNotificationPermission();
      updateSettings({ notifications: true, pushNotifications: true });
    }
    setAsking(false);
    if (allReady(now)) toast({ title: t('Calls will ring on this phone 🐝') });
  };

  return { state, ready: !!state && allReady(state), asking, prepare };
}
