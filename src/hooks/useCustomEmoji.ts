import type { NostrEvent } from '@nostrify/nostrify';
import { useNostr } from '@nostrify/react';
import { useNostrLogin } from '@nostrify/react/login';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { verifyEvent } from 'nostr-tools/pure';
import { useMemo } from 'react';

import { useAppContext } from '@/hooks/useAppContext';
import { useLiveSocialEvents } from '@/hooks/useLiveSocialEvents';
import { buildCustomEmojiPalette, type CustomEmoji, parseEmojiPackAddress } from '@/lib/customEmoji';
import { newerEmojiEvent } from '@/lib/emojiPacks';
import { uniqueRelays } from '@/lib/dm/relays';
import { queryRelays } from '@/lib/social/queryRelays';

// Signed Twitch pack revision 78bb05960b8d5b95e2dfe6ec3cbd73250868132d30a2e66b4cb743968f32f9d9.
const starterAddress = '30030:7fa56f5d6962ab1e3cd424e758c3002b8665f7b0d8dcee9fe9e288d7751ac194:twitch';
const starterTags = [['emoji', 'PepeWhy', 'https://cdn.betterttv.net/emote/5a9def77b7319a74f5bbdeda/3x.webp']];
const starterCoordinates = [starterAddress];
const emptyEvents: NostrEvent[] = [];

function packAddresses(list?: NostrEvent) {
  const addresses = new Set<string>();
  for (const [name, address] of list?.tags ?? []) {
    if (name === 'a' && parseEmojiPackAddress(address)) addresses.add(address);
  }
  return [...addresses];
}

function useEmojiPacks(relays: string[], addresses: string[]): NostrEvent[] {
  const { nostr } = useNostr();
  const client = useQueryClient();
  const queryKey = ['custom-emoji-packs', relays, addresses];
  const { data: packs = emptyEvents } = useQuery({
    queryKey,
    enabled: addresses.length > 0 && relays.length > 0,
    staleTime: 60_000,
    queryFn: async ({ signal }) => {
      const coordinates = new Set(addresses);
      const latest = new Map<string, NostrEvent>();
      const select = (event: NostrEvent) => {
        if (event.kind !== 30030) return;
        const d = event.tags.find(([tag]) => tag === 'd')?.[1];
        if (d === undefined) return;
        const address = `30030:${event.pubkey}:${d}`;
        if (coordinates.has(address) && newerEmojiEvent(event, latest.get(address)) && verifyEvent(event)) latest.set(address, event);
      };
      // A slow or disconnected relay must not roll a previously seen coordinate back.
      for (const event of client.getQueryData<NostrEvent[]>(queryKey) ?? []) select(event);
      for (let i = 0; i < addresses.length; i += 32) {
        if (signal.aborted) break;
        const filters = addresses.slice(i, i + 32).map(address => {
          const { pubkey, identifier } = parseEmojiPackAddress(address)!;
          return { kinds: [30030], authors: [pubkey], '#d': [identifier], limit: 1 };
        });
        for (const event of await queryRelays(nostr, relays, filters, signal)) select(event);
      }
      return [...latest.values()];
    },
  });
  return packs;
}

/** Only public list tags initiate pack discovery. Received messages never feed this cache. */
export function useEmojiLibrary() {
  const { logins } = useNostrLogin();
  const pubkey = logins[0]?.pubkey;
  const { config } = useAppContext();
  const relays = useMemo(() => uniqueRelays(config.relayMetadata.relays.filter(relay => relay.read || relay.write).map(relay => relay.url)),
    [config.relayMetadata]);
  const { events, isLoading } = useLiveSocialEvents(relays, pubkey ? [{ kinds: [10030], authors: [pubkey], limit: 1 }] : [], 12);
  const list = useMemo(() => {
    let latest: NostrEvent | undefined;
    for (const event of events) {
      if (event.kind === 10030 && event.pubkey === pubkey && newerEmojiEvent(event, latest) && verifyEvent(event)) latest = event;
    }
    return latest;
  }, [events, pubkey]);
  const addresses = useMemo(() => packAddresses(list), [list]);
  const packRelays = useMemo(() => uniqueRelays([...relays, 'wss://relay.ditto.pub/']), [relays]);
  const personalPacks = useEmojiPacks(packRelays, addresses.filter(address => address !== starterAddress));
  const starterPack = useEmojiPacks(packRelays, starterCoordinates);
  const packs = useMemo(() => [...personalPacks, ...starterPack], [personalPacks, starterPack]);
  return { list, addresses, packs, relays: packRelays, isLoading };
}

export function useCustomEmoji(): readonly CustomEmoji[] {
  const { list, addresses, packs } = useEmojiLibrary();
  return useMemo(() => {
    const byAddress = new Map(packs.map(event => [
      `30030:${event.pubkey}:${event.tags.find(([tag]) => tag === 'd')?.[1]}`, event,
    ]));
    const groups = [...new Set([...addresses, starterAddress])].map(address => {
      const pack = byAddress.get(address);
      return { address, tags: pack?.tags ?? (address === starterAddress ? starterTags : []) };
    });
    return buildCustomEmojiPalette([{ tags: list?.tags ?? [] }, ...groups]);
  }, [addresses, list, packs]);
}

export interface StickerPack {
  /** The pack's address, or '' for emoji saved one by one. */
  key: string;
  title: string;
  /** Who published the pack. */
  owner?: string;
  emojis: CustomEmoji[];
}

/** The picker's custom emoji, pack by pack: the sticker shelf. */
export function useStickerPacks(): StickerPack[] {
  const emojis = useCustomEmoji();
  const { packs } = useEmojiLibrary();
  return useMemo(() => {
    const titles = new Map(packs.map(event => [
      `30030:${event.pubkey}:${event.tags.find(([tag]) => tag === 'd')?.[1]}`,
      event.tags.find(([tag]) => tag === 'title')?.[1]?.trim() || event.tags.find(([tag]) => tag === 'name')?.[1]?.trim(),
    ]));
    const groups = new Map<string, StickerPack>();
    for (const emoji of emojis) {
      const key = emoji.address ?? '';
      let group = groups.get(key);
      if (!group) {
        const parsed = parseEmojiPackAddress(key);
        group = { key, title: titles.get(key) || parsed?.identifier || '', owner: parsed?.pubkey, emojis: [] };
        groups.set(key, group);
      }
      group.emojis.push(emoji);
    }
    return [...groups.values()];
  }, [emojis, packs]);
}
