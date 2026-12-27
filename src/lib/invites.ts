import type { NostrSigner } from '@nostrify/nostrify';
import { nip19 } from 'nostr-tools';

import { t } from '@/lib/i18n';
import { signedPost } from '@/lib/nip05';
import { PUSH_SERVER } from '@/lib/push/client';

const KEY = 'nostr-buzz:invited-by';
const HEX64 = /^[0-9a-f]{64}$/;
/** An invite counts for an account made within a month of opening it. */
const KEEP_MS = 30 * 24 * 60 * 60 * 1000;

export const inviteLink = (pubkey: string): string => `${window.location.origin}/invite/${nip19.npubEncode(pubkey)}`;

export function rememberInviter(pubkey: string): void {
  try {
    localStorage.setItem(KEY, JSON.stringify({ pubkey, at: Date.now() }));
  } catch {
    // Storage is off: the invite just isn't counted.
  }
}

function invitedBy(): string | undefined {
  try {
    const { pubkey, at } = JSON.parse(localStorage.getItem(KEY) ?? '{}') as { pubkey?: unknown; at?: unknown };
    return typeof pubkey === 'string' && HEX64.test(pubkey) && typeof at === 'number' && Date.now() - at < KEEP_MS ? pubkey : undefined;
  } catch {
    return undefined;
  }
}

/** A new account names whoever invited it, signed with its own key. Never gets in the way of signing up. */
export async function acceptInvite(signer: NostrSigner): Promise<void> {
  const inviter = invitedBy();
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
