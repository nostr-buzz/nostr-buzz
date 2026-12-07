/**
 * Polls (NIP-88): a kind 1068 event asks, kind 1018 events answer. The question is the
 * content; options, type, end time and the relays to answer on are tags.
 */
import type { NostrEvent } from '@nostrify/nostrify';

import { normalizeSecureRelayUrl } from '@/lib/sanitize';

export const POLL = 1068;
export const POLL_RESPONSE = 1018;

/** Options a new poll may have. */
export const MAX_POLL_OPTIONS = 10;
export const MIN_POLL_OPTIONS = 2;
export const MAX_OPTION_LENGTH = 80;
/** Relays a poll names for its answers, at most. */
const MAX_POLL_RELAYS = 4;

export interface PollOption {
  id: string;
  label: string;
}

export interface Poll {
  id: string;
  pubkey: string;
  question: string;
  options: PollOption[];
  multiple: boolean;
  /** Unix seconds; open forever when unset. */
  endsAt?: number;
  relays: string[];
}

const OPTION_ID = /^[A-Za-z0-9]{1,32}$/;

export function parsePoll(event: NostrEvent): Poll | null {
  if (event.kind !== POLL) return null;
  const seen = new Set<string>();
  const options: PollOption[] = [];
  for (const [name, id, label] of event.tags) {
    if (name !== 'option' || !id || !OPTION_ID.test(id) || seen.has(id)) continue;
    const text = label?.trim();
    if (!text) continue;
    seen.add(id);
    options.push({ id, label: text.slice(0, 200) });
    if (options.length >= 20) break;
  }
  if (options.length < MIN_POLL_OPTIONS) return null;
  const type = event.tags.find(([name]) => name === 'polltype')?.[1];
  const endsRaw = Number(event.tags.find(([name]) => name === 'endsAt')?.[1]);
  const relays = [...new Set(event.tags.flatMap(([name, url]) => name === 'relay' && url ? [normalizeSecureRelayUrl(url)] : []))]
    .filter((url): url is string => !!url);
  return {
    id: event.id,
    pubkey: event.pubkey,
    question: event.content,
    options,
    multiple: type === 'multiplechoice',
    endsAt: Number.isFinite(endsRaw) && endsRaw > 0 ? Math.floor(endsRaw) : undefined,
    relays: relays.slice(0, MAX_POLL_RELAYS),
  };
}

export const pollEnded = (poll: Poll, now = Date.now() / 1000) => poll.endsAt !== undefined && poll.endsAt <= now;

/** The choices in one answer: the first valid one, or every valid one for multiple choice. */
export function answerChoices(poll: Poll, event: NostrEvent): string[] {
  const valid = new Set(poll.options.map(option => option.id));
  const picked: string[] = [];
  for (const [name, id] of event.tags) {
    if (name !== 'response' || !id || !valid.has(id) || picked.includes(id)) continue;
    picked.push(id);
    if (!poll.multiple) break;
  }
  return picked;
}

export interface PollTally {
  /** Votes per option id. */
  counts: Map<string, number>;
  /** People who answered. */
  voters: number;
  /** The viewer's own choices, if they answered. */
  mine?: string[];
}

/** One answer per person: their latest within the poll's time (NIP-88). */
export function tallyPoll(poll: Poll, events: readonly NostrEvent[], viewer?: string, blocked?: ReadonlySet<string>): PollTally {
  const latest = new Map<string, NostrEvent>();
  for (const event of events) {
    if (event.kind !== POLL_RESPONSE || !event.tags.some(([name, id]) => name === 'e' && id === poll.id)) continue;
    if (poll.endsAt !== undefined && event.created_at > poll.endsAt) continue;
    if (blocked?.has(event.pubkey)) continue;
    const previous = latest.get(event.pubkey);
    if (!previous || event.created_at > previous.created_at) latest.set(event.pubkey, event);
  }
  const counts = new Map<string, number>();
  let voters = 0;
  let mine: string[] | undefined;
  for (const [pubkey, event] of latest) {
    const choices = answerChoices(poll, event);
    if (!choices.length) continue;
    voters++;
    for (const id of choices) counts.set(id, (counts.get(id) ?? 0) + 1);
    if (pubkey === viewer) mine = choices;
  }
  return { counts, voters, mine };
}

function optionId(): string {
  const alphabet = 'abcdefghijklmnopqrstuvwxyz0123456789';
  const bytes = crypto.getRandomValues(new Uint8Array(9));
  return Array.from(bytes, byte => alphabet[byte % alphabet.length]).join('');
}

/** Tags for a new poll. Labels are trimmed; empty ones are left out. */
export function newPollTags({ options, multiple, endsAt, relays }: {
  options: string[];
  multiple: boolean;
  endsAt?: number;
  relays: string[];
}): string[][] {
  const tags = options.map(label => label.trim().slice(0, MAX_OPTION_LENGTH)).filter(Boolean).map(label => ['option', optionId(), label]);
  for (const url of relays.slice(0, MAX_POLL_RELAYS)) tags.push(['relay', url]);
  tags.push(['polltype', multiple ? 'multiplechoice' : 'singlechoice']);
  if (endsAt) tags.push(['endsAt', String(endsAt)]);
  return tags;
}

/** A poll being written in the composer. */
export interface PollDraft {
  options: string[];
  multiple: boolean;
  /** How long it stays open; `0` means no end. */
  days: number;
}

export const NEW_POLL: PollDraft = { options: ['', ''], multiple: false, days: 1 };
