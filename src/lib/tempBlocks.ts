/**
 * Blocks with an end time. The block itself is an ordinary one in the mute list; this device
 * remembers when to lift it and does so the next time the app is open after that moment.
 */
const key = (owner: string) => `nostr-buzz:temp-blocks:${owner}`;
const HEX64 = /^[0-9a-f]{64}$/;

/** Blocked pubkey to the time (seconds) its block ends. */
export function readTempBlocks(owner: string): Record<string, number> {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(key(owner)) ?? '{}');
    if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
    return Object.fromEntries(Object.entries(value).filter(
      (entry): entry is [string, number] => HEX64.test(entry[0]) && typeof entry[1] === 'number' && Number.isFinite(entry[1]),
    ));
  } catch {
    return {};
  }
}

/** Remember when a block ends, or forget it (`until` left out). */
export function setTempBlock(owner: string, pubkey: string, until?: number) {
  try {
    const all = readTempBlocks(owner);
    if (until === undefined) {
      if (!(pubkey in all)) return;
      delete all[pubkey];
    } else {
      all[pubkey] = until;
    }
    localStorage.setItem(key(owner), JSON.stringify(all));
  } catch {
    // Storage full or blocked: the block then simply stays until lifted by hand.
  }
}

/** How long a block can last. `seconds` 0 means until unblocked. */
export const BLOCK_TERMS = [
  { id: 'forever', label: 'Until I unblock', seconds: 0 },
  { id: 'day', label: '24 hours', seconds: 86_400 },
  { id: 'week', label: '7 days', seconds: 7 * 86_400 },
] as const;
