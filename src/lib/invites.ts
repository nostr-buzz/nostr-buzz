import type { NostrSigner } from '@nostrify/nostrify';
import { nip19 } from 'nostr-tools';

import { isInviteCode } from '@/lib/dm/inviteAnswer';
import { t } from '@/lib/i18n';
import { signedPost } from '@/lib/nip05';
import { PUSH_SERVER } from '@/lib/push/client';

const KEY = 'nostr-buzz:invited-by';
const GREETING = 'nostr-buzz:invite-greeting:';
const HEX64 = /^[0-9a-f]{64}$/;
/** An invite counts for an account made within a month of opening it. */
const KEEP_MS = 30 * 24 * 60 * 60 * 1000;

export interface Invite {
  /** Who sent it. */
  pubkey: string;
  /** Tells the inviter's app that this is no stranger. Links from before had none. */
  code?: string;
}

/** The code sits behind the #, which browsers never send to a server. */
export const inviteLink = (pubkey: string, code: string): string =>
  `${window.location.origin}/invite/${nip19.npubEncode(pubkey)}${code && `#k=${code}`}`;

export function inviteCodeOf(hash: string): string | undefined {
  const code = new URLSearchParams(hash.replace(/^#/, '')).get('k');
  return isInviteCode(code) ? code : undefined;
}

export function rememberInvite({ pubkey, code }: Invite): void {
  try {
    localStorage.setItem(KEY, JSON.stringify({ pubkey, code, at: Date.now() }));
  } catch {
    // Storage is off: the invite just isn't counted.
  }
}

/** The invite this visitor came with. */
export function openInvite(): Invite | undefined {
  try {
    const { pubkey, code, at } = JSON.parse(localStorage.getItem(KEY) ?? '{}') as { pubkey?: unknown; code?: unknown; at?: unknown };
    return typeof pubkey === 'string' && HEX64.test(pubkey) && typeof at === 'number' && Date.now() - at < KEEP_MS
      ? { pubkey, code: isInviteCode(code) ? code : undefined } : undefined;
  } catch {
    return undefined;
  }
}

/** The new account `me` will say hello to its inviter as soon as it is logged in. */
export function planGreeting(me: string, invite: Invite): void {
  try {
    localStorage.setItem(GREETING + me, JSON.stringify(invite));
  } catch {
    // Storage is off: they follow each other all the same.
  }
}

/** That plan, once: asking takes it away. */
export function takeGreeting(me: string): Invite | undefined {
  try {
    const saved = localStorage.getItem(GREETING + me);
    if (!saved) return undefined;
    localStorage.removeItem(GREETING + me);
    const { pubkey, code } = JSON.parse(saved) as { pubkey?: unknown; code?: unknown };
    return typeof pubkey === 'string' && HEX64.test(pubkey) ? { pubkey, code: isInviteCode(code) ? code : undefined } : undefined;
  } catch {
    return undefined;
  }
}

/** A new account names whoever invited it, signed with its own key. Never gets in the way of signing up. */
export async function countInvite(signer: NostrSigner): Promise<void> {
  const inviter = openInvite()?.pubkey;
  if (!inviter || !PUSH_SERVER) return;
  try {
    await signedPost('/invites/accept', { inviter }, signer);
    localStorage.removeItem(KEY);
  } catch {
    // Only a count for the inviter's badge.
  }
}

export interface InviteCount {
  count: number;
  goal: number;
}

export async function fetchInvites(pubkey: string, signal: AbortSignal): Promise<InviteCount> {
  const response = await fetch(`${PUSH_SERVER}/invites?pubkey=${pubkey}`, { signal: AbortSignal.any([signal, AbortSignal.timeout(8000)]) });
  const body = (await response.json().catch(() => ({}))) as Partial<InviteCount>;
  if (!response.ok || typeof body.count !== 'number' || typeof body.goal !== 'number') throw new Error(t('Something went wrong. Try again.'));
  return { count: body.count, goal: body.goal };
}
