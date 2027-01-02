import { Check, Bell, ChevronRight, Copy, Download, Flame, Globe, HardDrive, Inbox, Info, KeyRound, Link2, Loader2, LogOut, type LucideIcon, MessageCircle, Monitor, Moon, Palette, Pencil, Phone, Plus, Search, ShieldCheck, Smartphone, Sun, Trash2, UserCog, Vibrate, X, Zap } from 'lucide-react';
import { useSeoMeta } from '@unhead/react';
import { nip19 } from 'nostr-tools';
import { Fragment, type ReactNode, useEffect, useId, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';

import { RelativeTime } from '@/components/RelativeTime';
import { BeeMark, Wordmark } from '@/components/brand/Brand';
import { BombMark } from '@/components/buzz/BombMark';
import { EffectMark } from '@/components/buzz/EffectMark';
import { AndroidAppRow } from '@/components/AndroidUpdate';
import { KeyBackupDialog } from '@/components/auth/KeyBackup';
import { LoginArea } from '@/components/auth/LoginArea';
import { BlockedPeopleDialog } from '@/components/chat/BlockControls';
import { MutedWordsDialog } from '@/components/social/MutedWords';
import { EditProfileDialog } from '@/components/chat/EditProfileDialog';
import { UserAvatar } from '@/components/chat/UserAvatar';
import { SectionHeader } from '@/components/SectionHeader';
import { RelayTools } from '@/components/settings/RelayTools';
import { AppLockSetting } from '@/components/settings/AppLockSetting';
import { ConnectedApps } from '@/components/settings/ConnectedApps';
import { KeyBackupDot, KeyBackupSetting } from '@/components/settings/KeyBackupSetting';
import { AccountFile } from '@/components/settings/AccountFile';
import { ChatBackup } from '@/components/settings/ChatBackup';
import { MoveChats } from '@/components/settings/MoveChats';
import { RecoveryFriends } from '@/components/settings/RecoveryFriends';
import { AwaySetting } from '@/components/settings/AwaySetting';
import { SettingInline } from '@/components/settings/SettingInline';
import { SetupCard } from '@/components/settings/SetupCard';
import { DictationSetting } from '@/components/settings/DictationSetting';
import { StorageDialog } from '@/components/settings/StorageDialog';
import { StoryReceiptSetting } from '@/components/social/StoryRail';
import { ZapTierPicker } from '@/components/social/ZapTierPicker';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogBody,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { HapticPress } from '@/components/HapticPress';
import { Button } from '@/components/ui/button';
import { buttonVariants } from '@/components/ui/button-variants';
import { Combobox } from '@/components/ui/combobox';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { setSharesClientTag, sharesClientTag } from '@/lib/clientTag';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import type { ChatSettings, MessageTone, Theme } from '@/contexts/AppContext';
import { useAi } from '@/hooks/useAi';
import { useAppLock } from '@/hooks/useAppLock';
import { useAppContext } from '@/hooks/useAppContext';
import { useBlockedSet, useMutedTerms } from '@/hooks/useBlockList';
import { useBuzz } from '@/hooks/useBuzz';
import type { ChatEffect } from '@/lib/dm/conversation';
import { useChatExport } from '@/hooks/useChatExport';
import { useChatSettings } from '@/hooks/useChatSettings';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useDM } from '@/hooks/useDM';
import { useDMRelayInfo, usePublishInboxRelays } from '@/hooks/useDMRelays';
import { useIsMobile } from '@/hooks/useIsMobile';
import { CustomEmojiText } from '@/components/CustomEmoji';
import { QuickReactionsDialog } from '@/components/social/QuickReactionsDialog';
import { WidgetsDialog } from '@/components/social/Widgets';
import { useQuickReactions } from '@/hooks/useQuickReactions';
import { emojiTagsForText } from '@/lib/customEmoji';
import { MAX_QUICK, reactionKey } from '@/lib/social/quickReactions';
import { useKeyBackup } from '@/hooks/useKeyBackup';
import { useLocalStorage } from '@/hooks/useLocalStorage';
import { useLoginActions } from '@/hooks/useLoginActions';
import { useNostrPublish } from '@/hooks/useNostrPublish';
import { usePushStatus } from '@/hooks/usePushSync';
import { useTheme } from '@/hooks/useTheme';
import { useTrustProvider } from '@/hooks/useTrustScore';
import { useWallet } from '@/hooks/useWallet';
import { useToast } from '@/hooks/useToast';
import { installedAndroidApp, newerAndroidApp } from '@/lib/androidUpdate';
import { APP_BUILT_AT, APP_RELEASE, applyUpdate, checkForUpdate, getUpdateState } from '@/lib/appUpdate';
import { checkDesktopUpdate, showDesktopUpdate } from '@/lib/desktopUpdate';
import { TIMER_OPTIONS } from '@/lib/dm/disappearing';
import { nowSeconds } from '@/lib/dm/nip17';
import { DEFAULT_INBOX_RELAYS, MAX_INBOX_RELAYS } from '@/lib/dm/relays';
import { displayName, shortNpub } from '@/lib/format';
import { RelayInfoDialog } from '@/components/RelayInfoDialog';
import { AppDownloads } from '@/components/AppDownloads';
import { normalizeRelayUrl, normalizeSecureRelayUrl } from '@/lib/sanitize';
import { isAppleTouchDevice } from '@/lib/visualViewport';
import { isStandalone, PUSH_TEST_ARRIVED_EVENT, requestNotificationPermission, sendTestCall, sendTestPush } from '@/lib/push/client';
import { hapticBuzz, type HapticSupport, hapticSupport } from '@/lib/haptics';
import { MESSAGE_TONE_NAMES, playMessageSound, TONE_LABELS } from '@/lib/sounds';
import { formatDistanceToNow } from 'date-fns';

import { pushGet } from '@/lib/push/store';
import { supportsLiveCaptions, supportsNoiseFilter } from '@/lib/calls/support';
import { CaptionChoices } from '@/components/calls/CaptionsOverlay';
import { APP_ICON_LABEL, APP_ICONS, appIconUrl } from '@/lib/appIcon';
import { ACCENT_LOOK, ACCENTS, LOOK_PRESETS, TEXT_SIZES, type TextSize } from '@/lib/appearance';
import { fromClock, toClock } from '@/lib/quietHours';
import { CHAT_WALLPAPERS, FIAT_CURRENCIES, type FiatCurrency, WALLPAPER_LABEL } from '@/lib/chatWallpaper';
import { cn } from '@/lib/utils';

import { type Language, language, LANGUAGES, locale, setLanguage, t, tf } from '@/lib/i18n';
/**
 * Settings are shared by Messenger and Social, so this page stands on its own: no chat list,
 * no social navigation. Settings are grouped by what they affect.
 */
type GroupId = 'General' | 'Chats' | 'Network' | 'Account';

const GROUPS: { id: GroupId; description?: string }[] = [
  { id: 'General', description: 'For Chats and Hive' },
  { id: 'Chats', description: 'Private chats' },
  { id: 'Network', description: 'Where your profile and posts are published' },
  { id: 'Account' },
];

interface SettingsSection {
  id: string;
  group: GroupId;
  title: string;
  icon: LucideIcon;
  /** Names of settings inside, so the search on phones finds the section that holds them. */
  words: readonly string[];
  /** Beside the title in the list on phones. */
  badge?: ReactNode;
  render: (pubkey: string) => ReactNode;
}

/** Every section once: the long page on wide screens, and one page each on phones. */
const SECTIONS: SettingsSection[] = [
  {
    id: 'key', group: 'General', title: 'Key backup', icon: KeyRound, words: ['Secret key', 'Back up your key', 'Recovery friends'], badge: <KeyBackupDot />,
    render: () => <Section id="key" title={t('Key backup')}><KeyBackupSetting /><RecoveryFriends /></Section>,
  },
  { id: 'appearance', group: 'General', title: 'Appearance', icon: Palette, words: ['Theme', 'Light', 'Dark', 'Color', 'Pure black', 'App icon', 'Text size', 'Language', 'Fill the whole screen'], render: () => <AppearanceSection /> },
  { id: 'safety', group: 'General', title: 'Privacy & safety', icon: ShieldCheck, words: ['Assistant', 'Dictation', 'Spam filter', "Cover strangers' media", 'Cover reported posts', 'Link previews', 'Smaller pictures', 'Disappearing messages for new chats', 'Blocked', 'Muted words', 'Reports and mutes', 'Share app speed'], render: () => <SafetySection /> },
  { id: 'zaps', group: 'General', title: 'Zaps', icon: Zap, words: ['Quick zap', 'Quick zap amount', 'Currency'], render: () => <ZapsSection /> },
  { id: 'hive', group: 'General', title: 'Hive', icon: Flame, words: ['Quick reactions', 'Posting streak', 'Side column'], render: () => <HiveSection /> },
  { id: 'buzz', group: 'Chats', title: 'Buzz', icon: Vibrate, words: ['Buzz sound', 'Shake the screen', 'Vibrate', 'Test effects'], render: () => <BuzzSection /> },
  { id: 'notifications', group: 'Chats', title: 'Notifications', icon: Bell, words: ['Push when the app is closed', 'Hive activity', 'Mentions only from people I follow', 'Show message preview', 'Notification sound', 'In-app sound', 'Quiet hours', 'Test call', 'Trust scores'], render: pubkey => <NotificationsSection key={pubkey} /> },
  { id: 'chats', group: 'Chats', title: 'Messages', icon: MessageCircle, words: ['Chat background', 'Enter to send', 'Typing indicator', 'Read receipts', 'Compress videos', 'Use less data for calls', 'Noise removal', 'Live captions', 'Buzzes from strangers', 'Receive older-format messages'], render: () => <ChatsSection /> },
  {
    id: 'away', group: 'Chats', title: 'Away message', icon: Moon, words: ["I'm away"],
    render: () => <Section id="away" title={t('Away message')}><AwaySetting /></Section>,
  },
  { id: 'inbox', group: 'Chats', title: 'Private message inbox', icon: Inbox, words: ['Add relay'], render: () => <InboxRelaysSection /> },
  { id: 'network', group: 'Network', title: 'Network relays', icon: Globe, words: ['Add relay', 'Find a relay', 'Copy my posts to my relays', 'Erase me from a relay'], render: () => <NetworkRelaysSection /> },
  {
    id: 'connected-apps', group: 'Account', title: 'Connected apps', icon: Link2, words: [],
    render: () => (
      <Section id="connected-apps" title={t('Connected apps')} description={t('Use this account in other Nostr apps')}>
        <ConnectedApps />
      </Section>
    ),
  },
  { id: 'storage', group: 'Account', title: 'Account & storage', icon: UserCog, words: ['Sync settings', 'Earlier versions', 'Export my account', 'Import my account', 'Chat backup', 'Restore chats', 'Move from other apps', 'WhatsApp', 'Telegram', 'Export all chats', 'Storage', 'Reload messages from relays'], render: () => <StorageSection /> },
  { id: 'about', group: 'Account', title: 'About', icon: Info, words: ['Version'], render: () => <AboutSection /> },
  { id: 'apps', group: 'Account', title: 'Apps', icon: Smartphone, words: [], render: () => <AppsSection /> },
];

export default function SettingsPage() {
  const { user } = useCurrentUser();
  useSeoMeta({ title: t('Settings · nostr.buzz') });
  const mobile = useIsMobile();
  const [params] = useSearchParams();
  // On phones each section is a page of its own (`?s=`). A scanned app link opens Connected apps.
  const opened = mobile && user
    ? SECTIONS.find(section => section.id === (params.get('s') ?? (params.has('connect') ? 'connected-apps' : '')))
    : undefined;

  return (
    <div className="min-h-dvh bg-muted/30">
      <SectionHeader section="settings" title={opened && t(opened.title)} />

      {!user ? (
        <main className="mx-auto max-w-2xl px-4 py-10">
          <div className="rounded-2xl border border-dashed bg-card px-6 py-12 text-center">
            <p className="text-muted-foreground">{t('Join to change your settings.')}</p>
            <LoginArea className="mt-4 max-w-40" />
          </div>
        </main>
      ) : opened ? (
        <main className="mx-auto w-full min-w-0 max-w-2xl px-4 pt-6 pb-8">{opened.render(user.pubkey)}</main>
      ) : mobile ? (
        <SettingsIndex />
      ) : (
        <div className="lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(0,42rem)_minmax(0,1fr)]">
          <nav aria-label={t('Settings')} className="sticky top-20 hidden w-full max-w-48 justify-self-end self-start px-3 lg:grid">
            {GROUPS.map(group => (
              <a key={group.id} href={`#settings-${group.id.toLowerCase()}`}
                className="flex min-h-11 items-center rounded-xl px-3 font-medium text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring">
                {t(group.id)}
              </a>
            ))}
          </nav>
          <main className="mx-auto w-full min-w-0 max-w-2xl space-y-10 px-4 pt-6 pb-8 md:pb-[calc(env(safe-area-inset-bottom)+4rem)]">
            {GROUPS.map(group => (
              <Group key={group.id} id={`settings-${group.id.toLowerCase()}`} title={t(group.id)} description={group.description && t(group.description)}>
                {group.id === 'General' && <><ProfileCard /><SetupCard /></>}
                {SECTIONS.filter(section => section.group === group.id).map(section => <Fragment key={section.id}>{section.render(user.pubkey)}</Fragment>)}
              </Group>
            ))}
          </main>
        </div>
      )}
    </div>
  );
}

/** Settings on a phone: the profile, a search, and the sections as a short list to open. */
function SettingsIndex() {
  const [query, setQuery] = useState('');
  const term = query.trim().toLocaleLowerCase();
  const found = SECTIONS.flatMap((section): { section: SettingsSection; hit?: string }[] => {
    if (!term || t(section.title).toLocaleLowerCase().includes(term)) return [{ section }];
    const hit = section.words.map(word => t(word)).find(word => word.toLocaleLowerCase().includes(term));
    return hit ? [{ section, hit }] : [];
  });
  const rows = (list: typeof found) => (
    <ul className="divide-y overflow-hidden rounded-2xl border bg-card shadow-sm">
      {list.map(({ section, hit }) => (
        <li key={section.id}>
          <Link to={`?s=${section.id}`} className="flex min-h-14 items-center gap-3 px-4 py-2 hover:bg-muted focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring">
            <span aria-hidden="true" className="grid size-8 shrink-0 place-items-center rounded-lg bg-primary/15 text-amber-700 dark:text-amber-300">
              <section.icon className="size-5" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block font-medium">{t(section.title)}</span>
              {hit && <span className="block truncate text-sm text-muted-foreground">{hit}</span>}
            </span>
            {section.badge}
            <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
          </Link>
        </li>
      ))}
    </ul>
  );
  return (
    <main className="mx-auto w-full min-w-0 max-w-2xl space-y-5 px-4 pt-4 pb-8">
      <ProfileCard />
      <SetupCard />
      <div className="relative">
        <Search aria-hidden="true" className="pointer-events-none absolute start-3.5 top-1/2 size-5 -translate-y-1/2 text-muted-foreground" />
        <Input type="search" value={query} onChange={event => setQuery(event.target.value)} aria-label={t('Search settings')} placeholder={t('Search settings')}
          className="h-12 rounded-full bg-card ps-11" />
      </div>
      {term ? (
        found.length ? rows(found) : (
          <div className="rounded-2xl border border-dashed bg-card px-6 py-10 text-center">
            <p className="text-muted-foreground">{t('No results')}</p>
          </div>
        )
      ) : GROUPS.map(group => (
        <section key={group.id} aria-labelledby={`settings-list-${group.id}`} className="space-y-2">
          <h2 id={`settings-list-${group.id}`} className="px-1 font-display text-sm font-bold tracking-wide text-muted-foreground uppercase">{t(group.id)}</h2>
          {rows(found.filter(({ section }) => section.group === group.id))}
        </section>
      ))}
    </main>
  );
}

/** The tones' names, shown in the user's language. */
function Group({ id, title, description, children }: { id: string; title: string; description?: string; children: ReactNode }) {
  return (
    <div className="space-y-5">
      <div className="px-1">
        <h2 id={id} tabIndex={-1} className="scroll-mt-20 font-display text-2xl font-extrabold">{title}</h2>
        {description && <p className="text-sm text-muted-foreground">{description}</p>}
      </div>
      {children}
    </div>
  );
}

/* ------------------------------- building blocks ------------------------------ */

function Section({ id, title, description, children }: { id?: string; title: string; description?: string; children: ReactNode }) {
  return (
    <section id={id} className="scroll-mt-20 space-y-2">
      <div className="px-1">
        <h3 className="font-display text-sm font-bold tracking-wide text-muted-foreground uppercase">{title}</h3>
        {description && <p className="mt-0.5 text-sm text-muted-foreground">{description}</p>}
      </div>
      <div className="overflow-hidden rounded-2xl border bg-card shadow-sm">{children}</div>
    </section>
  );
}

function SettingSwitch({
  label,
  description,
  checked,
  onCheckedChange,
  disabled,
}: {
  label: string;
  description?: string;
  checked: boolean;
  onCheckedChange: (value: boolean) => void;
  disabled?: boolean;
}) {
  const id = useId();
  return (
    <div className="flex items-center justify-between gap-4 border-b px-4 py-3.5 last:border-b-0">
      <label htmlFor={id} className="min-w-0 cursor-pointer">
        <span className="block font-medium">{label}</span>
        {description && <span className="mt-0.5 block text-sm text-muted-foreground">{description}</span>}
      </label>
      <Switch id={id} checked={checked} onCheckedChange={onCheckedChange} disabled={disabled} />
    </div>
  );
}

function useSetting<K extends keyof ChatSettings>(key: K) {
  const { settings, updateSettings } = useChatSettings();
  return [settings[key], (value: ChatSettings[K]) => updateSettings({ [key]: value } as Partial<ChatSettings>)] as const;
}

/* ---------------------------------- sections ---------------------------------- */

function ProfileCard() {
  const { user, metadata } = useCurrentUser();
  const { toast } = useToast();
  const [editOpen, setEditOpen] = useState(false);
  if (!user) return null;
  const npub = nip19.npubEncode(user.pubkey);

  return (
    <div className="flex items-center gap-4 rounded-2xl border bg-card p-4 shadow-sm">
      <UserAvatar pubkey={user.pubkey} className="size-16 text-2xl" />
      <div className="min-w-0 flex-1">
        <p className="truncate font-display text-lg font-bold" dir="auto">
          {displayName(user.pubkey, metadata)}
        </p>
        <button
          type="button"
          onClick={() =>
            navigator.clipboard.writeText(npub).then(
              () => toast({ title: t('npub copied') }),
              () => toast({ title: t('Could not copy'), variant: 'destructive' }),
            )
          }
          className="mt-0.5 inline-flex max-w-full items-center gap-1.5 rounded text-sm text-muted-foreground hover:text-foreground"
        >
          <span className="truncate font-mono">{shortNpub(user.pubkey)}</span>
          <Copy className="size-3.5 shrink-0" />
        </button>
      </div>
      <Button variant="outline" className="rounded-full" aria-label={t('Edit profile')} onClick={() => setEditOpen(true)}>
        <Pencil /> <span className="hidden sm:inline">{t('Edit')}</span>
      </Button>
      <EditProfileDialog open={editOpen} onOpenChange={setEditOpen} />
    </div>
  );
}

/** Numbers that explain how the app fits this screen (useful when reporting a layout problem). */
function screenInfo(): string {
  const probe = document.createElement('div');
  probe.style.cssText = 'position:fixed;visibility:hidden;padding-top:env(safe-area-inset-top);padding-bottom:env(safe-area-inset-bottom)';
  document.body.appendChild(probe);
  const style = getComputedStyle(probe);
  const insets = `${Math.round(parseFloat(style.paddingTop))}/${Math.round(parseFloat(style.paddingBottom))}`;
  probe.remove();
  return `Screen ${window.screen.width}×${window.screen.height} · app area ${window.innerWidth}×${window.innerHeight} · insets ${insets}`;
}

const TEXT_SIZE_LABEL: Record<TextSize, string> = { small: 'Small', normal: 'Normal', large: 'Large', largest: 'Largest' };

function AppearanceSection() {
  const { theme, setTheme } = useTheme();
  const [fullScreen, setFullScreen] = useSetting('edgeToEdge');
  const { settings, updateSettings } = useChatSettings();
  const [trueBlack, setTrueBlack] = useSetting('trueBlack');
  const [textSize, setTextSize] = useSetting('textSize');
  return (
    <Section title={t('Appearance')}>
      <div className="flex flex-col gap-3 px-4 py-4">
        <span className="font-medium">{t('Theme')}</span>
        <ToggleGroup
          type="single"
          value={theme}
          onValueChange={(value) => value && setTheme(value as Theme)}
          variant="outline"
          aria-label={t('Theme')}
          className="w-full"
        >
          <ToggleGroupItem value="light" aria-label={t('Light')} className="flex-1 gap-1.5 px-3">
            <Sun className="size-4" /> {t('Light')}
          </ToggleGroupItem>
          <ToggleGroupItem value="dark" aria-label={t('Dark')} className="flex-1 gap-1.5 px-3">
            <Moon className="size-4" /> {t('Dark')}
          </ToggleGroupItem>
          <ToggleGroupItem value="system" aria-label={t('System')} className="flex-1 gap-1.5 px-3">
            <Monitor className="size-4" /> {t('Auto')}
          </ToggleGroupItem>
        </ToggleGroup>
      </div>
      <div className="flex flex-col gap-3 border-t px-4 py-4">
        <span className="font-medium">{t('Ready looks')}</span>
        <div className="flex flex-wrap gap-2">
          {LOOK_PRESETS.map(({ label, accent, wallpaper }) => (
            <Button key={label} type="button" variant="outline" size="sm" className="rounded-full pointer-coarse:h-11"
              aria-pressed={settings.accent === accent && settings.chatWallpaper === wallpaper}
              onClick={() => updateSettings({ accent, chatWallpaper: wallpaper })}>
              <span aria-hidden="true" className="size-3.5 rounded-full" style={{ backgroundColor: ACCENT_LOOK[accent].swatch }} />
              {t(label)}
              {settings.accent === accent && settings.chatWallpaper === wallpaper && <Check />}
            </Button>
          ))}
        </div>
        <span className="mt-1 font-medium">{t('Color')}</span>
        <div role="radiogroup" aria-label={t('Color')} className="flex flex-wrap gap-2">
          {ACCENTS.map((accent) => (
            <button key={accent} type="button" role="radio" aria-checked={settings.accent === accent} aria-label={t(ACCENT_LOOK[accent].label)} title={t(ACCENT_LOOK[accent].label)}
              onClick={() => updateSettings({ accent })}
              className="grid size-11 place-items-center rounded-full text-stone-950 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
              <span className="grid size-8 place-items-center rounded-full" style={{ backgroundColor: ACCENT_LOOK[accent].swatch }}>
                {settings.accent === accent && <Check aria-hidden="true" className="size-4" />}
              </span>
            </button>
          ))}
        </div>
      </div>
      <div className="border-t">
        <SettingSwitch label={t('Pure black')} description={t('In the dark theme. Saves battery on OLED screens.')} checked={trueBlack} onCheckedChange={setTrueBlack} />
      </div>
      <div className="flex flex-col gap-3 border-t px-4 py-4">
        <span className="font-medium">{t('App icon')}</span>
        <div role="radiogroup" aria-label={t('App icon')} className="flex flex-wrap gap-3">
          {APP_ICONS.map((icon) => (
            <button key={icon} type="button" role="radio" aria-checked={settings.appIcon === icon} aria-label={t(APP_ICON_LABEL[icon])} title={t(APP_ICON_LABEL[icon])}
              onClick={() => updateSettings({ appIcon: icon })}
              className={cn('rounded-2xl border-2 p-0.5 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none', settings.appIcon === icon ? 'border-primary' : 'border-transparent')}>
              <img src={appIconUrl(icon)} alt="" width={56} height={56} loading="lazy" className="size-14 rounded-xl border" />
            </button>
          ))}
        </div>
        <p className="text-sm text-muted-foreground">{t('Install the app again to change it on the home screen.')}</p>
      </div>
      <div className="flex flex-col gap-3 border-t px-4 py-4">
        <span className="font-medium">{t('Text size')}</span>
        <ToggleGroup type="single" value={textSize} onValueChange={(value) => value && setTextSize(value as TextSize)} variant="outline" aria-label={t('Text size')} className="w-full">
          {TEXT_SIZES.map((size) => (
            <ToggleGroupItem key={size} value={size} className="min-w-0 flex-1 px-1.5">{t(TEXT_SIZE_LABEL[size])}</ToggleGroupItem>
          ))}
        </ToggleGroup>
      </div>
      <div className="flex flex-col gap-3 border-t px-4 py-4">
        <span className="font-medium">{t('Language')}</span>
        <ToggleGroup
          type="single"
          value={language()}
          onValueChange={(value) => value && setLanguage(value as Language)}
          variant="outline"
          spacing={2}
          aria-label={t('Language')}
          className="grid w-full grid-cols-3 gap-2"
        >
          {LANGUAGES.map(({ id, name }) => (
            <ToggleGroupItem key={id} value={id} lang={id} className="px-3">{name}</ToggleGroupItem>
          ))}
        </ToggleGroup>
        <p className="text-sm text-muted-foreground">{t('Changing it restarts the app.')}</p>
      </div>
      {isAppleTouchDevice() && isStandalone() && (
        <div className="border-t">
          <SettingSwitch
            label={t('Fill the whole screen')}
            description={t('Extend the installed iPhone app to the bottom edge of the screen.')}
            checked={fullScreen}
            onCheckedChange={setFullScreen}
          />
        </div>
      )}
    </Section>
  );
}

const VIBRATION_TEXT: Record<HapticSupport, string> = {
  vibration: t('When a buzz arrives or you send one'),
  ios: t('iPhone: light taps when you send a buzz. Needs System Haptics on.'),
  none: t('Not supported on this device'),
};

/** One of each effect to try on yourself. */
const TEST_EFFECTS: { effect: ChatEffect; label: string }[] = [
  { effect: { name: 'bomb' }, label: t('Test a bomb') },
  { effect: { name: 'fireworks' }, label: t('Test fireworks') },
  { effect: { name: 'hearts' }, label: t('Test hearts') },
  { effect: { name: 'rain', emoji: '🎉' }, label: t('Test emoji rain') },
];

function BuzzSection() {
  const { triggerBuzz, triggerEffect } = useBuzz();
  const [buzzSound, setBuzzSound] = useSetting('buzzSound');
  const [buzzShake, setBuzzShake] = useSetting('buzzShake');
  const [vibrate, setVibrate] = useSetting('vibrate');
  const [support] = useState(hapticSupport);

  return (
    <Section title={t('Buzz')}>
      <div className="flex items-center gap-4 border-b bg-amber-50 px-4 py-4 dark:bg-amber-400/10">
        <BeeMark className="size-12 shrink-0" />
        <p className="min-w-0 flex-1 text-sm">
          <span className="block font-semibold">{t('Test your buzz')}</span>
          <span className="text-muted-foreground">{t('Try it on yourself.')}</span>
        </p>
        <HapticPress onPress={() => triggerBuzz({})} className={cn(buttonVariants(), 'cursor-pointer rounded-full select-none')}>
          {t('Buzz me')}
        </HapticPress>
      </div>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-3 border-b bg-orange-50 px-4 py-4 dark:bg-orange-500/10">
        <BombMark className="size-12 shrink-0" />
        <p className="min-w-0 flex-1 basis-40 text-sm">
          <span className="block font-semibold">{t('Test effects')}</span>
          <span className="text-muted-foreground">{t('In a chat, hold the bee to send one.')}</span>
        </p>
        <div role="group" aria-label={t('Test effects')} className="flex gap-2">
          {TEST_EFFECTS.map(({ effect, label }) => (
            <HapticPress
              key={effect.name}
              onPress={() => triggerEffect(effect, {})}
              aria-label={label}
              title={label}
              className={cn(buttonVariants({ variant: 'outline', size: 'icon' }), 'size-11 cursor-pointer rounded-full bg-background select-none')}
            >
              <EffectMark effect={effect} className="size-6" />
            </HapticPress>
          ))}
        </div>
      </div>
      <SettingSwitch label={t('Buzz sound')} checked={buzzSound} onCheckedChange={setBuzzSound} />
      <SettingSwitch label={t('Shake the screen')} checked={buzzShake} onCheckedChange={setBuzzShake} />
      <SettingSwitch label={t('Vibrate')} description={VIBRATION_TEXT[support]} checked={vibrate} onCheckedChange={setVibrate} />
      {support !== 'none' && (
        <div className="flex items-center justify-between gap-4 border-t px-4 py-3.5">
          <SettingInline label={t('Test vibration')} description={t('Tap to feel it')} />
          <HapticPress
            onPress={() => hapticBuzz([200, 100, 200, 100, 300])}
            className={cn(buttonVariants({ variant: 'outline', size: 'sm' }), 'shrink-0 cursor-pointer rounded-full select-none')}
          >
            {t('Vibrate')}
          </HapticPress>
        </div>
      )}
    </Section>
  );
}

/** Title with its description underneath, taking the room left of a row's button. */
function ZapsSection() {
  const [quickZap, setQuickZap] = useSetting('quickZap');
  const [quickZapSats, setQuickZapSats] = useSetting('quickZapSats');
  const [currency, setCurrency] = useSetting('currency');
  const wallet = useWallet();
  return (
    <Section id="zaps" title={t('Zaps')}>
      <SettingSwitch label={t('Quick zap')} description={t('Press and hold ⚡ on a post to send at once.')} checked={quickZap} onCheckedChange={setQuickZap} />
      <div className="flex items-center justify-between gap-4 border-b px-4 py-3.5 last:border-b-0">
        <SettingInline label={t('Currency')} description={t('Wallet amounts are also shown in it.')} />
        <Combobox<FiatCurrency> size="sm" align="end" className="w-fit min-w-24 shrink-0 rounded-full" aria-label={t('Currency')}
          value={currency} onValueChange={setCurrency} options={FIAT_CURRENCIES.map(code => ({ value: code, label: code }))} />
      </div>
      {quickZap && (
        <div className="space-y-3 px-4 py-3.5">
          <SettingInline
            label={t('Quick zap amount')}
            description={wallet.configured ? t('Its message goes with it.') : t('Without a connected wallet, holding opens the zap window.')}
          />
          <ZapTierPicker selected={quickZapSats} onPick={(tier) => setQuickZapSats(tier.sats)} />
        </div>
      )}
    </Section>
  );
}

function HiveSection() {
  const [streak, setStreak] = useSetting('postingStreak');
  const { reactions } = useQuickReactions();
  const [open, setOpen] = useState<'reactions' | 'column' | null>(null);
  const row = 'flex min-h-14 w-full items-center justify-between gap-4 border-b px-4 py-3 text-left hover:bg-muted focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring rtl:text-right';
  return (
    <Section id="hive" title={t('Hive')}>
      <button type="button" className={row} onClick={() => setOpen('reactions')}>
        <span className="font-medium">{t('Quick reactions')}</span>
        <span aria-hidden="true" className="flex gap-1 text-xl leading-none [--custom-emoji-size:1.25rem] [--native-emoji-size:1.25rem]">
          {reactions.slice(0, MAX_QUICK).map(reaction => <CustomEmojiText key={reactionKey(reaction)} text={reaction.emoji} tags={reaction.custom ? emojiTagsForText(reaction.emoji, [reaction.custom]) : []} />)}
        </span>
      </button>
      <button type="button" className={row} onClick={() => setOpen('column')}>
        <span className="font-medium">{t('Side column')}</span>
        <ChevronRight aria-hidden="true" className="size-4 text-muted-foreground rtl:rotate-180" />
      </button>
      <SettingSwitch label={t('Posting streak')} description={t('Shows everyone how many days in a row you posted.')} checked={streak} onCheckedChange={setStreak} />
      {open === 'reactions' && <QuickReactionsDialog onClose={() => setOpen(null)} />}
      <WidgetsDialog open={open === 'column'} onOpenChange={value => !value && setOpen(null)} />
    </Section>
  );
}

function NotificationsSection() {
  const { toast } = useToast();
  const { settings, updateSettings } = useChatSettings();
  const [notifications, setNotifications] = useSetting('notifications');
  const [previews, setPreviews] = useSetting('notificationPreviews');
  const [pushEnabled, setPushEnabled] = useSetting('pushNotifications');
  const [social, setSocial] = useSetting('socialNotifications');
  const [followsOnly, setFollowsOnly] = useSetting('mentionsFromFollowsOnly');
  const [systemSound, setSystemSound] = useSetting('notificationSound');
  const [messageSound, setMessageSound] = useSetting('messageSound');
  const [tone, setTone] = useSetting('messageTone');
  const { user } = useCurrentUser();
  const { config: lock } = useAppLock();
  const push = usePushStatus();
  const [testing, setTesting] = useState(false);
  const on = notifications && push.supported && push.permission === 'granted';

  const toggle = async (value: boolean) => {
    if (!value) {
      setNotifications(false);
      return;
    }
    const permission = await requestNotificationPermission();
    if (permission === 'granted') setNotifications(true);
    else toast({ title: t('Notifications are blocked'), description: t('Allow them for this site in your browser settings.'), variant: 'destructive' });
  };

  const test = async () => {
    setTesting(true);
    try {
      await sendTestPush(pushEnabled);
      toast({ title: t('Test sent') });
    } catch (error) {
      toast({ title: t('Test failed'), description: error instanceof Error ? error.message : undefined, variant: 'destructive' });
    } finally {
      setTesting(false);
    }
  };

  const [testCall, setTestCall] = useLocalStorage<{ id: string; started: number; delay: number } | null>(
    `nostr-buzz:call-test:${user?.pubkey}`, null,
  );
  const [scheduling, setScheduling] = useState(false);
  const [testResult, setTestResult] = useState<{ id: string; confirmed: boolean }>();
  // Check the worker's receipt after unlocking or reopening Settings. A normal test push
  // or an older call test must never confirm this attempt.
  useEffect(() => {
    if (!testCall) return;
    let active = true;
    const check = async () => {
      const receipt = await pushGet('callTestShown');
      if (!active) return;
      const confirmed = receipt && (receipt.id === testCall.id ||
        (!testCall.delay && !receipt.id && receipt.at >= testCall.started));
      if (confirmed || Date.now() - testCall.started >= (testCall.delay + 30) * 1000) {
        setTestResult({ id: testCall.id, confirmed: Boolean(confirmed) });
      }
    };
    void check();
    const timeout = window.setTimeout(check, Math.max(0, testCall.started + (testCall.delay + 30) * 1000 - Date.now()));
    window.addEventListener(PUSH_TEST_ARRIVED_EVENT, check);
    document.addEventListener('visibilitychange', check);
    return () => {
      active = false;
      window.clearTimeout(timeout);
      window.removeEventListener(PUSH_TEST_ARRIVED_EVENT, check);
      document.removeEventListener('visibilitychange', check);
    };
  }, [testCall]);

  const ringMe = async () => {
    setScheduling(true);
    const id = crypto.randomUUID().replaceAll('-', '');
    const started = Date.now();
    try {
      const delay = await sendTestCall(id);
      setTestCall({ id, started: delay ? Date.now() : started, delay });
    } catch (error) {
      toast({ title: t('Test call failed'), description: error instanceof Error ? error.message : undefined, variant: 'destructive' });
    } finally {
      setScheduling(false);
    }
  };
  const result = testResult && testCall?.id === testResult.id ? testResult : undefined;
  const waiting = Boolean(testCall && !result);
  const ringText = scheduling ? t('Scheduling the test call…')
    : result?.confirmed ? t('This device displayed the test call notification.')
    : result ? t('Delivery unconfirmed. Check notification permissions and battery settings.')
    : testCall?.delay ? tf('Lock your phone now. The test notification is scheduled in {seconds} seconds.', { seconds: String(testCall.delay) })
    : testCall ? t('Waiting for the test notification…')
    : t('Schedule a test call, then lock your phone to check the notification.');

  const status = push.needsInstall
    ? t('Add nostr.buzz to your Home Screen first (Share, then Add to Home Screen).')
    : !push.supported
      ? t('Not supported in this browser.')
      : push.permission === 'denied'
        ? t('Blocked. Allow notifications in your browser settings.')
        : t('Messages, calls, buzzes and incoming zaps');

  // When a push last reached this device: a quick way to see that closed-app delivery works.
  const [lastPush, setLastPush] = useState<number>();
  useEffect(() => {
    void pushGet('lastPush').then(setLastPush);
  }, [testResult]);

  const pushStatus = !push.serverConfigured
    ? t('Not available in this build')
    : !on || !pushEnabled
      ? t('Get notifications when nostr.buzz is closed')
      : push.delivery === 'push'
        ? lastPush ? tf('On. Last one arrived {when}.', { when: formatDistanceToNow(lastPush, { addSuffix: true }) }) : t('On. This device is registered.')
        : push.delivery === 'blocked'
          ? t('Allow notifications for this installed app in your device settings, then return here.')
          : push.delivery === 'error'
            ? t('Registration failed. Trying again automatically.')
            : t('Connecting…');

  return (
    <Section id="notifications" title={t('Notifications')}>
      <SettingSwitch
        label={t('Notifications')}
        description={status}
        checked={on}
        onCheckedChange={(value) => void toggle(value)}
        disabled={!push.supported || push.permission === 'denied'}
      />
      <SettingSwitch
        label={t('Push when the app is closed')}
        description={pushStatus}
        checked={on && pushEnabled && push.serverConfigured}
        onCheckedChange={setPushEnabled}
        disabled={!on || !push.serverConfigured}
      />
      <SettingSwitch
        label={t('Hive activity')}
        description={t('Likes, follows, mentions, replies and reposts')}
        checked={social}
        onCheckedChange={setSocial}
        disabled={!on || !pushEnabled || !push.serverConfigured}
      />
      <SettingSwitch
        label={t('Mentions only from people I follow')}
        description={t('Mentions and replies from anyone else stay quiet')}
        checked={followsOnly}
        onCheckedChange={setFollowsOnly}
        disabled={!on || !pushEnabled || !push.serverConfigured || !social}
      />
      <SettingSwitch
        label={t('Show message preview')}
        description={user?.method !== 'nsec' ? t('This login keeps closed-app alerts generic')
          : lock ? t('App lock keeps closed-app alerts generic') : t('Name and text in the notification')}
        checked={previews}
        onCheckedChange={setPreviews}
        disabled={!on}
      />
      <SettingSwitch
        label={t('Notification sound')}
        description={t('Your device\'s sound. Off shows them silently.')}
        checked={systemSound}
        onCheckedChange={setSystemSound}
        disabled={!on}
      />
      <SettingSwitch
        label={t('In-app sound')}
        description={t('For new messages while nostr.buzz is open')}
        checked={messageSound}
        onCheckedChange={setMessageSound}
      />
      <div className="flex flex-col gap-3 border-b px-4 py-3.5">
        <span className={cn('font-medium', !messageSound && 'text-muted-foreground')}>{t('Tone')}</span>
        <ToggleGroup
          type="single"
          value={tone}
          onValueChange={(value) => {
            if (!value) return;
            setTone(value as MessageTone);
            playMessageSound(value as MessageTone);
          }}
          variant="outline"
          aria-label={t('In-app sound tone')}
          className="w-full"
          disabled={!messageSound}
        >
          {MESSAGE_TONE_NAMES.map((name) => (
            <ToggleGroupItem key={name} value={name} className="flex-1 px-3">
              {t(TONE_LABELS[name])}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      </div>
      <SettingSwitch label={t('Quiet hours')} description={t('Alerts arrive without sound')} checked={settings.quietHours} onCheckedChange={(quietHours) => updateSettings({ quietHours })} />
      {settings.quietHours && (
        <div className="flex flex-wrap items-center gap-3 border-b px-4 py-3.5">
          {([['quietFrom', t('From')], ['quietTo', t('Until')]] as const).map(([key, label]) => (
            <label key={key} className="flex flex-1 items-center gap-2 text-sm font-medium">
              {label}
              <Input type="time" dir="ltr" value={toClock(settings[key])} className="min-w-28"
                onChange={(event) => {
                  const minutes = fromClock(event.target.value);
                  if (minutes !== undefined) updateSettings({ [key]: minutes });
                }} />
            </label>
          ))}
        </div>
      )}
      <div className="flex items-center justify-between gap-4 px-4 py-3.5">
        <SettingInline label={t('Test')} description={t('Send yourself a notification')} />
        <Button variant="outline" size="sm" className="rounded-full" onClick={() => void test()} disabled={!on || testing}>
          {testing ? <Loader2 className="animate-spin" /> : null} {t('Send test')}
        </Button>
      </div>
      <div className="flex items-center justify-between gap-4 border-t px-4 py-3.5">
        <SettingInline label={t('Test call')} description={<span role="status">{ringText}</span>} />
        <Button variant="outline" size="sm" className="shrink-0 rounded-full" onClick={() => void ringMe()}
          disabled={!on || !pushEnabled || push.delivery !== 'push' || scheduling || waiting}>
          {scheduling || waiting ? <Loader2 className="motion-safe:animate-spin" /> : <Phone />} {t('Ring me')}
        </Button>
      </div>
    </Section>
  );
}

/** NIP-85 ranks by people's names, from the user's own provider (kind 10040) or Brainstorm. */
const TRUST_THRESHOLDS = [0, 25, 50, 75] as const;

function TrustScoreSetting() {
  const [trustScores, setTrustScores] = useSetting('trustScores');
  const [threshold, setThreshold] = useSetting('trustThreshold');
  const [spamFilter] = useSetting('spamFilter');
  const { provider } = useTrustProvider();
  return (
    <>
      <SettingSwitch
        label={t('Trust scores')}
        description={provider.own ? t('From your NIP-85 provider') : t('From Brainstorm (NIP-85)')}
        checked={trustScores}
        onCheckedChange={setTrustScores}
      />
      {trustScores && spamFilter && (
        <div className="flex items-center justify-between gap-4 border-b px-4 py-3.5 last:border-b-0">
          <span className="min-w-0">
            <span className="block font-medium">{t('Let in by trust score')}</span>
            <span className="mt-0.5 block text-sm text-muted-foreground">{t('Shows people outside your network with this score or more')}</span>
          </span>
          <Combobox size="sm" align="end" className="w-fit min-w-24 shrink-0 rounded-full" aria-label={t('Let in by trust score')}
            value={String(threshold)}
            options={TRUST_THRESHOLDS.map((value) => ({ value: String(value), label: value ? `${value}+` : t('Off') }))}
            onValueChange={(value) => setThreshold(Number(value))} />
        </div>
      )}
    </>
  );
}

/** Shared by both apps: link previews show in chats and posts, blocked people are hidden in both. */
function SafetySection() {
  const [linkPreviews, setLinkPreviews] = useSetting('linkPreviews');
  const [assistant, setAssistant] = useSetting('assistant');
  const ai = useAi();
  const [smallPictures, setSmallPictures] = useSetting('smallPictures');
  const [spamFilter, setSpamFilter] = useSetting('spamFilter');
  const [coverStrangers, setCoverStrangers] = useSetting('coverStrangerMedia');
  const [coverReported, setCoverReported] = useSetting('coverReported');
  const [defaultTimer, setDefaultTimer] = useSetting('defaultTimer');
  const blockedCount = useBlockedSet().size;
  const [blockedOpen, setBlockedOpen] = useState(false);
  const { words, hashtags } = useMutedTerms();
  const mutedCount = words.length + hashtags.length;
  const [shareMetrics, setShareMetrics] = useSetting('shareMetrics');
  const [mutedOpen, setMutedOpen] = useState(false);
  const [clientTag, setClientTag] = useState(sharesClientTag);

  return (
    <Section title={t('Privacy & safety')}>
      <AppLockSetting />
      <div className="border-b"><StoryReceiptSetting /></div>
      <SettingSwitch
        label={t('Spam filter')}
        description={t('Hide people outside your network')}
        checked={spamFilter}
        onCheckedChange={setSpamFilter}
      />
      <TrustScoreSetting />
      <SettingSwitch
        label={t("Cover strangers' media")}
        description={t("Photos and videos from people you don't follow wait for a tap")}
        checked={coverStrangers}
        onCheckedChange={setCoverStrangers}
      />
      <SettingSwitch
        label={t('Cover reported posts')}
        description={t('When someone you follow reported them')}
        checked={coverReported}
        onCheckedChange={setCoverReported}
      />
      {ai.supported && (
        <SettingSwitch
          label={t('Assistant')}
          description={t('It runs in your browser. What you ask stays on this device.')}
          checked={assistant}
          onCheckedChange={setAssistant}
        />
      )}
      <DictationSetting />
      <SettingSwitch
        label={t('Link previews')}
        description={t('Loaded by the nostr.buzz server, so sites don\'t see you')}
        checked={linkPreviews}
        onCheckedChange={setLinkPreviews}
      />
      <SettingSwitch
        label={t('Smaller pictures')}
        description={t('Resized by the nostr.buzz server, so they load faster')}
        checked={smallPictures}
        onCheckedChange={setSmallPictures}
      />
      <SettingSwitch
        label={t('Show app name')}
        description={t('Your posts and messages say they come from nostr.buzz')}
        checked={clientTag}
        onCheckedChange={(share) => {
          setSharesClientTag(share);
          setClientTag(share);
        }}
      />
      <SettingSwitch
        label={t('Share app speed')}
        description={t('Helps make it faster. No account, no content.')}
        checked={shareMetrics}
        onCheckedChange={setShareMetrics}
      />
      <div className="flex items-center justify-between gap-4 border-b px-4 py-3.5">
        <SettingInline label={t('Disappearing messages')} description={t('For new chats you start')} />
        <Combobox size="sm" align="end" className="w-fit min-w-28 shrink-0 rounded-full" aria-label={t('Disappearing messages for new chats')}
          value={String(defaultTimer)}
          options={TIMER_OPTIONS.map((option) => ({ value: String(option.seconds), label: t(option.label) }))}
          onValueChange={(value) => setDefaultTimer(Number(value))} />
      </div>
      <div className="flex items-center justify-between gap-4 px-4 py-3.5">
        <SettingInline
          label={t('Blocked')}
          description={blockedCount === 0 ? t('No one') : blockedCount === 1 ? tf('{n} person, in chats and posts', { n: blockedCount }) : tf('{n} people, in chats and posts', { n: blockedCount })}
        />
        <Button variant="outline" size="sm" className="shrink-0 rounded-full" onClick={() => setBlockedOpen(true)}>
          {t('Manage')}
        </Button>
      </div>
      <BlockedPeopleDialog open={blockedOpen} onOpenChange={setBlockedOpen} />
      <div className="flex items-center justify-between gap-4 border-t px-4 py-3.5">
        <SettingInline
          label={t('Muted words')}
          description={mutedCount === 0 ? t('None') : tf('{n} muted, hidden from feeds', { n: new Intl.NumberFormat(locale()).format(mutedCount) })}
        />
        <Button variant="outline" size="sm" className="shrink-0 rounded-full" onClick={() => setMutedOpen(true)}>
          {t('Manage')}
        </Button>
      </div>
      <MutedWordsDialog open={mutedOpen} onOpenChange={setMutedOpen} />
      <div className="flex items-center justify-between gap-4 border-t px-4 py-3.5">
        <SettingInline label={t('Reports and mutes')} description={t('Who reported or muted you')} />
        <Button asChild variant="outline" size="sm" className="shrink-0 rounded-full">
          <Link to="/social/standing">{t('Open')}</Link>
        </Button>
      </div>
    </Section>
  );
}

function ChatsSection() {
  const [enterToSend, setEnterToSend] = useSetting('enterToSend');
  const [strangers, setStrangers] = useSetting('buzzFromStrangers');
  const [silenceUnknown, setSilenceUnknown] = useSetting('silenceUnknownCallers');
  const [legacy, setLegacy] = useSetting('legacyDMs');
  const [shareTyping, setShareTyping] = useSetting('shareTyping');
  const [wallpaper, setWallpaper] = useSetting('chatWallpaper');
  const [receipts, setReceipts] = useSetting('readReceipts');
  const [compressVideos, setCompressVideos] = useSetting('compressVideos');
  const [movingEmoji, setMovingEmoji] = useSetting('movingEmoji');
  const [callDataSaver, setCallDataSaver] = useSetting('callDataSaver');
  const [noiseRemoval, setNoiseRemoval] = useSetting('noiseRemoval');
  const [liveCaptions, setLiveCaptions] = useSetting('liveCaptions');

  return (
    <Section title={t('Messages')}>
      <div className="space-y-3 border-b px-4 py-3.5">
        <span className="block font-medium">{t('Chat background')}</span>
        <div role="radiogroup" aria-label={t('Chat background')} className="grid grid-cols-4 gap-2 sm:grid-cols-7">
          {CHAT_WALLPAPERS.map(item => (
            <button key={item} type="button" role="radio" aria-checked={wallpaper === item} onClick={() => setWallpaper(item)}
              className="group flex flex-col items-center gap-1.5 rounded-xl focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background focus-visible:outline-none">
              <span data-wallpaper={item} className={cn(
                'chat-wallpaper block aspect-square w-full rounded-xl border-2 transition-colors',
                wallpaper === item ? 'border-primary' : 'border-border group-hover:border-muted-foreground',
              )} />
              <span className={cn('max-w-full truncate text-xs', wallpaper === item ? 'font-semibold' : 'text-muted-foreground')}>{t(WALLPAPER_LABEL[item])}</span>
            </button>
          ))}
        </div>
      </div>
      <SettingSwitch label={t('Enter to send')} description={t('Shift + Enter for a new line')} checked={enterToSend} onCheckedChange={setEnterToSend} />
      <SettingSwitch
        label={t('Moving emoji')}
        description={t('One emoji sent alone moves. Animations by Google, CC BY 4.0.')}
        checked={movingEmoji}
        onCheckedChange={setMovingEmoji}
      />
      <SettingSwitch
        label={t('Typing indicator')}
        description={t('Show when you’re typing')}
        checked={shareTyping}
        onCheckedChange={setShareTyping}
      />
      <SettingSwitch
        label={t('Read receipts')}
        description={t('Show others two ticks when you read their messages')}
        checked={receipts}
        onCheckedChange={setReceipts}
      />
      <SettingSwitch
        label={t('Compress videos')}
        description={t('Smaller and quicker to send, in chats and posts')}
        checked={compressVideos}
        onCheckedChange={setCompressVideos}
      />
      <SettingSwitch
        label={t('Silence unknown callers')}
        description={t('Their calls don’t ring, but stay in your calls')}
        checked={silenceUnknown}
        onCheckedChange={setSilenceUnknown}
      />
      <SettingSwitch
        label={t('Use less data for calls')}
        description={t('Video at 360p in calls and meetings')}
        checked={callDataSaver}
        onCheckedChange={setCallDataSaver}
      />
      {supportsNoiseFilter() && (
        <SettingSwitch
          label={t('Noise removal')}
          description={t('Keeps only your voice in calls, meetings and rooms')}
          checked={noiseRemoval}
          onCheckedChange={setNoiseRemoval}
        />
      )}
      {supportsLiveCaptions() && (
        <>
          <SettingSwitch
            label={t('Live captions')}
            description={t('What others say in calls and meetings, written on this device')}
            checked={liveCaptions}
            onCheckedChange={setLiveCaptions}
          />
          {liveCaptions && (
            <div className="border-b px-4 py-3.5 last:border-b-0">
              <CaptionChoices />
            </div>
          )}
        </>
      )}
      <SettingSwitch
        label={t('Buzzes from strangers')}
        description={t('From people you don\'t follow')}
        checked={strangers}
        onCheckedChange={setStrangers}
      />
      <SettingSwitch
        label={t('Receive older-format messages')}
        description={t('Include messages from apps that use basic encryption')}
        checked={legacy}
        onCheckedChange={setLegacy}
      />
    </Section>
  );
}

function RelayEditor({
  relays,
  onChange,
  max,
  renderExtra,
}: {
  relays: string[];
  onChange: (relays: string[]) => void;
  max?: number;
  renderExtra?: (url: string) => ReactNode;
}) {
  const [input, setInput] = useState('');
  const [error, setError] = useState<string>();
  const [about, setAbout] = useState<string>();
  const inputId = useId();

  const add = () => {
    const value = input.trim();
    const bareHost = /^(?:[\w.-]+|\[[\da-f:.]+\])(?::\d+)?(?:[/?#]|$)/i.test(value);
    const normalized = normalizeSecureRelayUrl(bareHost ? `wss://${value}` : value);
    if (!normalized) {
      setError(t('Enter a valid wss:// relay address.'));
      return;
    }
    if (relays.includes(normalized)) {
      setError(t('That relay is already in the list.'));
      return;
    }
    if (max && relays.length >= max) {
      setError(tf('Keep this list to {n} relays or fewer.', { n: max }));
      return;
    }
    onChange([...relays, normalized]);
    setInput('');
    setError(undefined);
  };

  return (
    <div>
      <ul>
        {relays.map((url) => (
          <li key={url} className="flex items-center gap-3 border-b px-4 py-2.5">
            <span className="size-2 shrink-0 rounded-full bg-emerald-500" aria-hidden="true" />
            <span className="min-w-0 flex-1 truncate font-mono text-sm">{url.replace(/^wss:\/\//, '').replace(/\/$/, '')}</span>
            <Button variant="ghost" size="icon-sm" className="rounded-full" aria-label={tf('About {name}', { name: url })} title={t('Details')} onClick={() => setAbout(url)}>
              <Info />
            </Button>
            {renderExtra?.(url)}
            <Button variant="ghost" size="icon-sm" className="rounded-full" aria-label={tf('Remove {name}', { name: url })} onClick={() => onChange(relays.filter((r) => r !== url))}>
              <X />
            </Button>
          </li>
        ))}
        {relays.length === 0 && <li className="border-b px-4 py-3 text-sm text-muted-foreground">{t('No relays yet.')}</li>}
      </ul>
      <div className="flex gap-2 px-4 py-3">
        <label htmlFor={inputId} className="sr-only">
          {t('Relay address')}
        </label>
        <Input
          id={inputId}
          value={input}
          onChange={(event) => {
            setInput(event.target.value);
            setError(undefined);
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault();
              add();
            }
          }}
          placeholder="wss://relay.example.com"
          aria-invalid={!!error}
          className="font-mono text-sm"
        />
        <Button variant="outline" onClick={add} aria-label={t('Add relay')}>
          <Plus />
        </Button>
      </div>
      {error && <p className="px-4 pb-3 text-sm text-destructive">{error}</p>}
      {about && <RelayInfoDialog relay={about} onClose={() => setAbout(undefined)} />}
    </div>
  );
}

function InboxRelaysSection() {
  const { user } = useCurrentUser();
  const info = useDMRelayInfo(user?.pubkey);
  const publish = usePublishInboxRelays();
  const { toast } = useToast();
  const [draft, setDraft] = useState<string[] | null>(null);

  const current = info.data?.inbox ?? [];
  const relays = draft ?? current;
  const dirty = draft !== null && draft.join('|') !== current.join('|');

  const save = (urls = relays) => {
    publish.mutate(urls, {
      onSuccess: () => {
        setDraft(null);
        toast({ title: t('Inbox relays published') });
      },
      onError: (error) => toast({ title: t('Could not publish'), description: error.message, variant: 'destructive' }),
    });
  };

  return (
    <Section
      id="inbox"
      title={t('Private message inbox')}
      description={t('Where you receive messages. Use 1 to 3 relays.')}
    >
      {info.isLoading ? (
        <div className="flex items-center gap-2 px-4 py-4 text-sm text-muted-foreground">
          <Loader2 className="size-4 animate-spin" /> {t('Loading your inbox…')}
        </div>
      ) : (
        <>
          {info.isError && draft === null ? (
            <div role="status" className="flex items-center justify-between gap-3 border-b px-4 py-3 text-sm text-muted-foreground">
              {t('Couldn\'t load your inbox.')}
              <Button variant="ghost" size="sm" className="shrink-0 rounded-full" onClick={() => void info.refetch()}>{t('Try again')}</Button>
            </div>
          ) : current.length === 0 && draft === null && (
            // One tap, with the recommended relays: no list to fill in first.
            <div className="flex items-center justify-between gap-3 border-b bg-amber-50 px-4 py-3 text-sm text-amber-950 dark:bg-amber-400/10 dark:text-amber-100">
              {t('No inbox yet. People can\'t message you.')}
              <Button size="sm" className="shrink-0 rounded-full px-4" onClick={() => save(DEFAULT_INBOX_RELAYS)} disabled={publish.isPending}>
                {publish.isPending && <Loader2 className="motion-safe:animate-spin" />} {t('Turn on')}
              </Button>
            </div>
          )}
          <RelayEditor relays={relays} onChange={setDraft} max={MAX_INBOX_RELAYS} />
          <div className="flex flex-wrap justify-end gap-2 border-t px-4 py-3">
            <Button variant="ghost" onClick={() => setDraft(DEFAULT_INBOX_RELAYS)}>
              {t('Use recommended')}
            </Button>
            <Button onClick={() => save()} disabled={publish.isPending || relays.length === 0 || (!dirty && current.length > 0)}>
              {publish.isPending && <Loader2 className="animate-spin" />} {current.length === 0 && !dirty ? t('Publish') : t('Save')}
            </Button>
          </div>
        </>
      )}
    </Section>
  );
}

function NetworkRelaysSection() {
  const { config, updateConfig } = useAppContext();
  const { mutateAsync: publish, isPending } = useNostrPublish();
  const { toast } = useToast();
  const [draft, setDraft] = useState<{ url: string; read: boolean; write: boolean }[] | null>(null);
  const relays = draft ?? config.relayMetadata.relays;

  const setUrls = (urls: string[]) => {
    setDraft(urls.map((url) => relays.find((r) => normalizeRelayUrl(r.url) === url) ?? { url, read: true, write: true }));
  };
  const toggle = (url: string, key: 'read' | 'write') =>
    setDraft(relays.map((relay) => (normalizeRelayUrl(relay.url) === url ? { ...relay, [key]: !relay[key] } : relay)));

  const save = async () => {
    if (!draft) return;
    const cleaned = draft.filter((relay) => relay.read || relay.write);
    try {
      await publish({
        kind: 10002,
        content: '',
        tags: cleaned.map((relay) =>
          relay.read && relay.write ? ['r', relay.url] : ['r', relay.url, relay.read ? 'read' : 'write'],
        ),
      });
      updateConfig((current) => ({ ...current, relayMetadata: { relays: cleaned, updatedAt: nowSeconds() } }));
      setDraft(null);
      toast({ title: t('Relays saved') });
    } catch (error) {
      toast({ title: t('Could not save relays'), description: error instanceof Error ? error.message : undefined, variant: 'destructive' });
    }
  };

  return (
    <Section title={t('Network relays')} description={t('For your profile and public data.')}>
      <RelayEditor
        relays={[...new Set(relays.map(relay => normalizeRelayUrl(relay.url)).filter(url => url !== undefined))]}
        onChange={setUrls}
        renderExtra={(url) => {
          const relay = relays.find((r) => normalizeRelayUrl(r.url) === url);
          if (!relay) return null;
          return (
            <span className="flex gap-1">
              {(['read', 'write'] as const).map((key) => (
                <button
                  key={key}
                  type="button"
                  aria-pressed={relay[key]}
                  onClick={() => toggle(url, key)}
                  className={
                    relay[key]
                      ? 'rounded-full bg-primary px-2 py-0.5 text-xs font-semibold text-primary-foreground'
                      : 'rounded-full border px-2 py-0.5 text-xs text-muted-foreground'
                  }
                >
                  {t(key)}
                </button>
              ))}
            </span>
          );
        }}
      />
      {draft && (
        <div className="flex justify-end gap-2 border-t px-4 py-3">
          <Button variant="ghost" onClick={() => setDraft(null)}>
            {t('Cancel')}
          </Button>
          <Button onClick={() => void save()} disabled={isPending}>
            {isPending && <Loader2 className="animate-spin" />} {t('Save & publish')}
          </Button>
        </div>
      )}
      {!draft && <RelayTools />}
    </Section>
  );
}

function StorageSection() {
  const { clearLocalCache } = useDM();
  const { exportAll, chatCount, leavesOut } = useChatExport();
  const { user } = useCurrentUser();
  const [managing, setManaging] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const { logout } = useLoginActions();
  const navigate = useNavigate();
  const [confirmLogout, setConfirmLogout] = useState(false);
  const backup = useKeyBackup();
  const [backingUp, setBackingUp] = useState(false);
  const [syncSettings, setSyncSettings] = useSetting('syncSettings');

  return (
    <Section title={t('Account & storage')}>
      <SettingSwitch
        label={t('Sync settings')}
        description={t('And your music, across your devices, encrypted')}
        checked={syncSettings}
        onCheckedChange={setSyncSettings}
      />
      <AccountFile />
      <ChatBackup />
      <MoveChats />
      <div className="flex items-center justify-between gap-4 border-b px-4 py-3.5">
        <SettingInline label={t('Export all chats')} description={leavesOut ? t('Not encrypted. Locked chats are left out.') : t('To read elsewhere. It\'s not encrypted.')} />
        <Button variant="outline" className="shrink-0" disabled={chatCount === 0} onClick={() => void exportAll()}>
          <Download /> {t('Export')}
        </Button>
      </div>
      <div className="flex items-center justify-between gap-4 border-b px-4 py-3.5">
        <SettingInline label={t('Storage')} description={t('See what takes space')} />
        <Button variant="outline" className="shrink-0" onClick={() => setManaging(true)}>
          <HardDrive /> {t('Manage')}
        </Button>
      </div>
      <div className="flex items-center justify-between gap-4 border-b px-4 py-3.5">
        <SettingInline label={t('Clear message cache')} description={t('Reload messages from relays')} />
        <Button variant="outline" className="shrink-0" onClick={() => setConfirm(true)}>
          <Trash2 /> {t('Clear')}
        </Button>
      </div>
      <div className="flex items-center justify-between gap-4 px-4 py-3.5">
        <SettingInline label={t('Log out')} description={t('Back up your key first')} />
        <Button variant="destructive" className="shrink-0" onClick={() => setConfirmLogout(true)}>
          <LogOut /> {t('Log out')}
        </Button>
      </div>

      <AlertDialog open={confirm} onOpenChange={setConfirm}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('Clear the local cache?')}</AlertDialogTitle>
          </AlertDialogHeader>
          <AlertDialogBody>
            <AlertDialogDescription>
              {t('Messages will reload from relays.')}
            </AlertDialogDescription>
          </AlertDialogBody>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('Cancel')}</AlertDialogCancel>
            <AlertDialogAction onClick={() => void clearLocalCache()}>{t('Clear cache')}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={confirmLogout} onOpenChange={setConfirmLogout}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('Log out of nostr.buzz?')}</AlertDialogTitle>
          </AlertDialogHeader>
          <AlertDialogBody>
            <AlertDialogDescription>
              {t('Back up your secret key (nsec) first.')}
            </AlertDialogDescription>
          </AlertDialogBody>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('Cancel')}</AlertDialogCancel>
            {backup.needed && (
              <Button variant="outline" onClick={() => { setConfirmLogout(false); setBackingUp(true); }}>
                <KeyRound /> {t('Back up key')}
              </Button>
            )}
            <AlertDialogAction
              className="bg-destructive text-white hover:bg-destructive/90"
              onClick={() => {
                void logout();
                navigate('/');
              }}
            >
              {t('Log out')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      {managing && user && <StorageDialog owner={user.pubkey} onClose={() => setManaging(false)} />}
      <KeyBackupDialog open={backingUp} onOpenChange={setBackingUp} />
    </Section>
  );
}

function AboutSection() {
  const { toast } = useToast();
  const [checking, setChecking] = useState(false);
  const built = new Date(APP_BUILT_AT);
  const [display] = useState(screenInfo);

  const check = async () => {
    setChecking(true);
    // In the desktop app, the app's own new version too: it shows its update dialog.
    const [available, app] = await Promise.all([checkForUpdate(), checkDesktopUpdate()]);
    setChecking(false);
    if (app?.available && app.stage !== 'none') showDesktopUpdate();
    else if (available) applyUpdate();
    else if (!newerAndroidApp(installedAndroidApp(), getUpdateState().android)) toast({ title: t("You're up to date") });
  };

  return (
    <Section title={t('About')}>
      <div className="flex items-center gap-4 border-b px-4 py-5">
        <BeeMark className="size-14" />
        <div>
          <Wordmark className="text-xl" />
          <p className="text-sm text-muted-foreground">
            {t('Private chats and posts on Nostr.')}
          </p>
        </div>
      </div>
      <div className="flex items-center justify-between gap-4 px-4 py-3.5">
        <SettingInline
          label={t('Version')}
          description={<>{APP_RELEASE}{Number.isFinite(built.getTime()) && <> · <RelativeTime seconds={built.getTime() / 1000} /></>}</>}
        />
        <Button variant="outline" size="sm" className="shrink-0 rounded-full" onClick={() => void check()} disabled={checking}>
          {checking ? <Loader2 className="animate-spin" /> : null} {t('Check now')}
        </Button>
      </div>
      <AndroidAppRow />
      <p className="border-t px-4 py-2.5 text-xs text-muted-foreground">{display}</p>
    </Section>
  );
}

/** Where else to use nostr.buzz: the desktop and Android apps, and the site. */
function AppsSection() {
  return (
    <Section title={t('Apps')} description={t('On all your devices')}>
      <AppDownloads className="p-4" allDownloads />
    </Section>
  );
}
