import type { NostrEvent } from '@nostrify/nostrify';
import { schnorr } from '@noble/curves/secp256k1.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { hexToBytes, utf8ToBytes } from '@noble/hashes/utils.js';
import { nip19 } from 'nostr-tools';

import { normalizeSecureRelayUrl, sanitizeUrl } from '@/lib/sanitize';

/** NIP-53 live activity: an addressable event its host keeps up to date. */
export const LIVE_EVENT = 30311;
/** NIP-53 live chat message, tied to the stream by its `a` tag. */
export const LIVE_CHAT = 1311;
/** A stream marked live but not updated for an hour is over (NIP-53 lets clients assume so). */
export const STALE_AFTER = 60 * 60;

export type LiveStatus = 'planned' | 'live' | 'ended';

export interface LiveStream {
  event: NostrEvent;
  /** Who signed the event: the streamer, or a streaming service on their behalf. */
  author: string;
  identifier: string;
  /** `30311:<author>:<d>`, the address chat messages and zaps point to. */
  coordinate: string;
  title: string;
  summary: string;
  image?: string;
  streaming?: string;
  recording?: string;
  starts?: number;
  ends?: number;
  status: LiveStatus;
  viewers?: number;
  hashtags: string[];
  /** The person on screen: the `p` tag marked Host, or the author. Zaps go to them. */
  host: string;
  /** Whether the host agreed to be named: they signed the event or its proof. */
  hostConfirmed: boolean;
  relays: string[];
  pinned: string[];
}

const HEX64 = /^[0-9a-f]{64}$/;
const SIG = /^[0-9a-f]{128}$/;
const now = () => Math.floor(Date.now() / 1000);
const first = (event: NostrEvent, name: string) => event.tags.find(([key]) => key === name)?.[1];

function whole(value: string | undefined, min = 0): number | undefined {
  const number = Number(value);
  return value && Number.isSafeInteger(number) && number >= min ? number : undefined;
}

/** A participant's proof: their signature over the sha256 of the stream's address. */
export function verifyLiveProof(coordinate: string, pubkey: string, proof: string | undefined): boolean {
  if (!proof || !SIG.test(proof) || !HEX64.test(pubkey)) return false;
  try {
    return schnorr.verify(hexToBytes(proof), sha256(utf8ToBytes(coordinate)), hexToBytes(pubkey));
  } catch {
    return false;
  }
}

export function liveCoordinate(pubkey: string, identifier: string): string {
  return `${LIVE_EVENT}:${pubkey}:${identifier}`;
}

/** A playable stream address: https only, an HLS playlist or a file the browser plays. */
function streamUrl(event: NostrEvent, name: string): string | undefined {
  const urls = event.tags.filter(([key]) => key === name).map(([, value]) => sanitizeUrl(value)).filter((url): url is string => !!url);
  return urls.find(isHls) ?? urls[0];
}

export function isHls(url: string): boolean {
  try {
    return new URL(url).pathname.toLowerCase().endsWith('.m3u8');
  } catch {
    return false;
  }
}

export function parseLiveStream(event: NostrEvent, at = now()): LiveStream | undefined {
  const identifier = first(event, 'd');
  if (event.kind !== LIVE_EVENT || identifier === undefined || identifier.length > 256) return;
  const coordinate = liveCoordinate(event.pubkey, identifier);
  const declared = first(event, 'status');
  const status: LiveStatus = declared === 'live' ? (at - event.created_at > STALE_AFTER ? 'ended' : 'live')
    : declared === 'planned' ? 'planned' : 'ended';
  const hostTag = event.tags.find(([key, pubkey, , role]) => key === 'p' && HEX64.test(pubkey ?? '') && role?.trim().toLowerCase() === 'host');
  const host = hostTag?.[1] ?? event.pubkey;
  return {
    event,
    author: event.pubkey,
    identifier,
    coordinate,
    title: (first(event, 'title') ?? '').trim().slice(0, 200),
    summary: (first(event, 'summary') ?? '').trim().slice(0, 2000),
    image: sanitizeUrl(first(event, 'image')),
    streaming: streamUrl(event, 'streaming'),
    recording: streamUrl(event, 'recording'),
    starts: whole(first(event, 'starts'), 1),
    ends: whole(first(event, 'ends'), 1),
    status,
    viewers: whole(first(event, 'current_participants')),
    hashtags: [...new Set(event.tags.filter(([key, value]) => key === 't' && value).map(([, value]) => value.toLowerCase().slice(0, 40)))].slice(0, 8),
    host,
    hostConfirmed: host === event.pubkey || verifyLiveProof(coordinate, host, hostTag?.[4]),
    relays: [...new Set((event.tags.find(([key]) => key === 'relays')?.slice(1) ?? [])
      .map((url) => normalizeSecureRelayUrl(url)).filter((url): url is string => !!url))].slice(0, 5),
    pinned: event.tags.filter(([key, id]) => key === 'pinned' && HEX64.test(id ?? '')).map(([, id]) => id),
  };
}

/** The newest version of each stream (an address can be published many times). */
export function latestStreams(events: NostrEvent[], at = now()): LiveStream[] {
  const newest = new Map<string, NostrEvent>();
  for (const event of events) {
    const identifier = first(event, 'd');
    if (event.kind !== LIVE_EVENT || identifier === undefined) continue;
    const key = liveCoordinate(event.pubkey, identifier);
    const known = newest.get(key);
    if (!known || event.created_at > known.created_at) newest.set(key, event);
  }
  return [...newest.values()].flatMap((event) => parseLiveStream(event, at) ?? []);
}

export function liveRoute(stream: Pick<LiveStream, 'author' | 'identifier' | 'relays'>): string {
  return '/' + nip19.naddrEncode({ kind: LIVE_EVENT, pubkey: stream.author, identifier: stream.identifier, relays: stream.relays.slice(0, 2) });
}

export interface LiveDraft {
  identifier: string;
  title: string;
  summary: string;
  image?: string;
  streaming: string;
  hashtags: string[];
  host: string;
}

/** A stream this account runs itself: it is the author and the host, so no proof is needed. */
export function goLiveTags(draft: LiveDraft, relays: string[], at = now()): string[][] {
  return [
    ['d', draft.identifier],
    ['title', draft.title],
    ...(draft.summary ? [['summary', draft.summary]] : []),
    ...(draft.image ? [['image', draft.image]] : []),
    ['streaming', draft.streaming],
    ['starts', String(at)],
    ['status', 'live'],
    ['p', draft.host, '', 'Host'],
    ...draft.hashtags.map((tag) => ['t', tag]),
    ...(relays.length ? [['relays', ...relays.slice(0, 5)]] : []),
    ['alt', `Live stream: ${draft.title}`],
  ];
}

/** The same stream, marked over now. */
export function endedTags(event: NostrEvent, at = now()): string[][] {
  return [
    ...event.tags.filter(([key]) => !['status', 'ends', 'current_participants', 'client'].includes(key)),
    ['status', 'ended'],
    ['ends', String(at)],
  ];
}

export function chatTags(stream: Pick<LiveStream, 'coordinate' | 'relays'>): string[][] {
  return [['a', stream.coordinate, stream.relays[0] ?? '', 'root']];
}
