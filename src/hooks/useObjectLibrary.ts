import type { NostrEvent, NostrFilter } from '@nostrify/nostrify';
import { useNostr } from '@nostrify/react';
import { useQuery } from '@tanstack/react-query';
import { nip19, verifyEvent } from 'nostr-tools';
import { useMemo } from 'react';

import { newestVersions } from '@/hooks/useLibrary';
import { GLOBAL_RELAYS, useSocialRelays } from '@/hooks/useSocial';
import { uniqueRelays } from '@/lib/dm/relays';
import { addressOf, isAddressable, parseAddress, relaysForKind, tagOf } from '@/lib/social/library';
import { OBJECT_3D, type Object3D, type ObjectRef, paletteOf, readObject, type Triple } from '@/lib/social/object3d';
import { carriedObject, MAX_DEPTH, type ObjectLibrary, refKey } from '@/lib/social/objectScene';
import { queryRelays } from '@/lib/social/queryRelays';

/** How many different objects one may be built from. */
const MAX_OBJECTS = 200;
const EMPTY: ObjectLibrary = { objects: new Map(), palettes: new Map() };

const pointerOf = (object: Object3D) => object.palette && !Array.isArray(object.palette) ? object.palette.pointer : undefined;

function paletteFilter(pointer: string): NostrFilter | undefined {
  const decoded = nip19.decode(pointer);
  if (decoded.type === 'nevent') return { ids: [decoded.data.id] };
  if (decoded.type !== 'naddr') return undefined;
  const { kind, pubkey, identifier } = decoded.data;
  return { kinds: [kind], authors: [pubkey], ...(isAddressable(kind) ? { '#d': [identifier] } : {}) };
}

/** The other objects one places, and the colours it names, down to the last level. Nothing until all were asked for. */
export function useObjectLibrary(object: Object3D, author: string): ObjectLibrary | undefined {
  const { nostr } = useNostr();
  const social = useSocialRelays();
  const relays = useMemo(() => uniqueRelays([...relaysForKind(OBJECT_3D), ...social, ...GLOBAL_RELAYS]), [social]);
  const alone = !object.parts.length && !pointerOf(object);
  const key = useMemo(() => [author, pointerOf(object) ?? '', ...object.refs.map(refKey), ...Object.keys(object.carried)].join(' '), [object, author]);
  const query = useQuery({
    queryKey: ['library', 'object-parts', key, relays],
    enabled: !alone,
    staleTime: 5 * 60_000,
    queryFn: async ({ signal }): Promise<ObjectLibrary> => {
      const objects = new Map<string, Object3D>();
      const palettes = new Map<string, Triple[]>();
      const asked = new Set<string>();
      const ask = async (filters: NostrFilter[]): Promise<NostrEvent[]> => filters.length ? newestVersions((await queryRelays(nostr, relays, filters, signal)).filter((event) => verifyEvent(event))) : [];
      let level = [object];
      for (let depth = 0; depth <= MAX_DEPTH && level.length; depth++) {
        const next: Object3D[] = [];
        const wanted: ObjectRef[] = [];
        const colours: { pointer: string; filter: NostrFilter }[] = [];
        for (const item of level) {
          const pointer = pointerOf(item);
          if (pointer && !asked.has(pointer)) {
            asked.add(pointer);
            const filter = paletteFilter(pointer);
            if (filter) colours.push({ pointer, filter });
          }
          if (depth === MAX_DEPTH) continue;
          for (const { ref } of item.parts) {
            const target = item.refs[ref];
            const name = refKey(target);
            if (asked.has(name) || asked.size >= MAX_OBJECTS) continue;
            asked.add(name);
            const own = carriedObject(object, author, target);
            if (own) next.push(own);
            else if (own === undefined) wanted.push(target);
          }
        }
        const ids = wanted.flatMap((ref) => ref.by === 'id' ? [ref.value] : []);
        const names = new Map<string, string[]>();
        for (const ref of wanted) {
          const address = ref.by === 'address' ? parseAddress(ref.value) : undefined;
          if (address) names.set(address.pubkey, [...names.get(address.pubkey) ?? [], address.identifier]);
        }
        const [found, swatches] = await Promise.all([
          ask([...(ids.length ? [{ kinds: [OBJECT_3D], ids }] : []), ...[...names].map(([pubkey, identifiers]) => ({ kinds: [OBJECT_3D], authors: [pubkey], '#d': identifiers }))]),
          ask(colours.map(({ filter }) => filter)),
        ]);
        for (const ref of wanted) {
          const event = found.find((candidate) => ref.by === 'id' ? candidate.id === ref.value : addressOf(candidate) === ref.value);
          const read = event && readObject(event);
          if (read) { objects.set(refKey(ref), read); next.push(read); }
        }
        for (const { pointer, filter } of colours) {
          const event = swatches.find((candidate) => filter.ids ? filter.ids.includes(candidate.id)
            : filter.kinds!.includes(candidate.kind) && filter.authors!.includes(candidate.pubkey) && (!filter['#d'] || filter['#d'].includes(tagOf(candidate, 'd') ?? '')));
          const read = event && paletteOf(event);
          if (read) palettes.set(pointer, read);
        }
        level = next;
      }
      return { objects, palettes };
    },
  });
  return alone || query.isError ? EMPTY : query.data;
}
