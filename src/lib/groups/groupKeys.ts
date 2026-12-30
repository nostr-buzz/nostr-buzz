import type { NostrEvent, NostrSigner } from '@nostrify/nostrify';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js';
import { finalizeEvent, nip44 } from 'nostr-tools';
import { z } from 'zod';

import { fromHex, type GroupInvite, pubkeyOf } from '@/lib/groups/groups';

/**
 * A group's new key, handed to everyone at once (see NIP.md, "Changing the group key").
 *
 * One message per member would be hundreds for a big group. Instead the identity key signs a few
 * events that hold the new key once per member, each encrypted to that member. Whoever finds the
 * group's state locked with a key they don't have looks here; someone who was removed finds nothing.
 */
export const GROUP_KEYS_KIND = 30078;
const GROUP_KEYS_D = 'nostr-buzz-group-keys/';
/** Keeps each event well under the 64 KB many relays take. */
const PER_EVENT = 200;
/** Slots are filled up to a multiple of this with noise, so the number of members isn't told. */
const ROUND_TO = 50;
const MAX_EVENTS = 5;

export const GROUP_KEYS_D_TAGS = Array.from({ length: MAX_EVENTS }, (_, part) => `${GROUP_KEYS_D}${part}`);

const contentSchema = z.object({
  v: z.literal(1),
  epoch: z.string().regex(/^[0-9a-f]{64}$/),
  slots: z.array(z.tuple([z.string().regex(/^[0-9a-f]{2}$/), z.string().max(400)])).max(PER_EVENT),
});

/**
 * Two digits of a hash of the pair: a member's signer tries a slot or two instead of all of them,
 * and since one person in 256 fits each, it doesn't say who is in the group.
 */
const hintOf = (groupId: string, member: string): string => bytesToHex(sha256(utf8ToBytes(`${GROUP_KEYS_D}|${groupId}|${member}`))).slice(0, 2);

const random = (bytes: number) => crypto.getRandomValues(new Uint8Array(bytes));

/** The events that give `members` the group's new key. */
export async function signGroupKeys(identitySecret: string, epochSecret: string, members: string[], createdAt: number): Promise<NostrEvent[]> {
  const identity = fromHex(identitySecret);
  const groupId = pubkeyOf(identitySecret);
  if (members.length > PER_EVENT * MAX_EVENTS) throw new Error('Too many members');
  const slots: { at: number; slot: [string, string] }[] = [];
  const add = (slot: [string, string]) => slots.push({ at: new DataView(random(4).buffer).getUint32(0), slot });
  for (const [index, member] of members.entries()) {
    // Hundreds of these take a moment: let the page breathe.
    if (index % 25 === 24) await new Promise((resolve) => setTimeout(resolve));
    add([hintOf(groupId, member), nip44.v2.encrypt(epochSecret, nip44.v2.utils.getConversationKey(identity, member))]);
  }
  while (slots.length % ROUND_TO) add([bytesToHex(random(1)), nip44.v2.encrypt(bytesToHex(random(32)), random(32))]);
  slots.sort((a, b) => a.at - b.at);
  const epoch = pubkeyOf(epochSecret);
  const events: NostrEvent[] = [];
  for (let part = 0; part * PER_EVENT < slots.length; part++) {
    events.push(finalizeEvent({
      kind: GROUP_KEYS_KIND,
      created_at: createdAt,
      tags: [['d', GROUP_KEYS_D_TAGS[part]], ['alt', 'Encrypted nostr.buzz group keys']],
      content: JSON.stringify({ v: 1, epoch, slots: slots.slice(part * PER_EVENT, (part + 1) * PER_EVENT).map(({ slot }) => slot) }),
    }, identity));
  }
  return events;
}

/** This member's copy of the group's newest key, or undefined when there is none for them. */
export async function findGroupKey(events: NostrEvent[], groupId: string, member: string, signer: NostrSigner): Promise<Pick<GroupInvite, 'groupId' | 'epochSecret' | 'epochPubkey' | 'createdAt'> | undefined> {
  if (!signer.nip44) return undefined;
  const own = events.filter((event) => event.kind === GROUP_KEYS_KIND && event.pubkey === groupId
    && event.tags.some(([name, value]) => name === 'd' && GROUP_KEYS_D_TAGS.includes(value)));
  // Parts of an earlier, longer change may still be around.
  const newest = Math.max(0, ...own.map((event) => event.created_at));
  const hint = hintOf(groupId, member);
  for (const event of own) {
    if (event.created_at !== newest) continue;
    let content: z.infer<typeof contentSchema>;
    try {
      content = contentSchema.parse(JSON.parse(event.content));
    } catch {
      continue;
    }
    for (const [slotHint, sealed] of content.slots) {
      if (slotHint !== hint) continue;
      try {
        const epochSecret = await signer.nip44.decrypt(groupId, sealed);
        if (/^[0-9a-f]{64}$/.test(epochSecret) && pubkeyOf(epochSecret) === content.epoch) {
          return { groupId, epochSecret, epochPubkey: content.epoch, createdAt: event.created_at };
        }
      } catch {
        // Another member's, or noise.
      }
    }
  }
  return undefined;
}
