/**
 * Zap goals (NIP-75): a kind 9041 event asks for an amount; zaps to that event count towards
 * it. The description is the content; the target (millisats), the relays the zaps are tallied
 * on, an end time and a picture are tags.
 */
import type { NostrEvent } from '@nostrify/nostrify';

import { normalizeSecureRelayUrl, sanitizeUrl } from '@/lib/sanitize';

export const ZAP_GOAL = 9041;

/** Relays a goal names for its zaps, at most (the zap request must carry all of them). */
const MAX_GOAL_RELAYS = 6;
/** The largest target taken seriously: 21 million bitcoin. */
const MAX_TARGET_SATS = 21_000_000 * 100_000_000;

export interface ZapGoal {
  id: string;
  pubkey: string;
  /** What the money is for. */
  title: string;
  summary?: string;
  image?: string;
  targetSats: number;
  relays: string[];
  /** Unix seconds: zaps after this don't count. Open forever when unset. */
  closedAt?: number;
  /** Who the zaps go to: the `zap` tags, or the author. */
  beneficiaries: string[];
}

const HEX64 = /^[0-9a-f]{64}$/;

export function parseGoal(event: NostrEvent): ZapGoal | null {
  if (event.kind !== ZAP_GOAL) return null;
  const tag = (name: string) => event.tags.find(([key]) => key === name);
  const msats = Number(tag('amount')?.[1]);
  if (!Number.isSafeInteger(msats) || msats < 1000) return null;
  const targetSats = Math.floor(msats / 1000);
  if (targetSats > MAX_TARGET_SATS) return null;
  const relays = [...new Set((tag('relays')?.slice(1) ?? []).map(url => normalizeSecureRelayUrl(url)))]
    .filter((url): url is string => !!url)
    .slice(0, MAX_GOAL_RELAYS);
  const closed = Number(tag('closed_at')?.[1]);
  const beneficiaries = [...new Set(event.tags.flatMap(([name, pubkey]) => name === 'zap' && pubkey && HEX64.test(pubkey) ? [pubkey] : []))].slice(0, 8);
  const title = event.content.trim().slice(0, 500);
  if (!title) return null;
  return {
    id: event.id,
    pubkey: event.pubkey,
    title,
    summary: tag('summary')?.[1]?.trim().slice(0, 500) || undefined,
    image: sanitizeUrl(tag('image')?.[1]),
    targetSats,
    relays,
    closedAt: Number.isSafeInteger(closed) && closed > 0 ? closed : undefined,
    beneficiaries: beneficiaries.length ? beneficiaries : [event.pubkey],
  };
}

/** Tags for a new goal (with `alt`, so other apps can say what it is). */
export function newGoalTags({ title, sats, closedAt, relays, image }: {
  title: string;
  sats: number;
  closedAt?: number;
  relays: string[];
  image?: string;
}): string[][] {
  const tags: string[][] = [
    ['relays', ...relays.slice(0, MAX_GOAL_RELAYS)],
    ['amount', String(Math.round(sats) * 1000)],
    ['alt', `Zap goal: ${title.trim().slice(0, 120)}`],
  ];
  if (closedAt) tags.push(['closed_at', String(closedAt)]);
  if (image) tags.push(['image', image]);
  return tags;
}

/** The goal an event links to with a `goal` tag (an article, a stream). */
export function linkedGoal(event: NostrEvent): { id: string; relay?: string } | undefined {
  const tag = event.tags.find(([name, id]) => name === 'goal' && !!id && HEX64.test(id));
  if (!tag) return undefined;
  const relay = tag[2] ? normalizeSecureRelayUrl(tag[2]) : undefined;
  return { id: tag[1], ...(relay && { relay }) };
}

/** Ready-made targets for a new goal, in sats. */
export const GOAL_TARGETS = [21_000, 100_000, 500_000, 1_000_000] as const;
/** How long a new goal can stay open, in days (0: no end). */
export const GOAL_DAYS = [0, 7, 30, 90] as const;
/** The most a new goal can ask for, in sats (1 bitcoin). */
export const MAX_NEW_GOAL_SATS = 100_000_000;

/** A goal being written in the composer: the text above it says what it is for. */
export interface GoalDraft {
  sats: number;
  /** How long it stays open; `0` means no end. */
  days: number;
}

export const NEW_GOAL: GoalDraft = { sats: GOAL_TARGETS[1], days: 30 };

/** Whether a goal no longer takes zaps (unix seconds). */
export const goalClosed = (goal: Pick<ZapGoal, 'closedAt'>, now: number) => !!goal.closedAt && goal.closedAt <= now;
