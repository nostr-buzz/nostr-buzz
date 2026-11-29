import { useNostr } from '@nostrify/react';
import type { NUser } from '@nostrify/react/login';
import { useQueryClient } from '@tanstack/react-query';
import { type ReactNode, useCallback, useMemo, useRef, useState } from 'react';

import { WalletContext, type WalletContextValue, type WalletKind } from '@/contexts/WalletContext';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { NwcWallet, parseNwcUri } from '@/lib/wallet/nwc';
import { forgetWallet, readStoredWallet, saveWallet, unlockWallet } from '@/lib/wallet/storage';
import type { WalletBackend } from '@/lib/wallet/types';

/** One wallet per account; switching accounts starts fresh. */
export function WalletProvider({ children }: { children: ReactNode }) {
  const { user } = useCurrentUser();
  return (
    <WalletEngine key={user?.pubkey ?? 'anonymous'} user={user}>
      {children}
    </WalletEngine>
  );
}

function WalletEngine({ user, children }: { user: NUser | undefined; children: ReactNode }) {
  const { nostr } = useNostr();
  const queryClient = useQueryClient();
  const [configured, setConfigured] = useState<WalletKind | null>(() => (user ? (readStoredWallet(user.pubkey)?.kind ?? null) : null));
  const [backend, setBackend] = useState<WalletBackend | null>(null);
  const [status, setStatus] = useState<WalletContextValue['status']>('idle');
  const [error, setError] = useState<string>();
  const connecting = useRef<Promise<WalletBackend> | null>(null);
  const current = useRef<WalletBackend | null>(null);

  const open = useCallback(
    async (kind: WalletKind, secret: string): Promise<WalletBackend> => {
      if (kind === 'nwc') return new NwcWallet(nostr, parseNwcUri(secret));
      // The built-in wallet loads its engine only when it is used.
      const { SparkWallet } = await import('@/lib/wallet/spark');
      return SparkWallet.connect(secret);
    },
    [nostr],
  );

  const connect = useCallback((): Promise<WalletBackend> => {
    if (current.current) return Promise.resolve(current.current);
    if (connecting.current) return connecting.current;
    if (!user) return Promise.reject(new Error('You need to be logged in.'));
    const stored = readStoredWallet(user.pubkey);
    if (!stored) return Promise.reject(new Error('No wallet yet.'));
    setStatus('connecting');
    setError(undefined);
    connecting.current = (async () => {
      try {
        const wallet = await open(stored.kind, await unlockWallet(user, stored));
        current.current = wallet;
        setBackend(wallet);
        setStatus('ready');
        return wallet;
      } catch (reason) {
        setStatus('error');
        setError(reason instanceof Error ? reason.message : 'Could not open the wallet.');
        throw reason;
      } finally {
        connecting.current = null;
      }
    })();
    return connecting.current;
  }, [user, open]);

  const connectNwc = useCallback(
    async (uri: string) => {
      if (!user) throw new Error('You need to be logged in.');
      const wallet = new NwcWallet(nostr, parseNwcUri(uri));
      // Make sure it works before saving it.
      await wallet.getBalance();
      await saveWallet(user, 'nwc', uri.trim());
      await current.current?.close();
      current.current = wallet;
      setBackend(wallet);
      setConfigured('nwc');
      setStatus('ready');
      setError(undefined);
      void queryClient.invalidateQueries({ queryKey: ['wallet'] });
    },
    [user, nostr, queryClient],
  );

  const disconnect = useCallback(async () => {
    if (!user) return;
    await current.current?.close();
    current.current = null;
    forgetWallet(user.pubkey);
    setBackend(null);
    setConfigured(null);
    setStatus('idle');
    setError(undefined);
    queryClient.removeQueries({ queryKey: ['wallet'] });
  }, [user, queryClient]);

  const value = useMemo<WalletContextValue>(
    () => ({ configured, backend, status, error, connect, connectNwc, disconnect }),
    [configured, backend, status, error, connect, connectNwc, disconnect],
  );

  return <WalletContext.Provider value={value}>{children}</WalletContext.Provider>;
}
