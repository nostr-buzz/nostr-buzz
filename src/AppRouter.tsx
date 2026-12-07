import { lazy, Suspense } from "react";
import { BrowserRouter, Navigate, Outlet, Route, Routes } from "react-router-dom";
import { ScrollToTop } from "./components/ScrollToTop";
import { EdgeSwipeBack } from "./components/EdgeSwipeBack";

import { BuzzProvider } from "./components/buzz/BuzzProvider";
import { CallProvider } from "./components/calls/CallProvider";
import { AppShell } from "./components/chat/AppShell";
import { DMProvider } from "./components/dm/DMProvider";
import { UpdateManager } from "./components/UpdateManager";
import { ScheduledPostsRunner } from "./components/social/ScheduledPostsRunner";
import ChatPage from "./pages/ChatPage";
import Index from "./pages/Index";
import { NIP19Page } from "./pages/NIP19Page";
import NotFound from "./pages/NotFound";
import { WalletProvider } from "./components/wallet/WalletProvider";
import { MediaViewerProvider } from "./components/media/MediaViewer";
import NotificationsPage from "./pages/social/NotificationsPage";
import SocialHome from "./pages/social/SocialHome";
import { SocialLayout } from "./components/social/SocialLayout";
import { StoriesProvider } from "./components/social/StoriesProvider";
import { GlobalSearch } from "./components/GlobalSearch";
import { IncomingZaps } from "./components/social/IncomingZaps";
import { Skeleton } from "./components/ui/skeleton";

import { t } from '@/lib/i18n';
// Pages most visits never open are downloaded when first opened, so the first screen
// (chats, the feed) does not wait for them.
const EmojiPacksPage = lazy(() => import("./pages/EmojiPacksPage"));
const SettingsPage = lazy(() => import("./pages/SettingsPage"));
const WalletPage = lazy(() => import("./pages/WalletPage"));
const JoinPage = lazy(() => import("./pages/JoinPage"));
const PeoplePage = lazy(() => import("./pages/social/PeoplePage"));
const ExplorePage = lazy(() => import("./pages/social/ExplorePage").then(module => ({ default: module.ExplorePage })));
const ReadsPage = lazy(() => import("./pages/social/ReadsPage").then(module => ({ default: module.ReadsPage })));
const WriteArticlePage = lazy(() => import("./pages/social/WriteArticlePage").then(module => ({ default: module.WriteArticlePage })));
const BadgesPage = lazy(() => import("./pages/social/BadgesPage").then(module => ({ default: module.BadgesPage })));
const BookmarksPage = lazy(() => import("./pages/social/BookmarksPage").then(module => ({ default: module.BookmarksPage })));
const ListsPage = lazy(() => import("./pages/social/ListsPage").then(module => ({ default: module.ListsPage })));
const CommunitiesPage = lazy(() => import("./pages/social/CommunitiesPage").then(module => ({ default: module.CommunitiesPage })));
const MeetingHub = lazy(() => import("./pages/MeetingHub"));
const MeetingPage = lazy(() => import("./pages/MeetingPage"));

function PageLoading() {
  return <div role="status" aria-label={t('Loading')} className="mx-auto max-w-xl space-y-4 p-6">
    <Skeleton className="h-8 w-1/3" /><Skeleton className="h-40 w-full rounded-2xl" />
  </div>;
}

export function AppRouter() {
  return (
    <BrowserRouter>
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
            <ScheduledPostsRunner />
            <IncomingZaps />
            {/* One search for every section, on Ctrl/⌘ K or its buttons. */}
            <GlobalSearch />
            <Routes>
              <Route path="/emojis" element={<Navigate to="/social/emojis" replace />} />
              {/* Wallet: Lightning wallet (Nostr Wallet Connect, or the built-in one). */}
              <Route path="/wallet" element={<Suspense fallback={<PageLoading />}><WalletPage /></Suspense>} />
              <Route element={<StoriesProvider><Outlet /></StoriesProvider>}>
                <Route element={<AppShell />}>
                  <Route path="/" element={<Index />} />
                  <Route path="/chat/:id" element={<ChatPage />} />
                </Route>
                <Route path="/settings" element={<Suspense fallback={<PageLoading />}><SettingsPage /></Suspense>} />
                <Route element={<SocialLayout />}>
                  <Route path="/social" element={<SocialHome />} />
                  <Route path="/social/reads" element={<Suspense fallback={<PageLoading />}><ReadsPage /></Suspense>} />
                  <Route path="/social/reads/write" element={<Suspense fallback={<PageLoading />}><WriteArticlePage /></Suspense>} />
                  <Route path="/social/emojis" element={<Suspense fallback={<PageLoading />}><EmojiPacksPage /></Suspense>} />
                  <Route path="/social/explore" element={<Suspense fallback={<PageLoading />}><ExplorePage /></Suspense>} />
                  <Route path="/social/badges" element={<Suspense fallback={<PageLoading />}><BadgesPage /></Suspense>} />
                  <Route path="/social/people" element={<Suspense fallback={<PageLoading />}><PeoplePage /></Suspense>} />
                  <Route path="/social/bookmarks" element={<Suspense fallback={<PageLoading />}><BookmarksPage /></Suspense>} />
                  <Route path="/social/lists" element={<Suspense fallback={<PageLoading />}><ListsPage /></Suspense>} />
                  <Route path="/social/communities" element={<Suspense fallback={<PageLoading />}><CommunitiesPage /></Suspense>} />
                  <Route path="/social/notifications" element={<NotificationsPage />} />
                </Route>
                <Route path="/:nip19" element={<NIP19Page />} />
              </Route>
              <Route path="/meeting" element={<Suspense fallback={<PageLoading />}><MeetingHub /></Suspense>} />
              <Route path="/meeting/:slug" element={<Suspense fallback={<PageLoading />}><MeetingPage /></Suspense>} />
              {/* Group invite links: /join/<group npub>#k=… */}
              <Route path="/join/:npub" element={<Suspense fallback={<PageLoading />}><JoinPage /></Suspense>} />
              {/* ADD ALL CUSTOM ROUTES ABOVE THE CATCH-ALL "*" ROUTE */}
              <Route path="*" element={<NotFound />} />
            </Routes>
          </MediaViewerProvider>
          </CallProvider>
          </WalletProvider>
        </DMProvider>
      </BuzzProvider>
    </BrowserRouter>
  );
}
export default AppRouter;
