import type { NostrEvent } from '@nostrify/nostrify';

/** Posts per block; each block fetches its likes, replies and zaps together. */
export const FEED_BLOCK = 40;

/**
 * Puts each post in a block of about `size` posts and keeps it there for as long as the list is
 * shown. Newer posts open blocks above, older pages open blocks below, so loading more never
 * remounts (and re-measures) the posts already on screen.
 */
export function assignFeedBlocks(events: readonly NostrEvent[], previous: ReadonlyMap<string, number>, size = FEED_BLOCK): Map<string, number> {
  const blocks = new Map<string, number>();
  const counts = new Map<number, number>();
  const put = (id: string, block: number) => {
    blocks.set(id, block);
    counts.set(block, (counts.get(block) ?? 0) + 1);
  };
  for (const event of events) {
    const block = previous.get(event.id);
    if (block !== undefined) put(event.id, block);
  }
  const first = events.findIndex(event => blocks.has(event.id));
  if (first === -1) {
    events.forEach((event, index) => put(event.id, Math.floor(index / size)));
    return blocks;
  }
  let top = blocks.get(events[first].id)!;
  for (let index = first - 1; index >= 0; index--) {
    if ((counts.get(top) ?? 0) >= size) top -= 1;
    put(events[index].id, top);
  }
  let last = Math.max(...counts.keys());
  for (let index = first + 1; index < events.length; index++) {
    if (blocks.has(events[index].id)) continue;
    const above = blocks.get(events[index - 1].id)!;
    put(events[index].id, above === last && (counts.get(above) ?? 0) >= size ? ++last : above);
  }
  return blocks;
}

export function groupFeedBlocks(events: readonly NostrEvent[], blocks: ReadonlyMap<string, number>) {
  const groups: { key: string; events: NostrEvent[] }[] = [];
  const used = new Map<number, number>();
  let current: number | undefined;
  for (const event of events) {
    const block = blocks.get(event.id) ?? 0;
    if (block !== current || !groups.length) {
      const seen = used.get(block) ?? 0;
      used.set(block, seen + 1);
      groups.push({ key: seen ? `${block}-${seen}` : String(block), events: [] });
      current = block;
    }
    groups[groups.length - 1].events.push(event);
  }
  return groups;
}
