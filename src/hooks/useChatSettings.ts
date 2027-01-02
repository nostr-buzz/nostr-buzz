import { useCallback, useMemo } from 'react';

import type { ChatSettings } from '@/contexts/AppContext';
import { NO_VIDEO_EFFECTS } from '@/lib/calls/videoEffects';
import { useAppContext } from '@/hooks/useAppContext';

export const DEFAULT_CHAT_SETTINGS: ChatSettings = {
  messageSound: true,
  messageTone: 'pop',
  buzzSound: true,
  buzzShake: true,
  vibrate: true,
  notifications: false,
  pushNotifications: true,
  socialNotifications: true,
  mentionsFromFollowsOnly: false,
  notificationSound: true,
  notificationPreviews: true,
  readReceipts: true,
  shareTyping: true,
  accent: 'honey',
  look: '',
  profileThemes: true,
  trueBlack: false,
  appIcon: 'classic',
  shareMetrics: false,
  textSize: 'normal',
  quietHours: false,
  quietFrom: 22 * 60,
  quietTo: 7 * 60,
  awaySince: 0,
  awayFor: '',
  awayUntil: 0,
  awayText: '',
  chatWallpaper: 'honeycomb',
  currency: 'USD',
  legacyDMs: true,
  buzzFromStrangers: false,
  silenceUnknownCallers: false,
  edgeToEdge: false,
  enterToSend: true,
  linkPreviews: true,
  smallPictures: true,
  movingEmoji: true,
  assistant: true,
  dictationEngine: '',
  dictationLanguage: 'auto',
  compressVideos: true,
  callDataSaver: false,
  noiseRemoval: true,
  liveCaptions: false,
  captionLanguage: '',
  captionTranslate: '',
  videoEffects: NO_VIDEO_EFFECTS,
  defaultTimer: 0,
  spamFilter: true,
  trustScores: true,
  trustThreshold: 50,
  syncSettings: true,
  quickZap: true,
  quickZapSats: 21,
  savedFeeds: [],
  ownFeeds: [],
  hiddenPosts: '',
  coverStrangerMedia: false,
  coverReported: true,
  navOrder: '',
  navHidden: '',
  navPins: [],
  sideWidgets: '',
  postingStreak: false,
  weatherStation: '',
  autoRenew: true,
};

/** Chat preferences merged with defaults, plus a partial updater. */
export function useChatSettings() {
  const { config, updateConfig } = useAppContext();

  const settings = useMemo<ChatSettings>(() => ({ ...DEFAULT_CHAT_SETTINGS, ...config.chat }), [config.chat]);

  const updateSettings = useCallback(
    (patch: Partial<ChatSettings>) => {
      updateConfig((current) => ({
        ...current,
        chat: { ...DEFAULT_CHAT_SETTINGS, ...current.chat, ...patch },
      }));
    },
    [updateConfig],
  );

  return { settings, updateSettings };
}
