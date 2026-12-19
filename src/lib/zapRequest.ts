import type { NostrEvent } from '@nostrify/nostrify';
import { makeZapRequest } from 'nostr-tools/nip57';

import { parseEmojiPackAddress } from '@/lib/customEmoji';
import { GAME_KIND } from '@/lib/games/combs';
import { gamePlayers } from '@/lib/games/starts';
import { uniqueRelays } from '@/lib/dm/relays';
import { t } from '@/lib/i18n';
import { ARTICLE_KIND, addressableCoordinate, parseArticle } from '@/lib/social/articles';
import { linkedGoal, parseGoal, ZAP_GOAL } from '@/lib/social/goals';
import { LIVE_EVENT, parseLiveStream } from '@/lib/social/live';
import { EMOJI_PACK_KIND } from '@/lib/social/notificationTarget';
import { SUBSCRIBE_KIND } from '@/lib/social/subscriptions';

/** A zap on an event goes to its author, or, on a live stream, to the host it names (often signed by a streaming service). */
export function zapsGoTo(event: NostrEvent, pubkey: string): boolean {
  if (event.kind === GAME_KIND) return !!gamePlayers(event)?.includes(pubkey);
  // A monthly subscription is paid to the creator it names (draft NIP-88).
  if (event.kind === SUBSCRIBE_KIND) {
    const named = event.tags.filter(([name]) => name === 'p');
    return named.length === 1 && named[0][1] === pubkey && event.pubkey !== pubkey;
  }
  return event.pubkey === pubkey || (event.kind === LIVE_EVENT && parseLiveStream(event)?.host === pubkey);
}

/**
 * The relays a zap request names for its receipt. A goal's zaps are tallied on its own relays,
 * so the request carries every one of them (NIP-75); a stream's also go to the stream's relays.
 */
export function zapRequestRelays(event: NostrEvent | undefined, write: readonly string[], discovery: readonly string[]): string[] {
  const goal = event?.kind === ZAP_GOAL ? parseGoal(event) : null;
  if (goal?.relays.length) return uniqueRelays([...goal.relays, ...write, ...discovery]).slice(0, Math.max(goal.relays.length, 6));
  return uniqueRelays([
    ...(event?.kind === LIVE_EVENT ? parseLiveStream(event)?.relays.slice(0, 2) ?? [] : []),
    ...write, ...discovery,
  ]).slice(0, 6);
}

/** The unsigned zap request (kind 9734) for `amount` millisats to `pubkey`, on `event` if any. */
export function zapTemplate(pubkey: string, event: NostrEvent | undefined, amount: number, comment: string, relays: string[]) {
  if (event && !zapsGoTo(event, pubkey)) throw new Error(t('The payment recipient and event author differ.'));
  // A game: the zap goes to a player (usually the winner), not to whoever started it.
  // A subscription: to the creator, on the subscriber's own subscription event.
  if (event?.kind === GAME_KIND || event?.kind === SUBSCRIBE_KIND) {
    const request = makeZapRequest({ pubkey, amount, comment, relays });
    request.tags.push(['e', event.id], ['k', String(event.kind)]);
    return request;
  }
  if (!event || (event.kind !== ARTICLE_KIND && event.kind !== EMOJI_PACK_KIND && event.kind !== LIVE_EVENT)) {
    return makeZapRequest(event ? { event, amount, comment, relays } : { pubkey, amount, comment, relays });
  }
  // The first d tag defines the coordinate, including when its value is empty.
  const identifier = event.tags.find(([name]) => name === 'd')?.[1];
  const coordinate = identifier === undefined ? undefined : addressableCoordinate({ event, identifier });
  if (event.kind === ARTICLE_KIND && !parseArticle(event)) throw new Error(t('This article has an invalid address.'));
  if (event.kind === LIVE_EVENT && coordinate === undefined) throw new Error(t('This stream has an invalid address.'));
  if (coordinate === undefined || (event.kind === EMOJI_PACK_KIND && !parseEmojiPackAddress(coordinate))) {
    throw new Error(t('This emoji pack has an invalid address.'));
  }
  const request = makeZapRequest({ pubkey, amount, comment, relays });
  // An article or stream raising money for a goal: its zaps count towards that goal (NIP-75).
  request.tags.push(['e', linkedGoal(event)?.id ?? event.id], ['a', coordinate], ['k', String(event.kind)]);
  return request;
}
