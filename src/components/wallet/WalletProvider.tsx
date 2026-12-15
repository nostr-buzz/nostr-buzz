import { useNostr } from '@nostrify/react';
import type { NUser } from '@nostrify/react/login';
import { useQueryClient } from '@tanstack/react-query';
import { hex } from '@scure/base';
import { getPublicKey } from 'nostr-tools';
import { type ReactNode, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';

import { SparkConnectionsProvider } from '@/components/wallet/SparkConnectionsProvider';
import { WalletContext, type WalletContextValue, type WalletKind } from '@/contexts/WalletContext';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useToast } from '@/hooks/useToast';
import { NwcWallet, parseNwcUri } from '@/lib/wallet/nwc';
import { bindPaymentNotes } from '@/lib/wallet/paymentNotes';
import { lookupReceivedMessages, saveSharedOutgoingMessage } from '@/lib/wallet/receivedMessages';
import { nip05ServiceAvailable } from '@/lib/nip05';
import { nostrBuzzAddresses } from '@/lib/wallet/addresses';
import { deleteLegacyWalletData } from '@/lib/wallet/sparkConfig';
import { grantPrefix, revokeGrant, sparkConnectionIdentity, supportsSparkConnections, type SparkConnectionIdentity } from '@/lib/wallet/sparkConnections';
import { forgetWallet, readStoredWallet, saveWallet, unlockWallet } from '@/lib/wallet/storage';
import type { WalletBackend } from '@/lib/wallet/types';

import { t, tf } from '@/lib/i18n';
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
  const [sparkInstance, setSparkInstance] = useState<string>();
  const [status, setStatus] = useState<WalletContextValue['status']>('idle');
  const [error, setError] = useState<string>();
  const [incomingScan, setIncomingScan] = useState<WalletContextValue['incomingScan']>();
  const connecting = useRef<Promise<WalletBackend> | null>(null);
  const current = useRef<WalletBackend | null>(null);
  const unmounted = useRef(false);
  const [identities] = useState(() => new WeakMap<WalletBackend, SparkConnectionIdentity>());

  const openSpark = useCallback(async (mnemonic: string, instance: string): Promise<WalletBackend> => {
    if (!user) throw new Error(t('You need to be logged in.'));
    // The built-in wallet loads its engine only when it is used.
    const { SparkWallet } = await import('@/lib/wallet/spark');
    const wallet = await SparkWallet.connect(mnemonic);
    const sparkIdentity = await wallet.identityPubkey();
    bindPaymentNotes(wallet, user.pubkey, sparkIdentity);
    if (supportsSparkConnections()) {
      identities.set(wallet, await sparkConnectionIdentity(user.pubkey, instance, mnemonic));
    }
    // The engine used before kept a cache on the device; it is no longer needed.
    void deleteLegacyWalletData(user.pubkey);
    if (nip05ServiceAvailable()) {
      const backend: WalletBackend = wallet;
      backend.historyMessages = (rows, signal) => lookupReceivedMessages(user.signer, user.pubkey, sparkIdentity, rows, signal);
      backend.saveSharedOutgoingMessage = note => saveSharedOutgoingMessage(user.signer, user.pubkey, sparkIdentity, note);
      // name@nostr.buzz pays this wallet; keep the wallet's copy of the address up to date.
      const service = nostrBuzzAddresses(user.signer, user.pubkey, () => wallet.identityPubkey(), text => wallet.signWithIdentity(text));
      let addressRevision = 0;
      const remember = <T extends string | undefined,>(address: T): T => {
        addressRevision++;
        wallet.lightningAddress = address;
        return address;
      };
      wallet.addresses = {
        ...service,
        get: async () => {
          const revision = addressRevision;
          const address = await service.get();
          if (revision === addressRevision) wallet.lightningAddress = address;
          return wallet.lightningAddress;
        },
        register: (username) => service.register(username).then(remember),
        rename: (previous, username) => service.rename(previous, username).then(remember),
        remove: () => service.remove().then(() => void remember(undefined)),
      };
      void wallet.addresses.get().catch(() => undefined);
    }
    return wallet;
  }, [user, identities]);

  const openNwc = useCallback((uri: string) => {
    if (!user) throw new Error(t('You need to be logged in.'));
    const connection = parseNwcUri(uri);
    const wallet = new NwcWallet(nostr, connection);
    // A custodial service can reuse its public key across multiple accounts.
    const client = getPublicKey(hex.decode(connection.secret));
    bindPaymentNotes(wallet, user.pubkey, connection.walletPubkey + '/' + client);
    return wallet;
  }, [nostr, user]);

  const open = useCallback(
    (kind: WalletKind, secret: string, instance: string): Promise<WalletBackend> =>
      kind === 'nwc' ? Promise.resolve(openNwc(secret)) : openSpark(secret, instance),
    [openNwc, openSpark],
  );

  /** Make `wallet` the active one, closing the one before it. */
  const activate = useCallback(
    async (wallet: WalletBackend, kind: WalletKind, instance?: string) => {
      if (current.current && current.current !== wallet) await current.current.close();
      current.current = wallet;
      setBackend(wallet);
      setSparkInstance(instance);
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
    if (!user) return Promise.reject(new Error(t('You need to be logged in.')));
    const stored = readStoredWallet(user.pubkey);
    if (!stored) return Promise.reject(new Error(t('No wallet yet.')));
    setStatus('connecting');
    setError(undefined);
    connecting.current = (async () => {
      try {
        const wallet = await open(stored.kind, await unlockWallet(user, stored), stored.instance);
        if (unmounted.current || readStoredWallet(user.pubkey)?.instance !== stored.instance) {
          await wallet.close();
          throw new Error(t('The wallet changed while opening.'));
        }
        current.current = wallet;
        setBackend(wallet);
        setSparkInstance(stored.kind === 'spark' ? stored.instance : undefined);
        setStatus('ready');
        return wallet;
      } catch (reason) {
        setStatus('error');
        setError(reason instanceof Error ? reason.message : t('Could not open the wallet.'));
        throw reason;
      } finally {
        connecting.current = null;
      }
    })();
    return connecting.current;
  }, [user, open]);

  const connectNwc = useCallback(
    async (uri: string, signal: AbortSignal) => {
      if (!user) throw new Error(t('You need to be logged in.'));
      if (current.current || readStoredWallet(user.pubkey)) throw new Error(t('Disconnect the current wallet before pairing another.'));
      const wallet = openNwc(uri);
      const instance = crypto.randomUUID();
      const cancel = () => void wallet.close();
      signal.throwIfAborted();
      signal.addEventListener('abort', cancel, { once: true });
      try {
        try {
          await wallet.getBalance();
        } finally {
          signal.removeEventListener('abort', cancel);
        }
        signal.throwIfAborted();
        await saveWallet(user, 'nwc', uri.trim(), instance, () => !unmounted.current && !signal.aborted);
        if (unmounted.current || readStoredWallet(user.pubkey)?.instance !== instance) throw new Error(t('The wallet changed while opening.'));
      } catch (reason) {
        await wallet.close();
        throw reason;
      }
      await activate(wallet, 'nwc');
    },
    [user, openNwc, activate],
  );

  const createSpark = useCallback(
    async (mnemonic: string) => {
      if (!user) throw new Error(t('You need to be logged in.'));
      if (current.current || readStoredWallet(user.pubkey)) throw new Error(t('A wallet is already saved for this account. Reload the wallet page to manage it.'));
      const phrase = cleanPhrase(mnemonic);
      const { validateWords } = await import('nostr-tools/nip06');
      if (!validateWords(phrase)) throw new Error(t("These words aren't a valid recovery phrase. Check each word and the order."));
      const instance = crypto.randomUUID();
      const wallet = await openSpark(phrase, instance);
      try {
        await saveWallet(user, 'spark', phrase, instance, () => !unmounted.current);
        if (unmounted.current || readStoredWallet(user.pubkey)?.instance !== instance) throw new Error(t('The wallet changed while opening.'));
      } catch (reason) {
        await wallet.close();
        throw reason;
      }
      await activate(wallet, 'spark', instance);
      return wallet;
    },
    [user, openSpark, activate],
  );

  const recoveryPhrase = useCallback(async () => {
    if (!user) throw new Error(t('You need to be logged in.'));
    const stored = readStoredWallet(user.pubkey);
    if (stored?.kind !== 'spark') throw new Error(t('This wallet has no recovery phrase here.'));
    return unlockWallet(user, stored);
  }, [user]);

  const disconnect = useCallback(async () => {
    if (!user) return;
    const stored = readStoredWallet(user.pubkey);
    const wasSpark = stored?.kind === 'spark' || current.current?.kind === 'spark';
    forgetWallet(user.pubkey);
    if (stored?.kind === 'spark') {
      const prefix = grantPrefix(user.pubkey, stored.instance);
      for (const key of Object.keys(localStorage)) {
        if (key.startsWith(prefix)) revokeGrant(user.pubkey, stored.instance, key.slice(prefix.length));
      }
    }
    await current.current?.close();
    current.current = null;
    if (wasSpark) await deleteLegacyWalletData(user.pubkey);
    setBackend(null);
    setSparkInstance(undefined);
    setConfigured(null);
    setStatus('idle');
    setError(undefined);
    queryClient.removeQueries({ queryKey: ['wallet'] });
  }, [user, queryClient]);

  // Resume previously paired apps after a reload, including on chat and social routes.
  useEffect(() => {
    const stored = user && readStoredWallet(user.pubkey);
    if (!user || stored?.kind !== 'spark' || !supportsSparkConnections()) return;
    const prefix = grantPrefix(user.pubkey, stored.instance);
    if (!Object.keys(localStorage).some(key => key.startsWith(prefix))) return;
    const timer = window.setTimeout(() => void connect().catch(() => undefined), 0);
    return () => window.clearTimeout(timer);
  }, [user, connect]);

  // Wallets that push updates (the built-in one) refresh the page and announce payments.
  useEffect(() => {
    if (!backend?.subscribe) return;
    return backend.subscribe((event) => {
      void queryClient.invalidateQueries({ queryKey: ['wallet', 'balance'] });
      void queryClient.invalidateQueries({ queryKey: ['wallet', 'txs'] });
      if (event.type === 'received' && event.sats > 0) toast({ title: tf('Received {sats} sats ⚡', { sats: event.sats.toLocaleString() }) });
    });
  }, [backend, queryClient, toast]);

  // Close the wallet when the account changes or the app unmounts, and forget its cached
  // balance, history and address so the next account never sees them.
  useLayoutEffect(() => {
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
      incomingScan,
      setIncomingScan,
      backend,
      sparkInstance,
      status,
      error,
      connect,
      connectNwc,
      createSpark,
      recoveryPhrase,
      disconnect,
    }),
    [configured, incomingScan, backend, sparkInstance, status, error, connect, connectNwc, createSpark, recoveryPhrase, disconnect],
  );

  return (
    <WalletContext.Provider value={value}>
      <SparkConnectionsProvider wallet={backend} identity={backend ? identities.get(backend) : undefined}>
        {children}
      </SparkConnectionsProvider>
    </WalletContext.Provider>
  );
}
