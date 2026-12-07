import { useState } from 'react';

import { useChatSettings } from '@/hooks/useChatSettings';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useDMRelayInfo, usePublishInboxRelays } from '@/hooks/useDMRelays';
import { type PushStatus, usePushStatus } from '@/hooks/usePushSync';
import type { ChatSettings } from '@/contexts/AppContext';
import { DEFAULT_INBOX_RELAYS } from '@/lib/dm/relays';
import { requestNotificationPermission } from '@/lib/push/client';

/**
 * Whether people can reach this account: a published message inbox (NIP-17, kind 10050).
 * `unknown` means the relays did not answer; never treat that as "off", or turning the
 * inbox on would replace a list that exists but could not be read.
 */
export type InboxSetup = 'checking' | 'on' | 'off' | 'unknown';

/** Whether this device hears about messages with the app closed. */
export type PushSetup =
  /** Registered with the push server. */
  | 'on'
  /** Alerts only while the app is open: this build or browser has no push. */
  | 'local'
  /** Turned on, registration still running. */
  | 'connecting'
  /** Can be turned on with one tap. */
  | 'off'
  /** iPhone in a browser tab: the app must be on the Home Screen first. */
  | 'install'
  /** The browser can't show notifications at all. */
  | 'unsupported'
  /** The user said no to the permission; only the browser can undo that. */
  | 'denied'
  /** The device refused a push subscription. */
  | 'blocked'
  /** The push server could not be reached; it retries on its own. */
  | 'error';

export function pushSetup(push: PushStatus, settings: Pick<ChatSettings, 'notifications' | 'pushNotifications'>): PushSetup {
  if (push.needsInstall) return 'install';
  if (!push.supported) return 'unsupported';
  if (push.permission === 'denied') return 'denied';
  if (!settings.notifications || push.permission !== 'granted') return 'off';
  if (!push.serverConfigured) return 'local';
  if (!settings.pushNotifications) return 'off';
  switch (push.delivery) {
    case 'push': return 'on';
    case 'local': return 'local';
    case 'blocked': return 'blocked';
    case 'error': return 'error';
    default: return 'connecting';
  }
}

/** The inbox state of the signed-in account, and a one-tap way to turn it on. */
export function useInboxSetup() {
  const { user } = useCurrentUser();
  const info = useDMRelayInfo(user?.pubkey);
  const publish = usePublishInboxRelays();
  const state: InboxSetup = !user
    ? 'unknown'
    : info.isPending ? 'checking'
    : info.isError ? 'unknown'
    : info.data.inbox.length > 0 ? 'on' : 'off';
  return {
    state,
    relays: info.data?.inbox ?? [],
    retry: () => void info.refetch(),
    /** Publishes the recommended relays. Only offered while the state is `off`. */
    enable: (callbacks?: { onSuccess?: () => void; onError?: (error: Error) => void }) =>
      publish.mutate(DEFAULT_INBOX_RELAYS, callbacks),
    enabling: publish.isPending,
  };
}

/** The push state of this device, and a one-tap way to turn it on. */
export function usePushSetup() {
  const { settings, updateSettings } = useChatSettings();
  const push = usePushStatus();
  const [asking, setAsking] = useState(false);
  return {
    state: pushSetup(push, settings),
    asking,
    /** Must run from a tap: browsers only show the permission prompt for one. */
    enable: async (): Promise<NotificationPermission> => {
      setAsking(true);
      try {
        const permission = await requestNotificationPermission();
        if (permission === 'granted') updateSettings({ notifications: true, pushNotifications: true });
        return permission;
      } finally {
        setAsking(false);
      }
    },
  };
}

/** Something people need is off for this account: worth a dot next to Settings. */
export function useSetupNeeded(): boolean {
  const inbox = useInboxSetup().state;
  const push = usePushSetup().state;
  return inbox === 'off' || push === 'off';
}
