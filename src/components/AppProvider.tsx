import { ReactNode, useEffect, useLayoutEffect, useSyncExternalStore } from 'react';
// zod's small build: this loads with the first screen, which should stay light.
import * as z from 'zod/mini';
import { setThemeBarColor } from '@/lib/barColor';
import { useLocalStorage } from '@/hooks/useLocalStorage';
import { AppContext, type AppConfig, type AppContextType, type Theme, type RelayMetadata, type BlossomServerMetadata, type ChatSettings } from '@/contexts/AppContext';
import { BACKGROUNDS, FACE_FILTERS, LOOKS, NO_VIDEO_EFFECTS } from '@/lib/calls/videoEffects';
import { readTheme } from '@/lib/social/themes';
import { isStagedDark, setOwnTheme, stagedTheme, watchStage } from '@/lib/themeStage';
import { CAPTION_LANGUAGE_CODES } from '@/lib/captions/languages';
import { ACCENTS, TEXT_SCALE, TEXT_SIZES } from '@/lib/appearance';
import { APP_ICONS, applyAppIcon } from '@/lib/appIcon';
import { setMetricsSharing } from '@/lib/metrics';
import { CHAT_WALLPAPERS, FIAT_CURRENCIES } from '@/lib/chatWallpaper';
import { isSavedFeed, MAX_SAVED_FEEDS, type SavedFeed } from '@/lib/social/dvmFeeds';
import { isOwnFeed, MAX_OWN_FEEDS, type OwnFeed } from '@/lib/social/feedFilter';
import { isNavPin, MAX_NAV_PINS, type NavPin } from '@/lib/social/navPins';

interface AppProviderProps {
  children: ReactNode;
  /** Application storage key */
  storageKey: string;
  /** Default app configuration */
  defaultConfig: AppConfig;
}

// Zod schema for RelayMetadata validation
const RelayMetadataSchema = z.object({
  relays: z.array(z.object({
    url: z.url(),
    read: z.boolean(),
    write: z.boolean(),
  })),
  updatedAt: z.number(),
}) satisfies z.ZodMiniType<RelayMetadata>;

// Zod schema for BlossomServerMetadata validation
const BlossomServerMetadataSchema = z.object({
  servers: z.array(z.url()),
  updatedAt: z.number(),
}) satisfies z.ZodMiniType<BlossomServerMetadata>;

// Zod schema for nostr.buzz chat settings (every key optional; defaults fill gaps)
const ChatSettingsSchema = z.partial(z.object({
  messageSound: z.boolean(),
  buzzSound: z.boolean(),
  buzzShake: z.boolean(),
  vibrate: z.boolean(),
  notifications: z.boolean(),
  notificationPreviews: z.boolean(),
  legacyDMs: z.boolean(),
  buzzFromStrangers: z.boolean(),
  silenceUnknownCallers: z.boolean(),
  enterToSend: z.boolean(),
  messageTone: z.enum(['pop', 'chime', 'ding', 'drop']),
  pushNotifications: z.boolean(),
  socialNotifications: z.boolean(),
  mentionsFromFollowsOnly: z.boolean(),
  notificationSound: z.boolean(),
  readReceipts: z.boolean(),
  shareTyping: z.boolean(),
  accent: z.catch(z.enum(ACCENTS), 'honey'),
  look: z.string().check(z.maxLength(4000)),
  profileThemes: z.boolean(),
  trueBlack: z.boolean(),
  appIcon: z.catch(z.enum(APP_ICONS), 'classic'),
  shareMetrics: z.boolean(),
  textSize: z.catch(z.enum(TEXT_SIZES), 'normal'),
  quietHours: z.boolean(),
  quietFrom: z.int().check(z.gte(0), z.lte(1439)),
  quietTo: z.int().check(z.gte(0), z.lte(1439)),
  awaySince: z.int().check(z.gte(0)),
  awayFor: z.string().check(z.maxLength(64)),
  awayUntil: z.int().check(z.gte(0)),
  awayText: z.string().check(z.maxLength(500)),
  chatWallpaper: z.catch(z.enum(CHAT_WALLPAPERS), 'honeycomb'),
  currency: z.catch(z.enum(FIAT_CURRENCIES), 'USD'),
  edgeToEdge: z.boolean(),
  linkPreviews: z.boolean(),
  smallPictures: z.boolean(),
  movingEmoji: z.boolean(),
  assistant: z.boolean(),
  dictationEngine: z.catch(z.enum(['', 'device', 'browser']), ''),
  dictationLanguage: z.catch(z.string(), 'auto'),
  compressVideos: z.boolean(),
  callDataSaver: z.boolean(),
  noiseRemoval: z.boolean(),
  liveCaptions: z.boolean(),
  captionLanguage: z.catch(z.enum(['', 'auto', ...CAPTION_LANGUAGE_CODES]), ''),
  captionTranslate: z.catch(z.enum(['', ...CAPTION_LANGUAGE_CODES]), ''),
  // An effect this version doesn't know (saved by a newer one) turns the effects off, not every setting.
  videoEffects: z.catch(z.object({ background: z.enum(BACKGROUNDS), touchUp: z.boolean(), look: z.enum(LOOKS), face: z.enum(FACE_FILTERS) }), NO_VIDEO_EFFECTS),
  defaultTimer: z.int().check(z.gte(0), z.lte(365 * 24 * 60 * 60)),
  spamFilter: z.boolean(),
  trustScores: z.boolean(),
  trustThreshold: z.int().check(z.gte(0), z.lte(100)),
  syncSettings: z.boolean(),
  quickZap: z.boolean(),
  quickZapSats: z.int().check(z.gte(1), z.lte(1_000_000)),
  savedFeeds: z.array(z.custom<SavedFeed>(isSavedFeed)).check(z.maxLength(MAX_SAVED_FEEDS)),
  ownFeeds: z.array(z.custom<OwnFeed>(isOwnFeed)).check(z.maxLength(MAX_OWN_FEEDS)),
  hiddenPosts: z.string().check(z.maxLength(300)),
  coverStrangerMedia: z.boolean(),
  coverReported: z.boolean(),
  navOrder: z.string().check(z.maxLength(1000)),
  navHidden: z.string().check(z.maxLength(1000)),
  navPins: z.array(z.custom<NavPin>(isNavPin)).check(z.maxLength(MAX_NAV_PINS)),
  sideWidgets: z.string().check(z.maxLength(200)),
  postingStreak: z.boolean(),
  weatherStation: z.string().check(z.regex(/^(?:[0-9a-f]{64})?$/)),
  autoRenew: z.boolean(),
})) satisfies z.ZodMiniType<Partial<ChatSettings>>;

// Zod schema for AppConfig validation
const AppConfigSchema = z.object({
  chat: z.optional(ChatSettingsSchema),
  theme: z.enum(['dark', 'light', 'system']),
  relayMetadata: RelayMetadataSchema,
  blossomServerMetadata: BlossomServerMetadataSchema,
  useAppBlossomServers: z.boolean(),
}) satisfies z.ZodMiniType<AppConfig>;

export function AppProvider(props: AppProviderProps) {
  const {
    children,
    storageKey,
    defaultConfig,
  } = props;

  // App configuration state with localStorage persistence
  const [rawConfig, setConfig] = useLocalStorage<Partial<AppConfig>>(
    storageKey,
    {},
    {
      serialize: JSON.stringify,
      deserialize: (value: string) => {
        const parsed = JSON.parse(value);
        return z.partial(AppConfigSchema).parse(parsed);
      }
    }
  );

  // Generic config updater with callback pattern
  const updateConfig = (updater: (currentConfig: Partial<AppConfig>) => Partial<AppConfig>) => {
    setConfig(updater);
  };

  const config = { ...defaultConfig, ...rawConfig };

  const resolvedTheme = useApplyTheme(config.theme);
  const { accent = 'honey', trueBlack = false, textSize = 'normal', look = '', appIcon = 'classic', shareMetrics = false } = config.chat ?? {};
  useLayoutEffect(() => {
    const root = document.documentElement;
    if (accent === 'honey') delete root.dataset.accent;
    else root.dataset.accent = accent;
    root.toggleAttribute('data-true-black', trueBlack);
    root.style.fontSize = TEXT_SCALE[textSize];
    syncThemeColor();
  }, [accent, trueBlack, textSize]);
  useLayoutEffect(() => setOwnTheme(savedLook(look)), [look]);
  useLayoutEffect(() => applyAppIcon(appIcon), [appIcon]);
  useEffect(() => setMetricsSharing(shareMetrics), [shareMetrics]);
  const appContextValue: AppContextType = {
    resolvedTheme,
    config,
    updateConfig,
  };

  return (
    <AppContext.Provider value={appContextValue}>
      {children}
    </AppContext.Provider>
  );
}

/**
 * Paint the browser / system bars (status bar, Android task switcher) in the app's
 * background color, so the app runs edge to edge like a native one.
 */
function syncThemeColor() {
  setThemeBarColor(getComputedStyle(document.body).backgroundColor);
}

const systemDarkQuery = '(prefers-color-scheme: dark)';

function watchSystemTheme(notify: () => void) {
  const media = window.matchMedia(systemDarkQuery);
  media.addEventListener('change', notify);
  return () => media.removeEventListener('change', notify);
}

/**
 * Some phone browsers report a light phone and darken light pages themselves. A light canvas that is
 * not white gives them away, and then the app's own dark theme is the one to show.
 */
let darkened: boolean | undefined;
function browserDarkens(): boolean {
  if (darkened === undefined) {
    const probe = document.createElement('div');
    probe.style.cssText = 'display:none;background-color:canvas;color-scheme:light';
    document.documentElement.append(probe);
    darkened = getComputedStyle(probe).backgroundColor === 'rgb(18, 18, 18)';
    probe.remove();
  }
  return darkened;
}

function systemTheme(): 'dark' | 'light' {
  return window.matchMedia(systemDarkQuery).matches || browserDarkens() ? 'dark' : 'light';
}

const noSubscription = () => () => {};

/** The app's own look as kept in the settings. */
function savedLook(look: string) {
  if (!look) return undefined;
  try {
    const tags: unknown = JSON.parse(look);
    return Array.isArray(tags) && tags.every((tag) => Array.isArray(tag) && tag.every((part) => typeof part === 'string')) ? readTheme(tags) : undefined;
  } catch {
    return undefined;
  }
}

function useApplyTheme(theme: Theme) {
  // A look (the app's own, or the profile's being read) is light or dark by itself.
  const look = useSyncExternalStore(watchStage, stagedTheme);
  const usual = useSyncExternalStore(
    theme === 'system' ? watchSystemTheme : noSubscription,
    () => theme === 'system' ? systemTheme() : theme,
  );
  const resolved = look ? (isStagedDark() ? 'dark' as const : 'light' as const) : usual;
  useLayoutEffect(() => {
    const root = document.documentElement;
    root.classList.toggle('light', resolved === 'light');
    root.classList.toggle('dark', resolved === 'dark');
    document.querySelector('meta[name="color-scheme"]')?.setAttribute('content', resolved === 'dark' ? 'dark' : 'only light');
    syncThemeColor();
  }, [resolved, look]);
  return resolved;
}
