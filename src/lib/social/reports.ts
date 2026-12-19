import type { NostrEvent } from '@nostrify/nostrify';

/** NIP-56: a public report about a person or one of their posts. */
export const REPORT_KIND = 1984;

/** The reasons NIP-56 names, in the order they are offered. */
export const REPORT_REASONS = ['spam', 'impersonation', 'nudity', 'profanity', 'illegal', 'malware', 'other'] as const;
export type ReportReason = (typeof REPORT_REASONS)[number];

/** What each reason is called on screen (keys for `t`). */
export const REASON_LABEL: Record<ReportReason, string> = {
  spam: 'Spam',
  impersonation: 'Impersonation',
  nudity: 'Nudity',
  profanity: 'Hate or profanity',
  illegal: 'Illegal',
  malware: 'Malware',
  other: 'Other',
};

export interface Report {
  id: string;
  reporter: string;
  /** Who it is about. */
  subject: string;
  /** The post it is about, when it names one. */
  eventId?: string;
  reason: ReportReason;
  text: string;
  at: number;
}

const HEX = /^[0-9a-f]{64}$/;
const isReason = (value: string | undefined): value is ReportReason => (REPORT_REASONS as readonly string[]).includes(value ?? '');

export function parseReport(event: NostrEvent): Report | undefined {
  if (event.kind !== REPORT_KIND) return undefined;
  const person = event.tags.find(([name, value]) => name === 'p' && HEX.test(value ?? ''));
  if (!person) return undefined;
  const post = event.tags.find(([name, value]) => name === 'e' && HEX.test(value ?? ''));
  const reason = isReason(post?.[2]) ? post[2] : isReason(person[2]) ? person[2] : 'other';
  return { id: event.id, reporter: event.pubkey, subject: person[1], eventId: post?.[1], reason, text: event.content.trim().slice(0, 500), at: event.created_at };
}

/** Tags of a report about a person, or about one post of theirs. */
export function reportTags(pubkey: string, reason: ReportReason, eventId?: string): string[][] {
  return eventId ? [['e', eventId, reason], ['p', pubkey]] : [['p', pubkey, reason]];
}
