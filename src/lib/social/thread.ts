/**
 * A conversation as a tree (NIP-10): the posts above an opened post, and the replies below it,
 * nested a few levels deep.
 */
import type { NostrEvent } from '@nostrify/nostrify';

import { replyInfo } from '@/lib/social/notes';

/** Levels of replies shown under the opened post; deeper ones open on their own page. */
export const THREAD_DEPTH = 3;
/** Direct replies shown at first, and how many more each "Show more" adds. */
export const FIRST_REPLIES = 20;
/** Replies shown at first under a reply. */
export const NESTED_REPLIES = 2;

/** Replies grouped under the post they answer, in the order given. */
export function repliesByParent(events: readonly NostrEvent[], item?: { id: string; address: string }): Map<string, NostrEvent[]> {
  const byParent = new Map<string, NostrEvent[]>();
  const seen = new Set<string>();
  for (const event of events) {
    if (seen.has(event.id)) continue;
    seen.add(event.id);
    // An answer to an earlier version of an addressable item, or to its address alone, answers the item.
    const parentId = item && event.tags.some(([name, value]) => name === 'a' && value === item.address) ? item.id : replyInfo(event).parentId;
    if (!parentId || parentId === event.id) continue;
    const list = byParent.get(parentId);
    if (list) list.push(event);
    else byParent.set(parentId, [event]);
  }
  return byParent;
}

/** The posts above `event`, the first post first, as far as they are known. */
export function ancestorsOf(event: NostrEvent, known: ReadonlyMap<string, NostrEvent>): NostrEvent[] {
  const chain: NostrEvent[] = [];
  const seen = new Set([event.id]);
  let parentId = replyInfo(event).parentId;
  while (parentId && !seen.has(parentId) && chain.length < 100) {
    const parent = known.get(parentId);
    if (!parent) break;
    seen.add(parentId);
    chain.push(parent);
    parentId = replyInfo(parent).parentId;
  }
  return chain.reverse();
}

export interface ThreadNode {
  event: NostrEvent;
  children: ThreadNode[];
  /** Replies to it not shown yet. */
  hidden: number;
  /** It has replies below the deepest level shown: they open on its own page. */
  continues: boolean;
}

export interface ReplyLevel {
  nodes: ThreadNode[];
  hidden: number;
}

/**
 * The replies to show under `parentId`. Each level shows its first few, ranked by `rank`, and
 * `shown` holds how many the reader asked to see under a post.
 */
export function replyTree(
  parentId: string,
  byParent: ReadonlyMap<string, readonly NostrEvent[]>,
  shown: ReadonlyMap<string, number>,
  rank: (a: NostrEvent, b: NostrEvent) => number,
  depth = 1,
  seen: Set<string> = new Set([parentId]),
): ReplyLevel {
  const replies = [...(byParent.get(parentId) ?? [])].filter(reply => !seen.has(reply.id)).sort(rank);
  const limit = shown.get(parentId) ?? (depth === 1 ? FIRST_REPLIES : NESTED_REPLIES);
  const nodes = replies.slice(0, limit).map((event): ThreadNode => {
    seen.add(event.id);
    if (depth >= THREAD_DEPTH) return { event, children: [], hidden: 0, continues: (byParent.get(event.id)?.length ?? 0) > 0 };
    const below = replyTree(event.id, byParent, shown, rank, depth + 1, seen);
    return { event, children: below.nodes, hidden: below.hidden, continues: false };
  });
  return { nodes, hidden: Math.max(0, replies.length - nodes.length) };
}

/** Every post in the tree, top to bottom. */
export function treeEvents(nodes: readonly ThreadNode[]): NostrEvent[] {
  return nodes.flatMap(node => [node.event, ...treeEvents(node.children)]);
}
