import { sha256 } from '@noble/hashes/sha2.js';
import { base64urlnopad, hex } from '@scure/base';
import { z } from 'zod';

import { t } from '@/lib/i18n';
import { reminderOptions, type MeetingSchedule } from './calendar';
import { repeatOptions } from './repeat';

const namespace = 'nostr-buzz:meeting-plan:';
const changeEvent = 'buzz:meeting-plans-changed';
const planSlug = /^p-[0-9a-f]{32}$/;
const ownerKey = /^[0-9a-f]{64}$/;
const invitePrefix = '#plan=';
const utf8 = new TextEncoder();

// The random nonce distinguishes two invitations with identical settings. The fragment
// contains only shareable fields. It stays out of HTTP requests, including the lobby URL.
const fields = [
  z.string().regex(/^[0-9a-f]{32}$/), z.string().regex(ownerKey),
  z.string().min(1).max(120).refine(s => s === s.trim() && !/[\p{Cc}\p{Cs}]/u.test(s)),
  z.number().int().positive().max(253402300799), z.literal(reminderOptions).nullable(),
  z.boolean(), z.boolean(),
] as const;
// Version 2 adds how often the meeting comes back, and the host's time zone. Version 1 stays as it was,
// so links sent earlier keep working.
const inviteFields = z.union([
  z.tuple([z.literal(1), ...fields]),
  z.tuple([z.literal(2), ...fields, z.literal(repeatOptions), z.string().regex(/^[A-Za-z0-9_+/-]{1,64}$/)]),
]);

type NewPlan = { owner: string; title: string; schedule: MeetingSchedule; waitingRoom: boolean; locked: boolean };
export type LocalMeetingPlan = NewPlan & { slug: string; nonce: string };

function serialize(plan: NewPlan & { nonce: string }) {
  const { startsAt, reminderMinutes, repeat } = plan.schedule;
  return JSON.stringify([repeat ? 2 : 1, plan.nonce, plan.owner, plan.title, startsAt,
    reminderMinutes, plan.waitingRoom, plan.locked, ...(repeat ? [repeat.every, repeat.zone] : [])]);
}

function slugFor(bytes: Uint8Array) {
  return 'p-' + hex.encode(sha256(bytes).subarray(0, 16));
}

export function planPath(plan: LocalMeetingPlan) {
  return '/meeting/' + plan.slug + invitePrefix + base64urlnopad.encode(utf8.encode(serialize(plan)));
}

export function readPlanInvite(slug: string, hash: string): LocalMeetingPlan | undefined {
  if (!planSlug.test(slug) || !hash.startsWith(invitePrefix) || hash.length > 2400) return;
  try {
    const bytes = base64urlnopad.decode(hash.slice(invitePrefix.length));
    if (slugFor(bytes) !== slug) return;
    const raw = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    const result = inviteFields.safeParse(JSON.parse(raw));
    if (!result.success) return;
    const [, nonce, owner, title, startsAt, reminderMinutes, waitingRoom, locked, every, zone] = result.data;
    const plan = { slug, nonce, owner, title, schedule: { startsAt, reminderMinutes, ...(every && zone && { repeat: { every, zone } }) }, waitingRoom, locked };
    // Keep one stable URL and calendar UID for the lifetime of this invitation.
    return serialize(plan) === raw ? plan : undefined;
  } catch { return; }
}

const keyFor = (owner: string, slug: string) => namespace + owner + ':' + slug;

export function createLocalPlan(input: NewPlan): LocalMeetingPlan {
  if (input.schedule.startsAt <= Date.now() / 1000) throw new Error(t('Choose a valid future start time.'));
  const bytes = utf8.encode(serialize({ ...input, title: input.title.trim(), nonce: hex.encode(crypto.getRandomValues(new Uint8Array(16))) }));
  const hash = invitePrefix + base64urlnopad.encode(bytes);
  const plan = readPlanInvite(slugFor(bytes), hash);
  if (!plan) throw new Error(t('Check the meeting name and start time.'));
  try {
    localStorage.setItem(keyFor(plan.owner, plan.slug), hash);
  } catch { throw new Error(t('This device could not save the meeting.')); }
  window.dispatchEvent(new Event(changeEvent));
  return plan;
}

export function getLocalPlan(owner: string, slug: string) {
  if (!ownerKey.test(owner) || !planSlug.test(slug)) return;
  try {
    const plan = readPlanInvite(slug, localStorage.getItem(keyFor(owner, slug)) ?? '');
    return plan?.owner === owner ? plan : undefined;
  } catch {
    // A forwarded invitation can still open if this browser disables local storage.
    return;
  }
}

// Each plan has its own key. Saving a meeting in one tab cannot overwrite another
// tab's meeting. Return a stable snapshot for React while those records are unchanged.
let snapshot: { owner: string; records: string[]; plans: LocalMeetingPlan[] } | undefined;
export function listLocalPlans(owner: string): LocalMeetingPlan[] {
  const prefix = namespace + owner + ':';
  const records: string[] = [];
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i);
    if (key?.startsWith(prefix)) records.push(key.slice(prefix.length) + (localStorage.getItem(key) ?? ''));
  }
  records.sort();
  if (snapshot?.owner === owner && snapshot.records.length === records.length &&
      records.every((value, index) => value === snapshot?.records[index])) return snapshot.plans;
  const plans: LocalMeetingPlan[] = [];
  for (const record of records) {
    const marker = record.indexOf('#');
    if (marker < 0) continue;
    const plan = readPlanInvite(record.slice(0, marker), record.slice(marker));
    if (plan?.owner === owner) plans.push(plan);
  }
  plans.sort((a, b) => a.schedule.startsAt - b.schedule.startsAt || a.slug.localeCompare(b.slug));
  snapshot = { owner, records, plans };
  return plans;
}

export function removeLocalPlan(owner: string, slug: string) {
  if (!ownerKey.test(owner) || !planSlug.test(slug)) return;
  localStorage.removeItem(keyFor(owner, slug));
  window.dispatchEvent(new Event(changeEvent));
}

export function subscribeLocalPlans(callback: () => void) {
  const storage = (event: StorageEvent) => {
    if (event.key === null || event.key.startsWith(namespace)) callback();
  };
  window.addEventListener('storage', storage);
  window.addEventListener(changeEvent, callback);
  return () => {
    window.removeEventListener('storage', storage);
    window.removeEventListener(changeEvent, callback);
  };
}
