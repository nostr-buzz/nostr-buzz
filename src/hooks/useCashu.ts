import { useNostr } from '@nostrify/react';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { verifyEvent } from 'nostr-tools';
import { useCallback, useMemo, useSyncExternalStore } from 'react';

import { useAppContext } from '@/hooks/useAppContext';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useSocialRelays } from '@/hooks/useSocial';
import { NUTZAP_INFO, balances, parseNutzapInfo, sameMint, totalBalance } from '@/lib/cashu/nip60';
import { parseSent, sentSnapshot, subscribeSent } from '@/lib/cashu/sent';
import { uniqueRelays } from '@/lib/dm/relays';
import { queryRelays } from '@/lib/social/queryRelays';
import type { CashuContext, CashuState } from '@/lib/cashu/engine';

type Engine = typeof import('@/lib/cashu/engine');

/** The Cashu library is loaded only when the ecash wallet is used. */
const loadEngine = (): Promise<Engine> => import('@/lib/cashu/engine');

const CHANGED = 'nostr-buzz:cashu-changed';
const flagKey = (pubkey: string) => `nostr-buzz:cashu:${pubkey}`;

/** Whether this device has opened the account's ecash wallet (and so takes its nutzaps). */
export function hasCashuHere(pubkey: string | undefined): boolean {
  if (!pubkey) return false;
  try {
    return localStorage.getItem(flagKey(pubkey)) === '1';
  } catch {
    return false;
  }
}

function setCashuHere(pubkey: string, on: boolean): void {
  try {
    if (on === hasCashuHere(pubkey)) return;
    if (on) localStorage.setItem(flagKey(pubkey), '1');
    else localStorage.removeItem(flagKey(pubkey));
    window.dispatchEvent(new Event(CHANGED));
  } catch {
    // Storage blocked: nutzaps are then received while the wallet page is open.
  }
}

function subscribe(listener: () => void) {
  window.addEventListener(CHANGED, listener);
  window.addEventListener('storage', listener);
  return () => {
    window.removeEventListener(CHANGED, listener);
    window.removeEventListener('storage', listener);
  };
}

export function useHasCashuHere(): boolean {
  const { user } = useCurrentUser();
  return useSyncExternalStore(subscribe, () => hasCashuHere(user?.pubkey), () => false);
}

/** What the engine needs for this account: its signer and relays. */
export function useCashuContext(): CashuContext | undefined {
  const { nostr } = useNostr();
  const { user } = useCurrentUser();
  const { config } = useAppContext();
  const relays = useSocialRelays(true);
  return useMemo(() => {
    if (!user) return undefined;
    const list = config.relayMetadata.relays;
    const writeRelays = uniqueRelays(list.filter((relay) => relay.write).map((relay) => relay.url));
    const inbox = uniqueRelays(list.filter((relay) => relay.read).map((relay) => relay.url));
    return { pubkey: user.pubkey, signer: user.signer, nostr, relays, writeRelays, inbox: inbox.length ? inbox : writeRelays };
  }, [user, nostr, config.relayMetadata.relays, relays]);
}

export const cashuKey = (pubkey: string | undefined) => ['cashu', pubkey ?? ''] as const;

/**
 * The account's ecash wallet (NIP-60) as the relays have it. Read when `enabled`, so apps that
 * never open it never decrypt anything.
 */
export function useCashu(enabled = true) {
  const ctx = useCashuContext();
  const query = useQuery({
    queryKey: cashuKey(ctx?.pubkey),
    enabled: enabled && !!ctx,
    staleTime: 60_000,
    retry: 1,
    queryFn: async () => {
      if (!ctx) throw new Error('No account');
      const state = await (await loadEngine()).open(ctx);
      setCashuHere(ctx.pubkey, !!state.wallet);
      return state;
    },
  });
  const tokens = query.data?.tokens;
  const perMint = useMemo(() => balances(tokens ?? []), [tokens]);
  const balance = useMemo(() => totalBalance(tokens ?? []), [tokens]);
  return { ...query, perMint, balance };
}

/**
 * Ecash tokens this device handed out that nobody has claimed yet, newest first. They are checked
 * at their mints when shown (again after a few minutes, or when the list changes) and claimed ones
 * are dropped. `check.data.tokens` holds each token, opened, by entry id.
 */
export function useSentTokens(enabled = true) {
  const ctx = useCashuContext();
  const pubkey = ctx?.pubkey;
  const raw = useSyncExternalStore(subscribeSent, () => (pubkey ? sentSnapshot(pubkey) : ''), () => '');
  const entries = useMemo(() => parseSent(raw).sort((a, b) => b.at - a.at), [raw]);
  const check = useQuery({
    queryKey: ['cashu', 'sent', pubkey ?? '', entries.map((entry) => entry.id).join(',')],
    enabled: enabled && !!ctx && entries.length > 0,
    staleTime: 5 * 60_000,
    retry: false,
    placeholderData: keepPreviousData,
    queryFn: async () => {
      if (!ctx) throw new Error('No account');
      return (await loadEngine()).checkSent(ctx);
    },
  });
  return { entries, check };
}

/** Run an engine action and keep the wallet shown in step with what it saved. */
export function useCashuEngine() {
  const ctx = useCashuContext();
  const queryClient = useQueryClient();
  const run = useCallback(async <R,>(action: (engine: Engine, ctx: CashuContext) => Promise<R>): Promise<R> => {
    if (!ctx) throw new Error('You need to be logged in.');
    const result = await action(await loadEngine(), ctx);
    const state = stateOf(result);
    if (state) {
      queryClient.setQueryData(cashuKey(ctx.pubkey), state);
      setCashuHere(ctx.pubkey, !!state.wallet);
    }
    return result;
  }, [ctx, queryClient]);
  return { ctx, run };
}

/**
 * Whether `pubkey` takes nutzaps at a mint where this account holds ecash, and how much can be
 * sent there. Asked only when this device has an ecash wallet with sats in it.
 */
export function useNutzapTarget(pubkey: string | undefined) {
  const { nostr } = useNostr();
  const here = useHasCashuHere();
  const cashu = useCashu(here && !!pubkey);
  const relays = useSocialRelays();
  const info = useQuery({
    queryKey: ['cashu', 'nutzap-info', pubkey],
    enabled: !!pubkey && cashu.balance > 0,
    staleTime: 5 * 60_000,
    retry: false,
    queryFn: async ({ signal }) => {
      if (!pubkey) return null;
      const events = await queryRelays(nostr, relays, [{ kinds: [NUTZAP_INFO], authors: [pubkey], limit: 3 }], signal, { grace: 1200, max: 6000 });
      const latest = events.filter((event) => event.pubkey === pubkey && verifyEvent(event)).sort((a, b) => b.created_at - a.created_at)[0];
      return parseNutzapInfo(latest) ?? null;
    },
  });
  const target = info.data ?? undefined;
  const available = useMemo(() => {
    if (!target) return 0;
    return Math.max(0, ...[...cashu.perMint].filter(([mint]) => target.mints.some((other) => sameMint(other, mint))).map(([, sats]) => sats));
  }, [target, cashu.perMint]);
  return { info: available > 0 ? target : undefined, available };
}

function stateOf(result: unknown): CashuState | undefined {
  if (!result || typeof result !== 'object') return undefined;
  if ('tokens' in result && Array.isArray((result as CashuState).tokens)) return result as CashuState;
  const inner = (result as { state?: unknown }).state;
  return inner && typeof inner === 'object' && 'tokens' in inner ? inner as CashuState : undefined;
}
