import { useNostr } from '@nostrify/react';
import type { NUser } from '@nostrify/react/login';
import { useQueryClient } from '@tanstack/react-query';
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { WalletContext, type WalletContextValue, type WalletKind } from '@/contexts/WalletContext';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useToast } from '@/hooks/useToast';
import { NwcWallet, parseNwcUri } from '@/lib/wallet/nwc';
import { nip05ServiceAvailable } from '@/lib/nip05';
import { nostrBuzzAddresses } from '@/lib/wallet/addresses';
import { deleteLegacyWalletData } from '@/lib/wallet/sparkConfig';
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

/** Lowercase words separated by single spaces. */
function cleanPhrase(value: string): string {
  return value.trim().toLowerCase().split(/\s+/).join(' ');
}

function WalletEngine({ user, children }: { user: NUser | undefined; children: ReactNode }) {
  const { nostr } = useNostr();
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [configured, setConfigured] = useState<WalletKind | null>(() => (user ? (readStoredWallet(user.pubkey)?.kind ?? null) : null));
  const [backend, setBackend] = useState<WalletBackend | null>(null);
  const [status, setStatus] = useState<WalletContextValue['status']>('idle');
  const [error, setError] = useState<string>();
  const connecting = useRef<Promise<WalletBackend> | null>(null);
  const current = useRef<WalletBackend | null>(null);
  const unmounted = useRef(false);

  const openSpark = useCallback(async (mnemonic: string): Promise<WalletBackend> => {
    if (!user) throw new Error('You need to be logged in.');
    // The built-in wallet loads its engine only when it is used.
    const { SparkWallet } = await import('@/lib/wallet/spark');
    const wallet = await SparkWallet.connect(mnemonic);
    // The engine used before kept a cache on the device; it is no longer needed.
    void deleteLegacyWalletData(user.pubkey);
    if (nip05ServiceAvailable()) {
      // name@nostr.buzz pays this wallet; keep the wallet's copy of the address up to date.
      const service = nostrBuzzAddresses(user.signer, user.pubkey, () => wallet.identityPubkey());
      const remember = (address: string | undefined) => {
        wallet.lightningAddress = address;
        return address;
      };
      wallet.addresses = {
        ...service,
        get: () => service.get().then(remember),
        register: (username) => service.register(username).then((address) => remember(address) ?? address),
        remove: () => service.remove().then(() => void remember(undefined)),
      };
      void wallet.addresses.get().catch(() => undefined);
    }
    return wallet;
  }, [user]);

  const open = useCallback(
    (kind: WalletKind, secret: string): Promise<WalletBackend> =>
      kind === 'nwc' ? Promise.resolve(new NwcWallet(nostr, parseNwcUri(secret))) : openSpark(secret),
    [nostr, openSpark],
  );

  /** Make `wallet` the active one, closing the one before it. */
  const activate = useCallback(
    async (wallet: WalletBackend, kind: WalletKind) => {
      if (current.current && current.current !== wallet) await current.current.close();
      current.current = wallet;
      setBackend(wallet);
      setConfigured(kind);
      setStatus('ready');
      setError(undefined);
      void queryClient.invalidateQueries({ queryKey: ['wallet'] });
    },
    [queryClient],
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
        if (unmounted.current) {
          // The account changed while it was opening.
          await wallet.close();
          throw new Error('The account changed.');
        }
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
      await activate(wallet, 'nwc');
    },
    [user, nostr, activate],
  );

  const createSpark = useCallback(
    async (mnemonic: string) => {
      if (!user) throw new Error('You need to be logged in.');
      const phrase = cleanPhrase(mnemonic);
      const { validateWords } = await import('nostr-tools/nip06');
      if (!validateWords(phrase)) throw new Error("These words aren't a valid recovery phrase. Check each word and the order.");
      const wallet = await openSpark(phrase);
      try {
        await saveWallet(user, 'spark', phrase);
      } catch (reason) {
        await wallet.close();
        throw reason;
      }
      await activate(wallet, 'spark');
    },
    [user, openSpark, activate],
  );

  const recoveryPhrase = useCallback(async () => {
    if (!user) throw new Error('You need to be logged in.');
    const stored = readStoredWallet(user.pubkey);
    if (stored?.kind !== 'spark') throw new Error('This wallet has no recovery phrase here.');
    return unlockWallet(user, stored);
  }, [user]);

  const disconnect = useCallback(async () => {
    if (!user) return;
    const wasSpark = readStoredWallet(user.pubkey)?.kind === 'spark' || current.current?.kind === 'spark';
    await current.current?.close();
    current.current = null;
    forgetWallet(user.pubkey);
    if (wasSpark) await deleteLegacyWalletData(user.pubkey);
    setBackend(null);
    setConfigured(null);
    setStatus('idle');
    setError(undefined);
    queryClient.removeQueries({ queryKey: ['wallet'] });
  }, [user, queryClient]);

  // Wallets that push updates (the built-in one) refresh the page and announce payments.
  useEffect(() => {
    if (!backend?.subscribe) return;
    return backend.subscribe((event) => {
      void queryClient.invalidateQueries({ queryKey: ['wallet', 'balance'] });
      void queryClient.invalidateQueries({ queryKey: ['wallet', 'txs'] });
      if (event.type === 'received' && event.sats > 0) toast({ title: `Received ${event.sats.toLocaleString()} sats ⚡` });
    });
  }, [backend, queryClient, toast]);

  // Close the wallet when the account changes or the app unmounts, and forget its cached
  // balance, history and address so the next account never sees them.
  useEffect(() => {
    unmounted.current = false;
    return () => {
      unmounted.current = true;
      void current.current?.close();
      current.current = null;
      queryClient.removeQueries({ queryKey: ['wallet'] });
    };
  }, [queryClient]);

  const value = useMemo<WalletContextValue>(
    () => ({
      configured,
      backend,
      status,
      error,
      connect,
      connectNwc,
      createSpark,
      recoveryPhrase,
      disconnect,
    }),
    [configured, backend, status, error, connect, connectNwc, createSpark, recoveryPhrase, disconnect],
  );

  return <WalletContext.Provider value={value}>{children}</WalletContext.Provider>;
}
