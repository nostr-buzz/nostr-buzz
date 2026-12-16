import { useCallback, useState } from 'react';

// The sign-in dialog loads when needed, so the landing page's first download stays small.
export const loadAuthDialog = () => import('@/components/auth/AuthDialog');

/** Starts downloading the sign-in dialog, so it is ready by the time someone taps Join. */
export const fetchAuthDialog = () => void loadAuthDialog().catch(() => undefined);

/** Minimal shape of the NIP-07 provider injected at `window.nostr`. */
interface Nip07Provider {
  getPublicKey(): Promise<string>;
}

function getNip07Provider(): Nip07Provider | undefined {
  if (typeof window === 'undefined' || !('nostr' in window)) return undefined;
  const provider = (window as { nostr?: unknown }).nostr;
  if (
    provider &&
    typeof (provider as Nip07Provider).getPublicKey === 'function'
  ) {
    return provider as Nip07Provider;
  }
  return undefined;
}

/** What `JoinDialogs` shows. */
export interface JoinDialogsState {
  /** The extension's account, offered for a one-tap login. */
  quickLoginPubkey: string | null;
  authOpen: boolean;
  /** The full dialog stays mounted once opened, so it can animate closed. */
  authUsed: boolean;
  closeQuickLogin: () => void;
  /** From the one-tap login to the full dialog. */
  otherLogin: () => void;
  closeAuth: () => void;
}

/**
 * The dialogs behind Join. `join` offers a one-tap login when a Nostr extension is installed and
 * the full sign-in dialog otherwise; `openAuth` goes straight to the full dialog. Render
 * `<JoinDialogs state={dialogs} />` for either to show.
 */
export function useJoinDialogs(): { join: () => Promise<void>; openAuth: () => void; dialogs: JoinDialogsState } {
  const [authOpen, setAuthOpen] = useState(false);
  const [quickLoginPubkey, setQuickLoginPubkey] = useState<string | null>(null);
  const [authUsed, setAuthUsed] = useState(false);
  if (authOpen && !authUsed) setAuthUsed(true);

  const openAuth = useCallback(() => setAuthOpen(true), []);

  const join = useCallback(async () => {
    const provider = getNip07Provider();
    if (provider) {
      try {
        const pubkey = await provider.getPublicKey();
        if (pubkey) {
          setQuickLoginPubkey(pubkey);
          return;
        }
      } catch {
        // Extension declined or errored: fall through to the full dialog.
      }
    }
    setAuthOpen(true);
  }, []);

  return {
    join,
    openAuth,
    dialogs: {
      quickLoginPubkey,
      authOpen,
      authUsed,
      closeQuickLogin: () => setQuickLoginPubkey(null),
      otherLogin: () => {
        setQuickLoginPubkey(null);
        setAuthOpen(true);
      },
      closeAuth: () => setAuthOpen(false),
    },
  };
}
