import { createContext } from "react";

import type { VideoEffects } from "@/lib/calls/videoEffects";
import type { CaptionLanguage } from "@/lib/captions/languages";
import type { AppIcon } from '@/lib/appIcon';
import type { Accent, TextSize } from "@/lib/appearance";
import type { ChatWallpaper, FiatCurrency } from "@/lib/chatWallpaper";
import type { OwnFeed } from '@/lib/social/feedFilter';
import type { NavPin } from '@/lib/social/navPins';
import type { SavedFeed } from "@/lib/social/dvmFeeds";

export type Theme = "dark" | "light" | "system";

export interface RelayMetadata {
  /** List of relays with read/write permissions */
  relays: { url: string; read: boolean; write: boolean }[];
  /** Unix timestamp of when the relay list was last updated */
  updatedAt: number;
}

/** Blossom server list metadata (BUD-03 / kind 10063), mirroring RelayMetadata for parity. */
export interface BlossomServerMetadata {
  /** Ordered list of Blossom server URLs (most trusted/reliable first per BUD-03). */
  servers: string[];
  /** Unix timestamp of when the server list was last updated (from kind 10063 created_at). */
  updatedAt: number;
}

/** Sounds for a new message while the app is open. */
export type MessageTone = 'pop' | 'chime' | 'ding' | 'drop';

/** nostr.buzz chat preferences (sounds, notifications, privacy). */
export interface ChatSettings {
  /** Play a soft sound for incoming messages while the app is open. */
  messageSound: boolean;
  /** Which sound `messageSound` plays. */
  messageTone: MessageTone;
  /** Play the buzz sound when buzzed (and when buzzing). */
  buzzSound: boolean;
  /** Shake the app when buzzed. */
  buzzShake: boolean;
  /** Vibrate on supported phones when buzzed. */
  vibrate: boolean;
  /** Show notifications for messages and buzzes. */
  notifications: boolean;
  /** Also deliver them through the push server, so they arrive with the app closed. */
  pushNotifications: boolean;
  /** Push notifications for likes and new followers. */
  socialNotifications: boolean;
  /** Mentions and replies alert only when they come from someone the user follows. */
  mentionsFromFollowsOnly: boolean;
  /** Let notifications play the system sound (off = silent notifications). */
  notificationSound: boolean;
  /** Include message text in desktop notifications. */
  notificationPreviews: boolean;
  /** Let people see when their messages were read (two ticks). */
  readReceipts: boolean;
  shareTyping: boolean;
  /** The app's main colour. */
  accent: Accent;
  /** The app's own look (lib/social/themes), as its tags in JSON; '' for the usual one. */
  look: string;
  /** Draw people's profiles in the look they chose. */
  profileThemes: boolean;
  /** Pure black surfaces in the dark theme, for OLED screens (this device only). */
  trueBlack: boolean;
  /** The app's icon (this device only). */
  appIcon: AppIcon;
  /** Send how fast the app is here, without an account (this device only, off unless asked for). */
  shareMetrics: boolean;
  /** How large text is drawn (this device only). */
  textSize: TextSize;
  /** Alerts arrive without sound between `quietFrom` and `quietTo` (minutes after midnight). */
  quietHours: boolean;
  quietFrom: number;
  quietTo: number;
  /** Away message: when the user left (unix seconds; 0 = off), when it ends by itself (0 = by hand), and its words ('' for the usual ones). */
  awaySince: number;
  /** The account that is away: settings stay when another one logs in here. */
  awayFor: string;
  awayUntil: number;
  awayText: string;
  /** The background behind chats. */
  chatWallpaper: ChatWallpaper;
  /** The currency wallet amounts are also shown in. */
  currency: FiatCurrency;
  /** Also load legacy NIP-04 (kind 4) direct messages. */
  legacyDMs: boolean;
  /** Let people you don't follow (message requests) shake your app. */
  buzzFromStrangers: boolean;
  /** Calls from people the user doesn't follow or chat with don't ring; they are only listed. */
  silenceUnknownCallers: boolean;
  /** Installed iPhone app: stretch the layout over the strip iOS leaves at the bottom. Off by default. */
  edgeToEdge: boolean;
  /** Enter sends, Shift+Enter adds a new line (desktop). */
  enterToSend: boolean;
  /** Show a card for links in messages (fetched by the nostr.buzz server, not this device). */
  linkPreviews: boolean;
  /** Load avatars and photos made smaller by the nostr.buzz server (the original when it can't). */
  smallPictures: boolean;
  /** Emoji sent alone move. */
  movingEmoji: boolean;
  /** How spoken words are written down: on this device, by the browser's own service, or '' until the person chose (this device only). */
  dictationEngine: '' | 'device' | 'browser';
  /** The language spoken while dictating; 'auto' finds out. */
  dictationLanguage: string;
  /** The assistant on this device, where the browser has one. */
  assistant: boolean;
  /** Send videos at 720p, smaller and quicker, in chats and posts. */
  compressVideos: boolean;
  /** Calls and meetings send and receive video at 360p, and voice at 24 kbps (this device only). */
  callDataSaver: boolean;
  /** Take background noise out of the microphone in calls, meetings and audio rooms (this device only). */
  noiseRemoval: boolean;
  /** Camera effects in calls and meetings: background blur, touch up, look and face stickers (this device only). */
  videoEffects: VideoEffects;
  /** Text of what others say in calls and meetings, made on this device (this device only). */
  liveCaptions: boolean;
  /** The language they speak, for live captions; '' follows the app's language, 'auto' finds out (this device only). */
  captionLanguage: CaptionLanguage | '' | 'auto';
  /** The language captions are shown in, translated on this device; '' keeps what is said. */
  captionTranslate: CaptionLanguage | '';
  /** Disappearing messages timer (seconds) for new chats one starts; 0 = off. */
  defaultTimer: number;
  /** Fold away replies, alerts and message requests from people outside one's network. */
  spamFilter: boolean;
  /** Show a NIP-85 trust score by people's names (from the user's chosen provider or Brainstorm). */
  trustScores: boolean;
  /** Spam filter: people outside one's network with at least this trust score still show (0 = none). */
  trustThreshold: number;
  /** Keep chat settings and muted, pinned, archived and starred chats the same on every device (NIP-78, encrypted). */
  syncSettings: boolean;
  /** Press and hold the zap button on a post to send `quickZapSats` at once (with a connected wallet). */
  quickZap: boolean;
  /** The amount a quick zap sends, in sats (its ready zap's message goes with it). */
  quickZapSats: number;
  /** Custom feeds (NIP-90 feed services) shown as tabs on Home, in order. */
  savedFeeds: SavedFeed[];
  /** Feeds the person made for Home (lib/social/feedFilter), after the ones from services. */
  ownFeeds: OwnFeed[];
  /** What Home leaves out, "reposts,polls" (lib/social/feedFilter). */
  hiddenPosts: string;
  /** Cover photos and videos from people one doesn't follow until they are asked for. */
  coverStrangerMedia: boolean;
  /** Cover posts that people one follows have reported. */
  coverReported: boolean;
  /** The pages beside Hive in the person's own order, by path; the others follow (hooks/useSocialNav). */
  navOrder: string;
  /** The ones left out of it. They stay on the More page. */
  navHidden: string;
  /** Posts kept in the side menu (lib/social/navPins). */
  navPins: NavPin[];
  /** The parts of the column beside Home, in order (lib/social/widgets). Empty: the usual ones. */
  sideWidgets: string;
  /** Keep a public count of days in a row with a post (kind 13473). */
  postingStreak: boolean;
  /** The weather station shown in the side column, by its public key. Empty: none chosen. */
  weatherStation: string;
  /** Pay monthly subscriptions from the connected wallet when they come due, while the app is open. */
  autoRenew: boolean;
}

export interface AppConfig {
  /** nostr.buzz chat preferences. Missing keys fall back to defaults. */
  chat?: Partial<ChatSettings>;
  /** Current theme */
  theme: Theme;
  /** NIP-65 relay list metadata */
  relayMetadata: RelayMetadata;
  /** User's kind 10063 Blossom server list. */
  blossomServerMetadata: BlossomServerMetadata;
  /**
   * When true, the app's default Blossom servers are merged with the user's
   * servers (app servers first, deduped). When false, only the user's servers
   * are used.
   */
  useAppBlossomServers: boolean;
}

export interface AppContextType {
  resolvedTheme: Exclude<Theme, "system">;
  /** Current application configuration */
  config: AppConfig;
  /** Update configuration using a callback that receives current config and returns new config */
  updateConfig: (updater: (currentConfig: Partial<AppConfig>) => Partial<AppConfig>) => void;
}

export const AppContext = createContext<AppContextType | undefined>(undefined);
