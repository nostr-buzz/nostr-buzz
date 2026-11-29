import type { NostrSigner } from '@nostrify/nostrify';

import {
  checkNip05Name,
  claimNip05Name,
  linkLightningAddress,
  lookupLightningAddress,
  lookupNip05Name,
  NIP05_DOMAIN,
  unlinkLightningAddress,
} from '@/lib/nip05';
import type { LightningAddressService } from '@/lib/wallet/types';

/**
 * The built-in wallet's Lightning address is the user's own name@nostr.buzz: the same name as
 * their NIP-05 identity. Our push server makes invoices straight for their Spark wallet.
 */
export function nostrBuzzAddresses(signer: NostrSigner, pubkey: string, sparkIdentity: () => Promise<string>): LightningAddressService {
  return {
    domain: NIP05_DOMAIN,
    ownedName: async () => (await lookupNip05Name(pubkey)) ?? undefined,
    get: async () => (await lookupLightningAddress(pubkey)).address ?? undefined,
    available: async (username) => {
      if ((await lookupNip05Name(pubkey)) === username) return true;
      return (await checkNip05Name(username)).available;
    },
    register: async (username) => {
      // Claiming the name first is what makes it ours; then it pays this wallet.
      if ((await lookupNip05Name(pubkey)) !== username) await claimNip05Name(signer, username);
      const { address } = await linkLightningAddress(signer, await sparkIdentity());
      return address;
    },
    remove: async () => {
      await unlinkLightningAddress(signer);
    },
  };
}
