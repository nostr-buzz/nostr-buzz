import type { NostrMetadata } from '@nostrify/nostrify';
import { useNostr } from '@nostrify/react';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useRef, useSyncExternalStore } from 'react';
import { useNavigate } from 'react-router-dom';

import { useAppLock } from '@/hooks/useAppLock';
import { useNicknames } from '@/hooks/useContactNote';
import { useChatSettings } from '@/hooks/useChatSettings';
import { useCallRingKeys } from '@/hooks/useCallRingKeys';
import { useAppContext } from '@/hooks/useAppContext';
import { useDiscoveryRelays } from '@/hooks/useDMRelays';
import { useLocalSecret } from '@/hooks/useLocalSecret';
import { useZapIssuers } from '@/hooks/useZapIssuers';
import { MAX_GROUP_RING } from '@/lib/calls/groupCall';
import { phoneCallAddress, subscribePhoneApp, tellPhone } from '@/lib/calls/phoneApp';
import { cachedAuthor, rememberAuthor } from '@/lib/authorCache';
import { uniqueRelays } from '@/lib/dm/relays';
import { language } from '@/lib/i18n';
import { type QuietHours, quietHoursOf } from '@/lib/quietHours';
import type { PushLanguage } from '@/lib/push/words';
import type { Conversation } from '@/lib/dm/types';
import { displayName, publicName } from '@/lib/format';
import { type GroupKeys, type GroupView } from '@/lib/groups/groups';
import {
  getDelivery,
  isIOS,
  isStandalone,
  notificationPermission,
  notificationsSupported,
  PUSH_NAVIGATE_EVENT,
  PUSH_SERVER,
  type PushDelivery,
  type PushTarget,
  subscribeDelivery,
  syncPush,
  writePushState,
} from '@/lib/push/client';
import { setUnreadBadge } from '@/lib/appBadge';
import { hasNativePush, subscribeNativePermission } from '@/lib/push/native';
import type { PushState } from '@/lib/push/store';
import type { ChatAlerts } from '@/lib/dm/chatAlerts';

const MAX_NAMES = 400;
/** The latest blocks the phone knows, so a long list leaves room for the people who may ring. */
const MAX_BLOCKED = 300;
/** A mute without an end, for the Android app (unix seconds, year 2100). */
const FOREVER = 4_102_444_800;
/** The push server accepts at most this many relays per device. */
const MAX_PUSH_RELAYS = 8;
/** Public relays used by the nostr.buzz LNURL provider to publish receipts. */
const RECEIPT_RELAYS = ['wss://relay.dreamith.to/', 'wss://relay.ditto.pub/', 'wss://relay.damus.io/', 'wss://nos.lol/', 'wss://relay.primal.net/'];

/** The server rejects the entire registration if a public receipt relay is invalid. */
function publicPushRelay(normalized: string): boolean {
  const url = new URL(normalized);
  return url.protocol === 'wss:' && normalized.length <= 200 && !url.username && !url.password
    && url.hostname.includes('.') && !url.hostname.endsWith('.local') && !url.hostname.endsWith('.internal');
}

interface PushSyncInput {
  /** Active account, if any. */
  me: string | undefined;
  conversations: Conversation[];
  follows: ReadonlySet<string>;
  /** Muted conversation ids. */
  muted: string[];
  /** When each timed mute ends (unix seconds). */
  mutedUntil?: Record<string, number>;
  /** Chats that alert in their own way. */
  alerts?: Record<string, ChatAlerts>;
  /** Groups the user is in. */
  groups: ReadonlyMap<string, { keys: GroupKeys; view: GroupView }>;
  /** Relays the app reads DMs from. */
  relays: string[];
  /** Conversation id -> unix seconds read on this device. */
  read: Record<string, number>;
  readIds?: Record<string, string[]>;
  /** Pubkeys the user blocked: never notify about them. */
  blocked: string[];
  /** The code in the user's invite links. */
  inviteCode?: string;
  /** Chats locked on this device: a notification never says whose it is or what it says. */
  locked: ReadonlySet<string>;
  /** Chats and follows are all loaded. */
  ready: boolean;
  totalUnread: number;
}

/**
 * Keeps notifications working for the signed-in account: mirrors what the service worker
 * needs to decrypt and label a push, registers this device with the push server, opens
 * chats tapped in a notification and keeps the app icon badge current.
 */
export function usePushSync({ me, conversations, follows, muted, mutedUntil, alerts, groups, relays, read, readIds, blocked, inviteCode, locked, ready, totalUnread }: PushSyncInput): void {
  const { settings } = useChatSettings();
  const { config } = useAppContext();
  const { data: issuers } = useZapIssuers();
  const zapIssuers = me && settings.notifications && settings.pushNotifications
    ? [...new Set(issuers)].filter(key => /^[0-9a-f]{64}$/.test(key)).sort().slice(0, 4) : [];
  const issuerKey = zapIssuers.join(',');
  const zapRelays = useMemo(() => uniqueRelays([
    ...RECEIPT_RELAYS, ...config.relayMetadata.relays.filter(relay => relay.read).map(relay => relay.url),
  ]).filter(publicPushRelay).slice(0, MAX_PUSH_RELAYS), [config.relayMetadata]);
  const socialRelays = settings.notifications && settings.pushNotifications && settings.socialNotifications ? zapRelays : undefined;
  const queryClient = useQueryClient();
  const { nostr } = useNostr();
  const discoveryRelays = useDiscoveryRelays();
  const navigate = useNavigate();
  const localSecret = useLocalSecret(me);
  const { config: lock } = useAppLock();
  // The worker's store is not encrypted: with the app lock on, the key stays out of it.
  const secret = lock ? undefined : localSecret;
  // Inside the Android app, the phone rings by itself (lib/calls/phoneApp.ts).
  const callAddress = useSyncExternalStore(subscribePhoneApp, phoneCallAddress);
  const phoneRings = !!callAddress && !!localSecret && settings.notifications && settings.pushNotifications;
  // Who the phone can tell apart: the blocked, so they aren't taken for strangers, then chats and follows. Only needed when the worker has no key of its own, or the phone rings.
  const callers = useMemo(() => {
    const people = new Set<string>();
    if (!lock && !phoneRings) return people;
    for (const pubkey of blocked.slice(-MAX_BLOCKED)) people.add(pubkey);
    // The members of a group small enough to be called together are there too, so a muted group's call is known for what it is.
    for (const conversation of conversations) if (!conversation.isRequest && (!conversation.group || conversation.participants.length <= MAX_GROUP_RING)) for (const pubkey of conversation.participants) people.add(pubkey);
    for (const pubkey of follows) people.add(pubkey);
    return people;
  }, [lock, phoneRings, conversations, follows, blocked]);
  const callersKey = [...callers].join(',');
  // Who is not an unknown caller: followed, or in a chat of two. Strings, so the phone hears only of changes.
  const metKey = useMemo(() => phoneRings
    ? [...new Set([...follows, ...conversations.flatMap((chat) => (chat.isRequest || chat.group ? [] : chat.participants))])].join(',') : '', [phoneRings, follows, conversations]);
  const groupsKey = useMemo(() => JSON.stringify(Object.fromEntries([...groups].filter(([, { view }]) => !view.removed && view.channel === undefined).map(([id, { view }]) => [id, {
    name: view.name, ...(muted.includes(id) && { mutedUntil: mutedUntil?.[id] ?? FOREVER }),
  }]))), [groups, muted, mutedUntil]);
  const callerSet = useMemo(() => new Set(callersKey ? callersKey.split(',') : []), [callersKey]);
  const callKeys = useCallRingKeys(me, lock || phoneRings ? localSecret : undefined, callerSet);
  // Notifications use the user's own names for people, so a changed one goes there too. Not under
  // the app lock: neither the worker's store nor the phone's list is encrypted.
  const nicknames = useNicknames();
  const nameFor = lock ? publicName : displayName;
  const previousPolicy = useRef('');
  const quietKey = JSON.stringify(quietHoursOf(settings) ?? null);
  const policy = JSON.stringify([me, !!secret, !!lock, settings.notifications, settings.notificationPreviews, settings.notificationSound, settings.silenceUnknownCallers, quietKey, issuerKey, socialRelays, blocked, [...locked]]);

  // A tapped notification asks the already open app to show a chat.
  useEffect(() => {
    const listener = (event: Event) => {
      const url = (event as CustomEvent<unknown>).detail;
      // Already there: don't stack a second copy that Back would have to step through.
      if (typeof url === 'string') navigate(url, { replace: url === window.location.pathname + window.location.search });
    };
    window.addEventListener(PUSH_NAVIGATE_EVENT, listener);
    return () => window.removeEventListener(PUSH_NAVIGATE_EVENT, listener);
  }, [navigate]);

  // Mirror account context for the service worker.
  useEffect(() => {
    if (!me) {
      previousPolicy.current = '';
      void writePushState(undefined);
      return;
    }
    const write = () => {
      const names: PushState['names'] = {};
      const known = new Set(follows);
      let nameCount = 0;
      const remember = (pubkey: string, cachedOnly = false) => {
        if (names[pubkey] || nameCount >= MAX_NAMES) return;
        const metadata = queryClient.getQueryData<{ metadata?: NostrMetadata }>(['nostr', 'author', pubkey])?.metadata;
        if (cachedOnly && !metadata) return;
        names[pubkey] = { name: nameFor(pubkey, metadata), picture: metadata?.picture };
        nameCount++;
      };
      for (const conversation of conversations) {
        if (conversation.isRequest) continue;
        for (const pubkey of conversation.participants) {
          // Sharing a big group doesn't make strangers known: their own messages stay requests.
          if (!conversation.group) known.add(pubkey);
          remember(pubkey);
        }
      }
      // A zap can come from someone in the social feed who has never sent a DM.
      for (const pubkey of follows) {
        if (nameCount >= MAX_NAMES) break;
        remember(pubkey, true);
      }

      const groupKeys: PushState['groups'] = {};
      const groupMuted: PushState['groupMuted'] = {};
      const groupChannels: NonNullable<PushState['groupChannels']> = {};
      const groupTopics: NonNullable<PushState['groupTopics']> = {};
      for (const [groupId, { keys, view }] of groups) {
        names[groupId] = { name: view.name, picture: view.picture };
        groupMuted[groupId] = view.muted;
        if (view.channel !== undefined) groupChannels[groupId] = { since: view.channel, admins: view.staff };
        if (view.topics.length > 0) groupTopics[groupId] = view.topics;
        for (const [epoch, value] of Object.entries(keys.epochs)) {
          groupKeys[epoch] = { ...(!lock && { secret: value.secret }), groupId, retiredAt: value.retiredAt };
        }
      }

      void writePushState({
        me,
        secret,
        ...(lock && callKeys && { callKeys }),
        ...(language() !== 'en' && { language: language() as PushLanguage }),
        enabled: settings.notifications,
        previews: settings.notificationPreviews,
        sound: settings.notificationSound,
        ...(quietKey !== 'null' && { quiet: JSON.parse(quietKey) as QuietHours }),
        buzzFromStrangers: settings.buzzFromStrangers,
        silenceUnknownCallers: settings.silenceUnknownCallers,
        ...(settings.mentionsFromFollowsOnly && { mentionFollows: [...follows].filter((pubkey) => !blocked.includes(pubkey)) }),
        muted,
        ...(mutedUntil && Object.keys(mutedUntil).length > 0 && { mutedUntil }),
        ...(alerts && Object.keys(alerts).length > 0 && { alerts }),
        read, readIds,
        blocked,
        ...(locked.size > 0 && { locked: [...locked] }),
        ...(issuerKey && { zapIssuers: issuerKey.split(',') }),
        socialRelays,
        ...(inviteCode && { inviteCode }),
        known: [...known].filter((pubkey) => !blocked.includes(pubkey)),
        names,
        groups: groupKeys,
        groupMuted,
        groupChannels,
        groupTopics,
      });
    };
    // Switch accounts, trust lists and privacy settings immediately. Coalesce chat updates.
    if (previousPolicy.current !== policy) {
      previousPolicy.current = policy;
      write();
      return;
    }
    const timer = setTimeout(write, 800);
    return () => clearTimeout(timer);
  }, [me, secret, lock, callKeys, conversations, follows, muted, mutedUntil, alerts, read, readIds, blocked, locked, groups, settings.notifications, settings.notificationPreviews, settings.notificationSound, settings.buzzFromStrangers, settings.silenceUnknownCallers, settings.mentionsFromFollowsOnly, quietKey, queryClient, issuerKey, policy, socialRelays, inviteCode, nicknames, nameFor]);

  // Tell the Android app who may ring, by name. Muted people don't, until their mute ends.
  const mayRing = !!localSecret && settings.notifications && settings.pushNotifications;
  const keysMade = !!callKeys && (callerSet.size === 0 || Object.keys(callKeys).length > 0);
  useEffect(() => {
    if (!me || !mayRing) {
      // The account is not known yet while the app starts.
      const timer = setTimeout(() => tellPhone({ do: 'nobody' }), 3000);
      return () => clearTimeout(timer);
    }
    // Not yet: the app keeps the list it has.
    if (!phoneRings || !callKeys || !keysMade) return;
    let live = true;
    const people = Object.entries(callKeys);
    // Blocked and muted for good are there too, as muted: the phone would take them for strangers.
    const met = new Set(metKey.split(','));
    const quietUntil = (pubkey: string) => blocked.includes(pubkey) || settings.silenceUnknownCallers && !met.has(pubkey) ? FOREVER
      : muted.includes(pubkey) ? mutedUntil?.[pubkey] ?? FOREVER : undefined;
    const profile = (pubkey: string) => cachedAuthor(queryClient, pubkey)?.metadata;
    const send = () => tellPhone({
      do: 'people', me, language: language(), sound: settings.notificationSound, quiet: JSON.parse(quietKey) as QuietHours | null, lock: !!lock, whole: ready,
      gone: [...blocked, ...muted.filter((id) => !mutedUntil?.[id])], strangers: !settings.silenceUnknownCallers,
      people: Object.fromEntries(people.map(([pubkey, key]) => [pubkey, {
        key, name: nameFor(pubkey, profile(pubkey)),
        ...(quietUntil(pubkey) && { mutedUntil: quietUntil(pubkey) }),
      }])),
      groups: JSON.parse(groupsKey) as Record<string, { name: string; mutedUntil?: number }>,
    });
    send();
    // The phone shows names of people whose profile was never open here, too.
    const unknown = people.map(([pubkey]) => pubkey).filter((pubkey) => !profile(pubkey));
    if (unknown.length) {
      void nostr.query([{ kinds: [0], authors: unknown }], { signal: AbortSignal.timeout(8000), relays: discoveryRelays }).then((events) => {
        for (const event of events) rememberAuthor(queryClient, event.pubkey, event);
        if (live && events.length) send();
      }).catch(() => undefined);
    }
    return () => { live = false; };
  }, [me, mayRing, phoneRings, callKeys, keysMade, lock, ready, blocked, muted, mutedUntil, metKey, groupsKey, quietKey, settings.notificationSound, settings.silenceUnknownCallers, queryClient, nostr, discoveryRelays, nicknames, nameFor]);

  // What the push server should watch: the user, plus the live key of every unmuted group.
  const target = useMemo(() => {
    if (!me) return undefined;
    const watch = [me];
    const groupRelays: string[] = [];
    for (const [groupId, { keys, view }] of groups) {
      if (view.removed || muted.includes(groupId)) continue;
      // Only who can read a message knows whom it mentions: the phone apps' alerts and a locked app can't.
      if (alerts?.[groupId]?.mentions && (lock || hasNativePush())) continue;
      watch.push(keys.current);
      groupRelays.push(...keys.relays);
    }
    return JSON.stringify({
      enabled: settings.notifications,
      push: settings.pushNotifications,
      owner: me,
      watch,
      relays: [...new Set([...relays, ...groupRelays])].slice(0, MAX_PUSH_RELAYS),
      legacy: settings.legacyDMs,
      socialRelays,
      ...(issuerKey && { zapIssuers: issuerKey.split(','), zapRelays }),
      ...(phoneRings && { calls: callAddress }),
    });
  }, [me, groups, muted, alerts, lock, relays, settings.notifications, settings.pushNotifications, settings.legacyDMs, issuerKey, zapRelays, socialRelays, phoneRings, callAddress]);

  useEffect(() => {
    const device = target ? JSON.parse(target) as PushTarget : undefined;
    let cancelled = false;
    let busy = false;
    let delay = 2000;
    let timer: ReturnType<typeof setTimeout>;
    const register = async () => {
      if (cancelled || busy) return;
      clearTimeout(timer);
      busy = true;
      await syncPush(device);
      busy = false;
      if (!cancelled && device?.push && getDelivery() === 'error') {
        timer = setTimeout(register, delay);
        delay = Math.min(delay * 2, 60_000);
      }
    };
    const resume = () => { if (document.visibilityState === 'visible') void register(); };
    timer = setTimeout(register, 0);
    window.addEventListener('online', resume);
    document.addEventListener('visibilitychange', resume);
    return () => {
      cancelled = true;
      clearTimeout(timer);
      window.removeEventListener('online', resume);
      document.removeEventListener('visibilitychange', resume);
    };
  }, [target]);

  useEffect(() => {
    setUnreadBadge(me ? totalUnread : 0);
  }, [me, totalUnread]);
}

function subscribePermission(listener: () => void): () => void {
  document.addEventListener('visibilitychange', listener);
  window.addEventListener('focus', listener);
  const stopNative = subscribeNativePermission(listener);
  return () => {
    stopNative();
    document.removeEventListener('visibilitychange', listener);
    window.removeEventListener('focus', listener);
  };
}

export interface PushStatus {
  /** This browser can show notifications at all. */
  supported: boolean;
  /** iPhone / iPad in a browser tab: notifications need the app on the home screen. */
  needsInstall: boolean;
  permission: NotificationPermission;
  delivery: PushDelivery;
  /** This build knows a push server (required for notifications with the app closed). */
  serverConfigured: boolean;
}

export function usePushStatus(): PushStatus {
  const delivery = useSyncExternalStore(subscribeDelivery, getDelivery, getDelivery);
  const permission = useSyncExternalStore(subscribePermission, notificationPermission, () => 'default' as const);
  const supported = notificationsSupported();
  return {
    supported,
    needsInstall: !supported && isIOS() && !isStandalone(),
    permission,
    delivery,
    serverConfigured: PUSH_SERVER !== '',
  };
}
