/**
 * Apps that open kinds of events this one doesn't (NIP-89): apps announce what they handle
 * (kind 31990) and people recommend them (kind 31989).
 */
import type { NostrEvent } from '@nostrify/nostrify';
import { nip19 } from 'nostr-tools';

import { sanitizeUrl } from '@/lib/sanitize';
import { isPublicHttpsUrl } from '@/lib/zap';

export const APP_RECOMMENDATION = 31989;
export const APP_HANDLER = 31990;

const ADDRESS = /^31990:([0-9a-f]{64}):([^\n\r]{0,200})$/;

export type Entity = { type: 'nevent' | 'naddr'; code: string };

export interface AppHandler {
  /** `31990:<pubkey>:<d>` */
  address: string;
  pubkey: string;
  name: string;
  picture?: string;
  /** Where this app opens the event. */
  url: string;
  host: string;
  /** How many people the account follows (itself included) recommend it. */
  recommended: number;
}

export function parseHandlerAddress(value: string | undefined): { pubkey: string; identifier: string } | undefined {
  const match = ADDRESS.exec(value ?? '');
  return match ? { pubkey: match[1], identifier: match[2] } : undefined;
}

export const handlerAddress = (event: NostrEvent) =>
  `${APP_HANDLER}:${event.pubkey}:${event.tags.find(([name]) => name === 'd')?.[1] ?? ''}`;

/** The web page of an app for one event: its link for that type of code, else its general one. */
export function handlerUrl(event: NostrEvent, entity: Entity): string | undefined {
  const web = event.tags.filter(([name, url]) => name === 'web' && url?.includes('<bech32>'));
  const template = (web.find((tag) => tag[2] === entity.type) ?? web.find((tag) => !tag[2]))?.[1];
  // Only this fixed placeholder is filled in, with a code that has nothing but letters and digits.
  const url = sanitizeUrl(template?.replaceAll('<bech32>', entity.code));
  return url && isPublicHttpsUrl(url) ? url : undefined;
}

export function parseHandler(event: NostrEvent, kind: number, entity: Entity, recommended: number): AppHandler | undefined {
  if (event.kind !== APP_HANDLER || !event.tags.some(([name, value]) => name === 'k' && value === String(kind))) return undefined;
  const url = handlerUrl(event, entity);
  if (!url) return undefined;
  let info: Record<string, unknown> = {};
  try {
    const parsed: unknown = JSON.parse(event.content);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) info = parsed as Record<string, unknown>;
  } catch { /* Without details the app goes by its site's name. */ }
  const { host } = new URL(url);
  const name = [info.display_name, info.name].find((value): value is string => typeof value === 'string' && !!value.trim());
  const picture = [info.picture, info.image].find((value): value is string => typeof value === 'string');
  return { address: handlerAddress(event), pubkey: event.pubkey, name: name?.trim().slice(0, 60) ?? host, picture: sanitizeUrl(picture), url, host, recommended };
}

/** How many people recommend each app for `kind`; each person's newest word counts. */
export function countRecommendations(events: readonly NostrEvent[], kind: number, trusted: ReadonlySet<string>): Map<string, number> {
  const latest = new Map<string, NostrEvent>();
  for (const event of events) {
    if (event.kind !== APP_RECOMMENDATION || !trusted.has(event.pubkey) || !event.tags.some(([name, value]) => name === 'd' && value === String(kind))) continue;
    const known = latest.get(event.pubkey);
    if (!known || known.created_at < event.created_at) latest.set(event.pubkey, event);
  }
  const counts = new Map<string, number>();
  for (const event of latest.values()) {
    for (const address of new Set(recommendedApps(event))) counts.set(address, (counts.get(address) ?? 0) + 1);
  }
  return counts;
}

/** The apps one recommendation names that work on the web. */
export function recommendedApps(event: NostrEvent | undefined | null): string[] {
  return event?.tags.flatMap(([name, address, , platform]) => name === 'a' && parseHandlerAddress(address) && (!platform || platform === 'web') ? [address] : []) ?? [];
}

/** The code other apps open an event by. */
export function entityOf(event: NostrEvent, relays: string[] = []): Entity {
  const identifier = event.tags.find(([name]) => name === 'd')?.[1];
  return event.kind >= 30_000 && event.kind < 40_000 && identifier !== undefined
    ? { type: 'naddr', code: nip19.naddrEncode({ kind: event.kind, pubkey: event.pubkey, identifier, relays }) }
    : { type: 'nevent', code: nip19.neventEncode({ id: event.id, author: event.pubkey, kind: event.kind, relays }) };
}
