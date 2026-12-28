/**
 * Labels (NIP-32): short words attached to a post, by its author on the post itself (`l` tags) or
 * by others in kind 1985 events. This app writes them in the `ugc` (user generated) namespace.
 */
import type { NostrEvent } from '@nostrify/nostrify';

export const LABEL = 1985;
export const UGC = 'ugc';
export const MAX_LABEL = 40;

/** Namespaces that say something the app shows in another way, or not to people. */
const QUIET = new Set(['ISO-639-1', 'ISO-639-3', 'content-warning']);

/** The labels an event carries, without the quiet ones, each once. */
export function eventLabels(event: Pick<NostrEvent, 'tags'>): string[] {
  const labels = new Map<string, string>();
  for (const [name, value, space] of event.tags) {
    const label = name === 'l' ? value?.trim() : undefined;
    if (!label || label.length > MAX_LABEL || QUIET.has(space)) continue;
    if (!labels.has(label.toLowerCase())) labels.set(label.toLowerCase(), label);
  }
  return [...labels.values()].slice(0, 12);
}

/** What a label is put on: the event, or its address for kinds that can be edited. */
export function labelTarget(event: NostrEvent): [string, string] {
  if (event.kind < 30_000 || event.kind >= 40_000) return ['e', event.id];
  return ['a', `${event.kind}:${event.pubkey}:${event.tags.find(([name]) => name === 'd')?.[1] ?? ''}`];
}

export function labelTags(event: NostrEvent, label: string, relay = ''): string[][] {
  return [['L', UGC], ['l', label, UGC], [...labelTarget(event), relay]];
}

export interface PostLabel {
  label: string;
  /** Who put it there; the post's author included. */
  by: string[];
  /** The account's own label event, which it can take back. */
  mine?: NostrEvent;
}

/** Labels on a post: its author's own, then those of the given kind 1985 events, most used first. */
export function postLabels(post: NostrEvent, events: readonly NostrEvent[], me: string | undefined): PostLabel[] {
  const [name, target] = labelTarget(post);
  const found = new Map<string, PostLabel>();
  const add = (label: string, by: string, event?: NostrEvent) => {
    const key = label.toLowerCase();
    const entry = found.get(key) ?? { label, by: [] };
    if (!entry.by.includes(by)) entry.by.push(by);
    if (event && by === me) entry.mine = event;
    found.set(key, entry);
  };
  for (const label of eventLabels(post)) add(label, post.pubkey);
  for (const event of events) {
    if (event.kind !== LABEL || !event.tags.some(([key, value]) => key === name && value === target)) continue;
    for (const label of eventLabels(event)) add(label, event.pubkey, event);
  }
  return [...found.values()].sort((a, b) => b.by.length - a.by.length);
}
