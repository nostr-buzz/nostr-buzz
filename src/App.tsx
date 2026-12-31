// NOTE: This file should normally not be modified unless you are adding a new provider.
// To add new routes, edit the AppRouter.tsx file.

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createHead, UnheadProvider } from '@unhead/react/client';
import { InferSeoMetaPlugin } from 'unhead/plugins';
import { Suspense, useEffect } from 'react';
import { trackDialogViewport } from '@/lib/visualViewport';
import NostrProvider from '@/components/NostrProvider';
import { OutsideLinks } from '@/components/OutsideLinks';
import { ContactNotes } from '@/components/ContactNotes';
import { NostrSync } from '@/components/NostrSync';
import { ThemeBackdrop } from '@/components/ThemeBackdrop';
import { Toaster } from "@/components/ui/toaster";
import { NoticeStackProvider } from "@/components/NoticeStack";
import { TooltipProvider } from "@/components/ui/tooltip";
import { Direction } from "radix-ui";
import { direction } from '@/lib/i18n';
import { NostrLoginProvider } from '@nostrify/react/login';
import { AppProvider } from '@/components/AppProvider';
import { AppConfig } from '@/contexts/AppContext';
import { APP_RELAYS } from '@/lib/appRelays';
import { AppEntry } from './AppEntry';
import { KeyVaultLockScreen } from '@/components/AppLock';
import { keyVault, LOGIN_KEY } from '@/lib/keyVault';

const head = createHead({
  plugins: [
    InferSeoMetaPlugin(),
  ],
});

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      refetchOnWindowFocus: false,
      staleTime: 60000, // 1 minute
      gcTime: Infinity,
    },
  },
});

const defaultConfig: AppConfig = {
  theme: "system",
  relayMetadata: APP_RELAYS,
  blossomServerMetadata: {
    servers: [
      'https://blossom.ditto.pub/',
      'https://blossom.dreamith.to/',
      'https://blossom.primal.net/',
    ],
    updatedAt: 0,
  },
  useAppBlossomServers: true,
};

export function App() {
  useEffect(trackDialogViewport, []);
  return (
    <Direction.Provider dir={direction()}>
    <UnheadProvider head={head}>
      <AppProvider storageKey="nostr:app-config" defaultConfig={defaultConfig}>
        <QueryClientProvider client={queryClient}>
          {/* Saved logins are encrypted while the app lock is on: the lock screen waits in front until they open. */}
          <NostrLoginProvider storageKey={LOGIN_KEY} storage={keyVault.storage} fallback={<KeyVaultLockScreen />}>
            <NostrProvider>
              <NostrSync />
              <ContactNotes />
              <ThemeBackdrop />
              <TooltipProvider>
                <NoticeStackProvider>
                  <Toaster />
                  <OutsideLinks />
                  <Suspense>
                    <AppEntry />
                  </Suspense>
                </NoticeStackProvider>
              </TooltipProvider>
            </NostrProvider>
          </NostrLoginProvider>
        </QueryClientProvider>
      </AppProvider>
    </UnheadProvider>
    </Direction.Provider>
  );
}

export default App;
