import type { NostrEvent, NostrFilter } from '@nostrify/nostrify';
import { useNostr } from '@nostrify/react';
import { queryOptions, useMutation, useQueries, useQuery, useQueryClient, type UseQueryResult } from '@tanstack/react-query';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';

import { useAppContext } from '@/hooks/useAppContext';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { dmRelayInfoQueryOptions, useDiscoveryRelays, useDMRelayInfo } from '@/hooks/useDMRelays';
import { acceptSocialEvent, useLiveSocialEvents } from '@/hooks/useLiveSocialEvents';
import { getEffectiveBlossomServers } from '@/lib/appBlossom';
import { createLimiter, nowSeconds } from '@/lib/dm/nip17';
import { DEFAULT_INBOX_RELAYS, uniqueRelays } from '@/lib/dm/relays';
import type { Rumor } from '@/lib/dm/types';
import { t } from '@/lib/i18n';
import { latestCoordinates, STORY_LIFETIME, type StorySlide } from '@/lib/social/stories';
import {
  CLOSE_FRIENDS_D, closeFriendsList, collectStoryInbox, downloadPrivateStoryMedia, isOwnCloseFriendsList,
  openStoryWrap, readCloseFriendsList, StoryOutbox, supportsStoryPrivacy, uploadPrivateStoryFile,
} from '@/lib/social/storyPrivacy';

const outbox = new StoryOutbox();
const limitDecrypt = createLimiter(3);
const emptyFriends: string[] = [];
type FriendList = { friends: string[]; event?: NostrEvent };

/** Recheck after signer approvals and relay discovery, which may outlive the active login. */
function useStoryAccount() {
  const { user } = useCurrentUser();
  const current = useRef<{ user: typeof user; signal: AbortSignal }>(undefined);
  useLayoutEffect(() => {
    const controller = new AbortController();
    current.current = { user, signal: controller.signal };
    return () => {
      controller.abort(new Error(t('The active account changed.')));
      current.current = undefined;
    };
  }, [user]);
  const requireAccount = useCallback(() => {
    if (!user || current.current?.user !== user) throw new Error(t('The active account changed.'));
    if (!supportsStoryPrivacy(user.signer)) throw new Error(t('Your signer does not support private stories.'));
    return { pubkey: user.pubkey, signer: user.signer, signal: current.current.signal };
  }, [user]);
  return { user, requireAccount };
}

export function useCloseFriends(enabled = true) {
  const { nostr } = useNostr();
  const { user, requireAccount } = useStoryAccount();
  const { config } = useAppContext();
  const client = useQueryClient();
  const owner = user?.pubkey;
  const supported = supportsStoryPrivacy(user?.signer);
  const configured = config.relayMetadata.relays;
  const write = uniqueRelays(configured.filter(r => r.write).map(r => r.url));
  const read = uniqueRelays([...write, ...configured.filter(r => r.read).map(r => r.url)]);
  const key = ['nostr', 'story-close-friends', owner] as const;
  const options = queryOptions({
    queryKey: key, enabled: enabled && supported, networkMode: 'always', retry: false, staleTime: 30_000, gcTime: 5 * 60_000,
    queryFn: async ({ signal }): Promise<FriendList> => {
      const account = requireAccount();
      const filter: NostrFilter = { kinds: [30000], authors: [account.pubkey], '#d': [CLOSE_FRIENDS_D], limit: 1 };
      const lifetime = AbortSignal.any([signal, account.signal]);
      const deadline = AbortSignal.any([lifetime, AbortSignal.timeout(6000)]);
      // NPool.query returns [] on a timeout. Only an actual EOSE confirms an empty list.
      const results = await Promise.allSettled(read.map(async relay => {
        for await (const msg of nostr.relay(relay).req([filter], { signal: deadline })) {
          if (msg[0] === 'EVENT' && isOwnCloseFriendsList(msg[2], account.pubkey)) return msg[2];
          if (msg[0] === 'EOSE') return undefined;
        }
        throw new Error(t('Could not load your list. Choose recipients for this story only.'));
      }));
      lifetime.throwIfAborted();
      const answers = results.filter(result => result.status === 'fulfilled');
      const previous = client.getQueryData<FriendList>(key);
      const events = answers.flatMap(result => result.value ? [result.value] : []);
      if (previous?.event) events.push(previous.event);
      const [event] = latestCoordinates(events, 30000);
      if (!answers.length || (!event && answers.length < read.length)) throw new Error(t('Could not load your list. Choose recipients for this story only.'));
      if (!event) return { friends: emptyFriends };
      if (previous?.event?.id === event.id) return previous;
      const friends = await readCloseFriendsList(account, event, lifetime);
      lifetime.throwIfAborted();
      return { friends, event };
    },
  });
  // Detach the last reader to abort an unfinished read. A confirmed list stays cached per account.
  const query = useQuery({ ...options, queryKey: ['nostr', 'story-close-friends', enabled && supported ? owner : undefined] });
  const save = useMutation({
    mutationKey: ['save-story-close-friends', owner], scope: { id: 'story-close-friends:' + owner }, networkMode: 'always', retry: false,
    mutationFn: async (pubkeys: string[]) => {
      const account = requireAccount();
      if (!write.length) throw new Error(t('Enable a secure write relay in Settings before publishing.'));
      const latest = await client.fetchQuery({ ...options, staleTime: 0 });
      const event = await closeFriendsList(requireAccount(), pubkeys, Math.max(nowSeconds(), (latest.event?.created_at ?? 0) + 1));
      requireAccount();
      await nostr.event(event, { relays: write, signal: AbortSignal.any([account.signal, AbortSignal.timeout(10_000)]) });
      await client.cancelQueries({ queryKey: key, exact: true });
      client.setQueryData<FriendList>(key, { friends: [...new Set(pubkeys)].filter(p => p !== account.pubkey), event });
    },
  });
  const { mutateAsync } = save;
  const saveFriends = useCallback(async (pubkeys: string[]) => {
    requireAccount();
    await mutateAsync([...pubkeys]);
  }, [mutateAsync, requireAccount]);
  return { friends: enabled && supported ? query.data?.friends ?? emptyFriends : emptyFriends, saveFriends,
    supported, isLoading: enabled && supported && query.isPending, error: enabled && supported ? query.error : null };
}

export function useDeliverStoryRumor() {
  const { nostr } = useNostr();
  const { requireAccount } = useStoryAccount();
  const discovery = useDiscoveryRelays();
  const { config } = useAppContext();
  const client = useQueryClient();
  return useCallback(async (rumor: Rumor, recipients: string[], expiresAt: number) => {
    const account = requireAccount();
    await outbox.deliver(account, rumor, recipients, expiresAt, async (wrap, recipient) => {
      account.signal.throwIfAborted();
      const info = await client.fetchQuery(dmRelayInfoQueryOptions(nostr, recipient, discovery)).catch(() => undefined);
      const writes = config.relayMetadata.relays.filter(r => r.write).map(r => r.url);
      const relays = info?.inbox.length ? info.inbox : info?.nip65Read.length ? uniqueRelays([...info.nip65Read, ...DEFAULT_INBOX_RELAYS])
        : uniqueRelays([...DEFAULT_INBOX_RELAYS, ...writes]);
      requireAccount();
      if (expiresAt <= nowSeconds()) throw new Error(t('This story has expired.'));
      try { await nostr.event(wrap, { relays, signal: AbortSignal.any([account.signal, AbortSignal.timeout(15_000)]) }); }
      catch (cause) { throw new Error(t('Delivery is incomplete. Retry to send the remaining copies.'), { cause }); }
      if (recipient === account.pubkey) acceptSocialEvent(nostr, wrap);
    });
  }, [client, config.relayMetadata, discovery, nostr, requireAccount]);
}

const openedEntries = (results: UseQueryResult<Awaited<ReturnType<typeof openStoryWrap>>>[]) => results.map(r => r.data);

export function useStoryInbox() {
  const { user } = useCurrentUser();
  const { config } = useAppContext();
  const owner = supportsStoryPrivacy(user?.signer) ? user?.pubkey : undefined;
  const { data: info } = useDMRelayInfo(owner);
  const [clock, setClock] = useState(nowSeconds);
  const relays = uniqueRelays([...(info?.inbox.length ? info.inbox : [...DEFAULT_INBOX_RELAYS, ...(info?.nip65Read ?? [])]),
    ...config.relayMetadata.relays.filter(r => r.read || r.write).map(r => r.url)]);
  // NIP-59 backdates a wrap by up to two days. Each inner kind gets its own history limit.
  const since = Math.floor(clock / STORY_LIFETIME) * STORY_LIFETIME - 3 * STORY_LIFETIME;
  const filters: NostrFilter[] = owner ? ['19', '15750'].map(kind => ({
    kinds: [1059], '#p': [owner], '#k': [kind], since, limit: 1000,
  })) : [];
  const { events } = useLiveSocialEvents(relays, filters, 2000);
  const entries = useQueries({
    queries: owner && user ? events.filter(wrap => Number(wrap.tags.find(tag => tag[0] === 'expiration')?.[1]) > clock)
      .map(wrap => ({
        queryKey: ['private-story-wrap', owner, wrap.id], networkMode: 'always' as const, retry: false,
        staleTime: Infinity, gcTime: 0, refetchOnWindowFocus: true,
        queryFn: ({ signal }: { signal: AbortSignal }) => limitDecrypt(async () => {
          signal.throwIfAborted();
          return openStoryWrap(user, wrap, signal);
        }),
      })) : [],
    combine: openedEntries,
  });
  const { slides, receipts, nextExpiry } = useMemo(() => collectStoryInbox(entries, Math.max(clock, nowSeconds())), [entries, clock]);
  useEffect(() => {
    if (!owner) return;
    const tick = () => setClock(nowSeconds());
    const timer = setTimeout(tick, Math.max(1, Math.min(nextExpiry * 1000 - Date.now(), STORY_LIFETIME * 1000)));
    window.addEventListener('pageshow', tick);
    document.addEventListener('visibilitychange', tick);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('pageshow', tick);
      document.removeEventListener('visibilitychange', tick);
    };
  }, [owner, nextExpiry, clock]);
  return { slides, receipts };
}

/** Accepts encryptFile(original).encrypted. Public uploads continue to use useUploadFile. */
export function useUploadPrivateStoryFile() {
  const { config } = useAppContext();
  const { user, requireAccount } = useStoryAccount();
  return useMutation({
    mutationKey: ['upload-private-story', user?.pubkey], networkMode: 'always', retry: false,
    mutationFn: (file: File) => {
      const account = requireAccount();
      return uploadPrivateStoryFile(file, getEffectiveBlossomServers(config.blossomServerMetadata, config.useAppBlossomServers), account.signal);
    },
  });
}

export function usePrivateStoryMedia(slide: StorySlide | undefined) {
  const { user } = useCurrentUser();
  const owner = supportsStoryPrivacy(user?.signer) ? user?.pubkey : undefined;
  const [attempt, setAttempt] = useState(0);
  const id = slide?.id, expiresAt = slide?.expiresAt;
  const { url, type, mime, key, nonce } = (slide?.private && slide.media) || {};
  const source = useMemo(() => owner && id && expiresAt && url && type && mime
    ? { owner, id, expiresAt, attempt, media: { url, type, mime, key, nonce } } : undefined,
  [owner, id, expiresAt, attempt, url, type, mime, key, nonce]);
  const [result, setResult] = useState<{ source: typeof source; src?: string; error?: string }>();
  const retry = useCallback(() => setAttempt(n => n + 1), []);
  useEffect(() => {
    if (!source || source.expiresAt <= nowSeconds()) return;
    const controller = new AbortController();
    let src: string | undefined;
    const release = () => {
      controller.abort();
      if (src) URL.revokeObjectURL(src);
      src = undefined;
    };
    const timer = setTimeout(() => {
      release();
      setResult({ source, error: t('This story has expired.') });
    }, Math.max(1, source.expiresAt * 1000 - Date.now()));
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(60_000)]);
    void downloadPrivateStoryMedia(source.media, signal).then(blob => {
      if (signal.aborted || source.expiresAt <= nowSeconds()) return;
      src = URL.createObjectURL(blob);
      setResult({ source, src });
    }).catch(() => {
      if (!controller.signal.aborted) setResult({ source, error: t('Could not load it.') });
    });
    return () => { clearTimeout(timer); release(); };
  }, [source]);
  const current = source && result?.source === source ? result : undefined;
  return { src: current?.src, error: current?.error, retry };
}
