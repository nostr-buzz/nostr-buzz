import { type ReactNode, Suspense, useContext, useEffect, useState } from "react";
import { Navigate, NavigationType, Outlet, Route, Routes, UNSAFE_LocationContext as LocationContext } from "react-router-dom";
import { ScrollToTop } from "./components/ScrollToTop";
import { EdgeSwipeBack } from "./components/EdgeSwipeBack";

import { BuzzProvider } from "./components/buzz/BuzzProvider";
import { CallProvider } from "./components/calls/CallProvider";
import { AppShell } from "./components/chat/AppShell";
import { DMProvider } from "./components/dm/DMProvider";
import { UpdateManager } from "./components/UpdateManager";
import { AndroidUpdate } from "./components/AndroidUpdate";
import { DesktopUpdate } from "./components/DesktopUpdate";
import { RemoteSignerHost } from "./components/RemoteSignerHost";
import { AppLockScreen } from "./components/AppLock";
import { StreakRunner } from "./components/social/StreakRunner";
import { ScheduledPostsRunner } from "./components/social/ScheduledPostsRunner";
import { AwayRunner } from "./components/chat/AwayRunner";
import { LiveLocationRunner } from "./components/chat/LiveLocationRunner";
import { ScheduledMessagesRunner } from "./components/chat/ScheduledMessagesRunner";
import { RemindersRunner } from "./components/RemindersRunner";
import { InviteGreeting } from "./components/InviteGreeting";
import { MusicSync } from "./components/MusicSync";
import { SettingsSync } from "./components/SettingsSync";
import Index from "./pages/Index";
import NotFound from "./pages/NotFound";
import OpenLinkPage from "./pages/OpenLinkPage";
import { WalletProvider } from "./components/wallet/WalletProvider";
import { NutzapReceiver } from "./components/wallet/NutzapReceiver";
import { SubscriptionsRunner } from "./components/social/SubscriptionsRunner";
import { TempBlocksRunner } from "./components/TempBlocksRunner";
import { MediaViewerProvider } from "./components/media/MediaViewerProvider";
import { StoriesProvider } from "./components/social/StoriesProvider";
import { GlobalSearch } from "./components/GlobalSearch";
import { AssistantHost } from "./components/assistant/AssistantHost";
import { KeyboardShortcuts } from "./components/KeyboardShortcuts";
import { SignInHost } from "./components/auth/SignInHost";
import { IncomingZaps } from "./components/social/IncomingZaps";
import { MeetingDock } from "./components/meeting/MeetingDock";
import { PlayerDock } from "@/components/media/PlayerDock";
import { isPersonPath } from '@/lib/profilePath';
import { AudioRoomDock } from "./components/audio/AudioRoomDock";
import { BroadcastDock } from "./components/social/BroadcastDock";
import { PageLoading } from "./components/PageLoading";
import { Kept, type Place } from "./components/KeepAlive";
import { useCurrentUser } from "./hooks/useCurrentUser";
import { useSectionCounts } from "./hooks/useSectionCounts";
import { MORE_PATH, rememberSection, samePlace, type Section, sectionOf } from "./lib/keptPages";
import { lazy } from "@/lib/lazy";

// Every page but the chat list is its own download, so the first screen waits only for what it
// shows: the page at the address being opened starts downloading with the app (see
// fetchOpeningPage), and once the app is idle the others are fetched ahead, so opening one from
// the bars shows it at once.
const pages = {
  chat: () => import("./pages/ChatPage"),
  feed: () => import("./pages/social/SocialHome"),
  socialLayout: () => import("./components/social/SocialLayout").then(module => ({ default: module.SocialLayout })),
  notifications: () => import("./pages/social/NotificationsPage"),
  nip19: () => import("./pages/NIP19Page").then(module => ({ default: module.NIP19Page })),
  emojis: () => import("./pages/EmojiPacksPage"),
  settings: () => import("./pages/SettingsPage"),
  wallet: () => import("./pages/WalletPage"),
  join: () => import("./pages/JoinPage"),
  people: () => import("./pages/social/PeoplePage"),
  packs: () => import("./pages/social/FollowPacksPage"),
  explore: () => import("./pages/social/ExplorePage").then(module => ({ default: module.ExplorePage })),
  reads: () => import("./pages/social/ReadsPage").then(module => ({ default: module.ReadsPage })),
  write: () => import("./pages/social/WriteArticlePage").then(module => ({ default: module.WriteArticlePage })),
  themes: () => import("./pages/social/ThemesPage"),
  badges: () => import("./pages/social/BadgesPage").then(module => ({ default: module.BadgesPage })),
  standing: () => import("./pages/social/StandingPage").then(module => ({ default: module.StandingPage })),
  bookmarks: () => import("./pages/social/BookmarksPage").then(module => ({ default: module.BookmarksPage })),
  lists: () => import("./pages/social/ListsPage").then(module => ({ default: module.ListsPage })),
  communities: () => import("./pages/social/CommunitiesPage").then(module => ({ default: module.CommunitiesPage })),
  groups: () => import("./pages/social/GroupsPage").then(module => ({ default: module.GroupsPage })),
  group: () => import("./pages/social/GroupsPage").then(module => ({ default: module.GroupPage })),
  publicChats: () => import("./pages/social/PublicChatsPage").then(module => ({ default: module.PublicChatsPage })),
  publicChat: () => import("./pages/social/PublicChatsPage").then(module => ({ default: module.PublicChatPage })),
  today: () => import("./pages/social/TodayPage").then(module => ({ default: module.TodayPage })),
  live: () => import("./pages/social/LivePage").then(module => ({ default: module.LivePage })),
  rooms: () => import("./pages/social/AudioRoomsPage").then(module => ({ default: module.AudioRoomsPage })),
  media: () => import("./pages/social/MediaPage").then(module => ({ default: module.MediaPage })),
  events: () => import("./pages/social/EventsPage").then(module => ({ default: module.EventsPage })),
  market: () => import("./pages/social/MarketPage").then(module => ({ default: module.MarketPage })),
  music: () => import("./pages/social/MusicPage").then(module => ({ default: module.MusicPage })),
  library: () => import("./pages/social/LibraryPage").then(module => ({ default: module.LibraryPage })),
  source: () => import("./pages/social/SourcePage").then(module => ({ default: module.SourcePage })),
  more: () => import("./pages/MorePage").then(module => ({ default: module.MorePage })),
  about: () => import("./pages/social/AboutPage").then(module => ({ default: module.AboutPage })),
  letters: () => import("./pages/social/LettersPage").then(module => ({ default: module.LettersPage })),
  help: () => import("./pages/social/HelpPage").then(module => ({ default: module.HelpPage })),
  wrapped: () => import("./pages/social/WrappedPage"),
  insights: () => import("./pages/social/InsightsPage").then(module => ({ default: module.InsightsPage })),
  subscriptions: () => import("./pages/social/SubscriptionsPage").then(module => ({ default: module.SubscriptionsPage })),
  meeting: () => import("./pages/MeetingHub"),
};
const ChatPage = lazy(pages.chat);
const SocialHome = lazy(pages.feed);
const SocialLayout = lazy(pages.socialLayout);
const NotificationsPage = lazy(pages.notifications);
const NIP19Page = lazy(pages.nip19);
const ThemesPage = lazy(pages.themes);
const EmojiPacksPage = lazy(pages.emojis);
const SettingsPage = lazy(pages.settings);
const WalletPage = lazy(pages.wallet);
const PaymentLinkPage = lazy(() => import("./pages/PaymentLinkPage"));
const BuzzConnectPage = lazy(() => import("./pages/BuzzConnectPage"));
const JoinPage = lazy(pages.join);
const RecoverPage = lazy(() => import("./pages/RecoverPage"));
const InvitePage = lazy(() => import("./pages/InvitePage"));
const PeoplePage = lazy(pages.people);
const FollowPacksPage = lazy(pages.packs);
const ExplorePage = lazy(pages.explore);
const ReadsPage = lazy(pages.reads);
const WriteArticlePage = lazy(pages.write);
const BadgesPage = lazy(pages.badges);
const StandingPage = lazy(pages.standing);
const BookmarksPage = lazy(pages.bookmarks);
const ListsPage = lazy(pages.lists);
const CommunitiesPage = lazy(pages.communities);
const GroupsPage = lazy(pages.groups);
const GroupPage = lazy(pages.group);
const PublicChatsPage = lazy(pages.publicChats);
const PublicChatPage = lazy(pages.publicChat);
const TodayPage = lazy(pages.today);
const LivePage = lazy(pages.live);
const AudioRoomsPage = lazy(pages.rooms);
const MediaPage = lazy(pages.media);
const EventsPage = lazy(pages.events);
const MarketPage = lazy(pages.market);
const MusicPage = lazy(pages.music);
const LibraryPage = lazy(pages.library);
const SourcePage = lazy(pages.source);
const AboutPage = lazy(pages.about);
const LettersPage = lazy(pages.letters);
const HelpPage = lazy(pages.help);
const MorePage = lazy(pages.more);
const WrappedPage = lazy(pages.wrapped);
const InsightsPage = lazy(pages.insights);
const SubscriptionsPage = lazy(pages.subscriptions);
const MeetingHub = lazy(pages.meeting);

/** Pages reached from the bars, fetched ahead once the app is idle. */
const AHEAD = [pages.chat, pages.notifications, pages.nip19, pages.more, pages.reads, pages.explore, pages.people, pages.packs, pages.communities, pages.groups, pages.publicChats, pages.live, pages.rooms, pages.media, pages.events, pages.market, pages.music, pages.library, pages.about, pages.letters, pages.bookmarks, pages.lists, pages.badges, pages.emojis, pages.meeting, pages.wallet, pages.settings];

function loading(page: ReactNode, shell = false) {
  return <Suspense fallback={<PageLoading shell={shell} />}>{page}</Suspense>;
}

/** The page at the address being opened: its download starts now, alongside the app's own. */
function fetchOpeningPage(pathname: string) {
  const opening = pathname.startsWith("/chat/") ? [pages.chat]
    : pathname === "/social/notifications" ? [pages.socialLayout, pages.notifications]
    : pathname === "/social" || pathname === "/social/" ? [pages.socialLayout, pages.feed]
    : sectionOf(pathname) === "more" || pathname === "/social/more" ? [pages.more]
    : pathname.startsWith("/social/") ? [pages.socialLayout]
    : /^\/(note1|nevent1|naddr1)/.test(pathname) || isPersonPath(pathname) ? [pages.nip19]
    : [];
  for (const page of opening) void page().catch(() => undefined);
}
fetchOpeningPage(window.location.pathname);

/*
 * The app's sections. Each stays mounted once opened, hidden while another shows, so
 * switching between Messages, Social, Meeting and Settings is instant and each comes
 * back as it was left (the open chat, the feed and its place).
 */
const SECTIONS: Record<Section, ReactNode> = {
  messenger: (
    <StoriesProvider>
      <Routes>
        <Route element={<AppShell />}>
          <Route path="/" element={<Index />} />
          <Route path="/chat/:id" element={loading(<ChatPage />)} />
        </Route>
      </Routes>
    </StoriesProvider>
  ),
  social: (
    <StoriesProvider>
      <Routes>
        <Route element={loading(<SocialLayout />, true)}>
          <Route path="/social" element={loading(<SocialHome />)} />
          <Route path="/social/reads" element={loading(<ReadsPage />)} />
          <Route path="/social/reads/write" element={loading(<WriteArticlePage />)} />
          <Route path="/social/emojis" element={loading(<EmojiPacksPage />)} />
          <Route path="/social/explore" element={loading(<ExplorePage />)} />
          <Route path="/social/themes" element={loading(<ThemesPage />)} />
          <Route path="/social/badges" element={loading(<BadgesPage />)} />
          <Route path="/social/standing" element={loading(<StandingPage />)} />
          <Route path="/social/people" element={loading(<PeoplePage />)} />
          <Route path="/social/packs" element={loading(<FollowPacksPage />)} />
          <Route path="/social/bookmarks" element={loading(<BookmarksPage />)} />
          <Route path="/social/lists" element={loading(<ListsPage />)} />
          <Route path="/social/communities" element={loading(<CommunitiesPage />)} />
          <Route path="/social/groups" element={loading(<GroupsPage />)} />
          <Route path="/social/groups/:relay/:id" element={loading(<GroupPage />)} />
          <Route path="/social/chats" element={loading(<PublicChatsPage />)} />
          <Route path="/social/chats/:id" element={loading(<PublicChatPage />)} />
          <Route path="/social/today" element={loading(<TodayPage />)} />
          <Route path="/social/live" element={loading(<LivePage />)} />
          <Route path="/social/rooms" element={loading(<AudioRoomsPage />)} />
          <Route path="/social/media" element={loading(<MediaPage />)} />
          <Route path="/social/events" element={loading(<EventsPage />)} />
          <Route path="/social/market" element={loading(<MarketPage />)} />
          <Route path="/social/music" element={loading(<MusicPage />)} />
          <Route path="/social/music/:list" element={loading(<MusicPage />)} />
          <Route path="/social/library" element={loading(<LibraryPage />)} />
          <Route path="/social/library/:section" element={loading(<LibraryPage />)} />
          <Route path="/social/from/:type/:value" element={loading(<SourcePage />)} />
          <Route path="/social/about" element={loading(<AboutPage />)} />
          <Route path="/social/about/:type/*" element={loading(<AboutPage />)} />
          <Route path="/social/letters" element={loading(<LettersPage />)} />
          <Route path="/social/help" element={loading(<HelpPage />)} />
          <Route path="/social/wrapped" element={loading(<WrappedPage />)} />
          <Route path="/social/insights" element={loading(<InsightsPage />)} />
          <Route path="/social/subscriptions" element={loading(<SubscriptionsPage />)} />
          <Route path="/social/notifications" element={loading(<NotificationsPage />)} />
        </Route>
        <Route path="*" element={<NotFound />} />
      </Routes>
    </StoriesProvider>
  ),
  more: loading(<MorePage />),
  meeting: loading(<MeetingHub />),
  settings: <StoriesProvider>{loading(<SettingsPage />)}</StoriesProvider>,
};
const SECTION_ORDER = Object.keys(SECTIONS) as Section[];

/** Pages outside the sections: opened fresh each time. */
const OTHER_PAGES = (
  <Routes>
    <Route path="/social/more" element={<Navigate to={MORE_PATH} replace />} />
    {/* Wallet connections live in WalletProvider; sheets and payment intents end when the page closes. */}
    <Route path="/wallet" element={loading(<WalletPage />)} />
    <Route path="/buzz-connect" element={loading(<BuzzConnectPage />)} />
    <Route path="/emojis" element={<Navigate to="/social/emojis" replace />} />
    <Route element={<StoriesProvider><Outlet /></StoriesProvider>}>
      <Route path="/:nip19" element={loading(<NIP19Page />, true)} />
    </Route>
    {/* The page itself is drawn by MeetingDock below, so a meeting outlives its page. */}
    <Route path="/meeting/:slug" element={null} />
    {/* Drawn by AudioRoomDock below, so a room plays on away from its page. */}
    <Route path="/rooms/:slug" element={null} />
    {/* Group invite links: /join/<group npub>#k=… */}
    <Route path="/join/:npub" element={loading(<JoinPage />)} />
    {/* Someone who lost their key asks a friend for help: /recover/<npub>#r=… */}
    <Route path="/recover/:npub" element={loading(<RecoverPage />)} />
    {/* A friend's invite: /invite/<npub> */}
    <Route path="/invite/:npub" element={loading(<InvitePage />)} />
    {/* Nostr links from other apps: clicked (nostr:, web+nostr:) or shared to the installed app. */}
    <Route path="/pay" element={loading(<PaymentLinkPage />)} />
    <Route path="/open" element={<OpenLinkPage />} />
    {/* ADD ALL CUSTOM ROUTES ABOVE THE CATCH-ALL "*" ROUTE */}
    <Route path="*" element={<NotFound />} />
  </Routes>
);

/** An address no one has opened yet, for drawing a section ahead of its first visit. */
function placeAt(pathname: string): Place {
  return { location: { pathname, search: "", hash: "", state: null, key: "default" }, navigationType: NavigationType.Pop };
}

/** How long after start the next likely section is drawn (hidden) and pages are fetched ahead. */
const AHEAD_DELAY = 1500;

function Sections() {
  const live = useContext(LocationContext);
  const { user } = useCurrentUser();
  const current = sectionOf(live.location.pathname);
  const [places, setPlaces] = useState<Partial<Record<Section, Place>>>({});
  const [shown, setShown] = useState(current);
  if (shown !== current) setShown(current);
  // A section shown again at the address it was left at keeps its place, so it only shows.
  // Arriving at a new address from another section is not a step inside this one: its panes
  // do not slide in.
  if (current && !samePlace(places[current], live)) {
    const arriving = shown !== current && shown !== undefined;
    setPlaces({ ...places, [current]: arriving ? { ...live, navigationType: NavigationType.Pop } : live });
  }

  useEffect(() => {
    if (current) rememberSection(current, live.location.pathname + live.location.search);
  }, [current, live]);

  // Once the first screen is up, draw Messages and Social ahead (hidden, at idle priority) and
  // fetch the other pages, so the first switch is as quick as the ones after it. Not for a
  // visitor on the landing page, which should stay light.
  const landing = !user && current === "messenger";
  useEffect(() => {
    if (landing) return;
    const timer = window.setTimeout(() => {
      setPlaces((opened) => ({
        social: placeAt("/social"),
        ...(user ? { messenger: placeAt("/") } : {}),
        ...opened,
      }));
      for (const page of AHEAD) void page().catch(() => undefined);
    }, AHEAD_DELAY);
    return () => window.clearTimeout(timer);
  }, [user, landing]);

  return (
    <>
      {SECTION_ORDER.map((section) => {
        const place = places[section];
        if (!place) return null;
        return (
          <Kept key={section} shown={section === current} place={place}>
            {SECTIONS[section]}
          </Kept>
        );
      })}
      {!current && OTHER_PAGES}
    </>
  );
}

type OnSectionCountsChange = (counts: ReturnType<typeof useSectionCounts>) => void;

/** Read counts inside the signed-in providers while keeping the dock in the lightweight shell. */
function SectionCounts({ onChange }: { onChange: OnSectionCountsChange }) {
  const { messenger, social } = useSectionCounts();
  useEffect(() => { onChange({ messenger, social }); }, [messenger, social, onChange]);
  return null;
}

export function AppRouter({ onSectionCountsChange }: { onSectionCountsChange?: OnSectionCountsChange }) {
  return (
    <>
      <ScrollToTop />
      <EdgeSwipeBack />
      {/* Buzz + DM providers live inside the router so they can navigate on tap. */}
      <BuzzProvider>
        <DMProvider>
          {/* Voice and video calls: one call screen for the whole app. */}
          <WalletProvider>
          <CallProvider>
          {/* Pictures and videos open full screen inside the app, from memory (blob:). */}
          <MediaViewerProvider>
            {/* Keeps open tabs and installed apps on the latest deployed version. */}
            <UpdateManager />
            {/* In the desktop app: its own new versions, downloaded and installed from here. */}
            <DesktopUpdate />
            <AndroidUpdate />
            <ScheduledPostsRunner />
            {/* Days in a row with a post, for those who keep count. */}
            <StreakRunner />
            {/* Chat messages set to send later, for the logged-in account. */}
            <ScheduledMessagesRunner />
            {/* Live locations shared from this device go on over every page. */}
            <LiveLocationRunner />
            <AwayRunner />
            {/* "Remind me" on messages and posts, when their time comes with the app open. */}
            <RemindersRunner />
            {/* Chat settings and muted, pinned, archived and starred chats, the same on every device. */}
            <SettingsSync />
            {/* Someone who joined with an invite says hello to whoever sent it. */}
            <InviteGreeting />
            {/* Liked songs and playlists too. */}
            <MusicSync />
            <IncomingZaps />
            {/* Nutzaps (ecash zaps) go into the account's ecash wallet. */}
            <NutzapReceiver />
            {/* Monthly subscriptions paid from the wallet when they come due. */}
            <SubscriptionsRunner />
            {/* Blocks set for a day or a week end on their own. */}
            <TempBlocksRunner />
            {/* Other Nostr apps logged in with this account: answered here (Settings, Connected apps). */}
            <RemoteSignerHost />
            {/* One search for every section, on Ctrl/⌘ K or its buttons. */}
            <GlobalSearch />
            {/* Answers on this device, where the browser has a language model (openAssistant). */}
            <AssistantHost />
            {/* Desktop keys: J and K through posts, N for a new post, ? for the list. */}
            <KeyboardShortcuts />
            {/* Sign-in from anywhere, such as a toast's Join (openSignIn). */}
            <SignInHost />
            <Sections />
            {onSectionCountsChange && <SectionCounts onChange={onSectionCountsChange} />}
            {/* A meeting under way: its page, or a small window over the others. */}
            <MeetingDock />
            {/* An audio room this device is in: its page, or a small player over the others. */}
            <AudioRoomDock />
            {/* A song or a podcast episode plays on over every page. */}
            <PlayerDock />
            {/* Live video sent from this device: a way back to it from other pages. */}
            <BroadcastDock />
            {/* A PIN (or face or fingerprint) before anything shows, when the app lock is on. */}
            <AppLockScreen />
          </MediaViewerProvider>
          </CallProvider>
          </WalletProvider>
        </DMProvider>
      </BuzzProvider>
    </>
  );
}
export default AppRouter;
