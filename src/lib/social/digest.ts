import type { NostrEvent } from '@nostrify/nostrify';

import { isReply, NOTE, REACTION, replyInfo, REPOST, repostedId } from '@/lib/social/notes';

export const DIGEST_HOURS = 24;
export const DIGEST_SIZE = 12;
const PER_AUTHOR = 2;

/**
 * The posts people the reader follows reacted to most: a like counts one, a repost or a reply two,
 * and each person once for each. Nobody has more than two, and posts nobody noticed stay out.
 */
export function pickDigest(posts: readonly NostrEvent[], activity: readonly NostrEvent[]): NostrEvent[] {
  const authors = new Map(posts.map((post) => [post.id, post.pubkey]));
  const counted = new Set<string>();
  const score = new Map<string, number>();
  for (const event of activity) {
    const id = event.kind === NOTE ? replyInfo(event).parentId
      : event.kind === REPOST ? repostedId(event)
      : event.kind === REACTION && event.content.trim() !== '-' ? event.tags.findLast(([name]) => name === 'e')?.[1] : undefined;
    if (!id || !authors.has(id) || authors.get(id) === event.pubkey) continue;
    const once = `${id}:${event.pubkey}:${event.kind}`;
    if (counted.has(once)) continue;
    counted.add(once);
    score.set(id, (score.get(id) ?? 0) + (event.kind === REACTION ? 1 : 2));
  }
  const perAuthor = new Map<string, number>();
  return posts
    .filter((post) => !isReply(post) && score.has(post.id))
    .sort((a, b) => score.get(b.id)! - score.get(a.id)! || b.created_at - a.created_at)
    .filter((post) => {
      const count = perAuthor.get(post.pubkey) ?? 0;
      perAuthor.set(post.pubkey, count + 1);
      return count < PER_AUTHOR;
    })
    .slice(0, DIGEST_SIZE);
}
