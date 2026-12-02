import { lazy, Suspense } from "react";
import { BrowserRouter, Route, Routes } from "react-router-dom";
import { ScrollToTop } from "./components/ScrollToTop";

import { BuzzProvider } from "./components/buzz/BuzzProvider";
import { CallProvider } from "./components/calls/CallProvider";
import { AppShell } from "./components/chat/AppShell";
import { DMProvider } from "./components/dm/DMProvider";
import { UpdateManager } from "./components/UpdateManager";
import ChatPage from "./pages/ChatPage";
import Index from "./pages/Index";
import JoinPage from "./pages/JoinPage";
import { NIP19Page } from "./pages/NIP19Page";
import NotFound from "./pages/NotFound";
import SettingsPage from "./pages/SettingsPage";
import WalletPage from "./pages/WalletPage";
import { WalletProvider } from "./components/wallet/WalletProvider";
import { MediaViewerProvider } from "./components/media/MediaViewer";
import NotificationsPage from "./pages/social/NotificationsPage";
import PeoplePage from "./pages/social/PeoplePage";
import SocialHome from "./pages/social/SocialHome";
import { ExplorePage } from "./pages/social/ExplorePage";
import { ReadsPage } from "./pages/social/ReadsPage";
import { WriteArticlePage } from "./pages/social/WriteArticlePage";
import { SocialLayout } from "./components/social/SocialLayout";
import { IncomingZaps } from "./components/social/IncomingZaps";
import { Skeleton } from "./components/ui/skeleton";
import { meetingsEnabled } from "./lib/meetings/enabled";

const MeetingHub = lazy(() => import("./pages/MeetingHub"));
const MeetingPage = lazy(() => import("./pages/MeetingPage"));

function MeetingLoading() {
  return <div role="status" aria-label="Loading meeting" className="mx-auto max-w-xl space-y-4 p-6">
    <Skeleton className="h-8 w-1/3" /><Skeleton className="h-40 w-full rounded-2xl" />
  </div>;
}

export function AppRouter() {
  return (
    <BrowserRouter>
      <ScrollToTop />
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
            <IncomingZaps />
            <Routes>
              {/* Messenger layout: chat list + active pane (landing page when logged out) */}
              <Route element={<AppShell />}>
                <Route path="/" element={<Index />} />
                <Route path="/chat/:id" element={<ChatPage />} />
              </Route>
              {/* Settings are shared by Messenger and Social, so they have their own page. */}
              <Route path="/settings" element={<SettingsPage />} />
              {/* Wallet: Lightning wallet (Nostr Wallet Connect, or the built-in one). */}
              <Route path="/wallet" element={<WalletPage />} />
              {/* Social timelines, discovery and long-form publishing share the same navigation. */}
              <Route element={<SocialLayout />}>
                <Route path="/social" element={<SocialHome />} />
                <Route path="/social/reads" element={<ReadsPage />} />
                <Route path="/social/reads/write" element={<WriteArticlePage />} />
                <Route path="/social/explore" element={<ExplorePage />} />
                <Route path="/social/people" element={<PeoplePage />} />
                <Route path="/social/notifications" element={<NotificationsPage />} />
              </Route>
              {meetingsEnabled && <>
                <Route path="/meeting" element={<Suspense fallback={<MeetingLoading />}><MeetingHub /></Suspense>} />
                <Route path="/meeting/:slug" element={<Suspense fallback={<MeetingLoading />}><MeetingPage /></Suspense>} />
              </>}
              {/* Group invite links: /join/<group npub>#k=… */}
              <Route path="/join/:npub" element={<JoinPage />} />
              {/* NIP-19 route for npub1, note1, naddr1, nevent1, nprofile1 */}
              <Route path="/:nip19" element={<NIP19Page />} />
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
